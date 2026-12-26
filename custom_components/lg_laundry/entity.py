"""Shared base: one Home Assistant device per appliance, updated when the hub decodes a new status."""

from __future__ import annotations

from collections.abc import Callable, Mapping

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity
from homeassistant.helpers.entity_platform import EntityPlatform, async_get_current_platform

from .appliances import Reading, Status
from .appliances.models import Field
from .appliances.settings import FIXED, KINDS
from .const import DOMAIN, layout_signal, signal
from .hub import Appliance


class LaundryEntity(Entity):
    _attr_has_entity_name = True
    _attr_should_poll = False

    def __init__(self, appliance: Appliance, key: str) -> None:
        self.appliance = appliance
        self._attr_translation_key = key
        self._attr_unique_id = f"{appliance.did}_{key}"
        self._attr_device_info = DeviceInfo(
            identifiers={(DOMAIN, appliance.did)},
            name=appliance.name,
            manufacturer="LG",
            model=appliance.model,
            model_id=appliance.thinq_model,
        )

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        if self.appliance.status is None:
            await self.async_restore()
        else:
            self.update_from(self.appliance.status)
        self.async_on_remove(async_dispatcher_connect(self.hass, signal(self.appliance.did), self._updated))
        self.async_on_remove(async_dispatcher_connect(self.hass, layout_signal(self.appliance.did), self._layout_changed))

    @callback
    def _updated(self) -> None:
        if self.appliance.status is not None:
            self.update_from(self.appliance.status)
            self.async_write_ha_state()

    @callback
    def _layout_changed(self) -> None:
        if self.appliance.layout is None and self.appliance.status is None:
            self.forget()  # nothing says any more how to read it, so what is shown isn't known
        self.async_write_ha_state()

    async def async_restore(self) -> None:
        """Take the last known value until the appliance reports (the washer reports only when something changes)."""

    def forget(self) -> None:
        """Show no value."""
        raise NotImplementedError

    def update_from(self, status: Status) -> None:
        raise NotImplementedError


class SettingEntity(LaundryEntity):
    """One of the settings of the appliance's model file, unavailable while the file doesn't have it."""

    def __init__(self, appliance: Appliance, key: str, kind: str) -> None:
        super().__init__(appliance, key)
        self.key, self.kind = key, kind
        self._attr_unique_id = setting_id(appliance.did, key)
        self.field = self._field()
        if self.field and self.field.name:  # the model file's own setting, so there is no translation
            self._attr_translation_key = None
            self._attr_name = self.field.name

    def _field(self) -> Field | None:
        field = self.appliance.layout.fields.get(self.key) if self.appliance.layout else None
        return field if field and field.kind == self.kind else None

    @property
    def available(self) -> bool:
        return self.appliance.layout is None or self._field() is not None

    def reading(self, status: Status) -> Reading | None:
        """None too while the status is read with a file in which this is another kind of setting."""
        field = status.layout.fields.get(self.key) if status.layout else None
        return status.settings.get(self.key) if field and field.kind == self.kind else None


def setting_id(did: str, key: str) -> str:
    """The unique id. People may call a setting of their own like something every appliance has ("Status"), and
    ..._cycles was an entity of an earlier version, which is removed at every start."""
    taken = any(key in keys for keys in FIXED.values()) or f"_{key}".endswith("_cycles")
    return f"{did}_{key}_setting" if taken else f"{did}_{key}"


async def async_add_settings(hass: HomeAssistant, entry: ConfigEntry, make: Mapping[str, Callable[[Appliance, str], Entity]]) -> None:
    """Add an entity for each setting an appliance has: those known from before now, any others once it is known how to read
    the appliance. `make` has the kinds of settings this platform is for."""
    platform = async_get_current_platform()
    for appliance in entry.runtime_data.appliances.values():
        settings = _Settings(hass, entry, platform, appliance, make)
        entry.async_on_unload(async_dispatcher_connect(hass, layout_signal(appliance.did), settings.async_update))
        await settings.async_apply()


class _Settings:
    """The entities of one appliance's settings, which follow its model file. The file may change again while they are
    being made, so there is one pass after the other, and each makes what is wanted by then."""

    def __init__(
        self, hass: HomeAssistant, entry: ConfigEntry, platform: EntityPlatform, appliance: Appliance,
        make: Mapping[str, Callable[[Appliance, str], Entity]],
    ) -> None:
        self.hass, self.entry, self.platform, self.appliance, self.make = hass, entry, platform, appliance, make
        self.there: dict[str, tuple[tuple, Entity]] = {}  # by key, with what the entity was made for
        self.known = {
            key: (KINDS[key], None, None)
            for key in KINDS
            if KINDS[key] in make and er.async_get(hass).async_get_entity_id(platform.domain, DOMAIN, setting_id(appliance.did, key))
        }
        self.settled = self.again = self.busy = False

    @callback
    def async_update(self) -> None:
        self.again = True
        self.settled |= self.appliance.settled
        if not self.busy:
            self.entry.async_create_task(self.hass, self.async_apply(), f"{DOMAIN} settings")

    async def async_apply(self) -> None:
        self.busy = True
        try:
            while True:
                self.again = False
                await self._apply()
                if not self.again:
                    break
        finally:
            self.busy = False

    def _wanted(self) -> dict[str, tuple]:
        if (layout := self.appliance.layout) is None:
            return {}
        return {key: (field.kind, field.name, field.unit) for key, field in layout.fields.items() if field.kind in self.make}

    async def _apply(self) -> None:
        wanted = self._wanted()
        settled, self.settled = self.settled or self.appliance.settled, False
        if settled:
            self.known = {}  # those from before were only wanted until this was known
        for key, (made_for, entity) in list(self.there.items()):
            # One that isn't in the file says itself that it is unavailable, until it is certain that it is gone.
            if wanted.get(key) == made_for or (key not in wanted and not settled):
                continue
            del self.there[key]
            if entity.hass is not None:  # not one that the user has turned off
                await entity.async_remove(force_remove=True)
        if settled:
            self._clean(wanted)
        new = {key: made_for for key, made_for in {**self.known, **wanted}.items() if key not in self.there}
        if new:
            entities = {key: self.make[made_for[0]](self.appliance, key) for key, made_for in sorted(new.items())}
            self.there.update({key: (new[key], entity) for key, entity in entities.items()})
            await self.platform.async_add_entities(list(entities.values()))

    def _clean(self, wanted: dict[str, tuple]) -> None:
        """Take the ones that are gone out of Home Assistant's list of entities. It remembers their ids and what the user
        changed about them, in case they come back."""
        registry, did, domain = er.async_get(self.hass), self.appliance.did, self.platform.domain
        stay = {f"{did}_{key}" for key in FIXED[domain]} | {setting_id(did, key) for key in wanted}
        for known in er.async_entries_for_config_entry(registry, self.entry.entry_id):
            if known.domain == domain and known.unique_id.startswith(f"{did}_") and known.unique_id not in stay:
                registry.async_remove(known.entity_id)
