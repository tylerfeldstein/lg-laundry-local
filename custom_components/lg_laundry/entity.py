"""Shared base: one Home Assistant device per appliance, updated when the hub decodes a new status."""

from __future__ import annotations

from collections.abc import Callable

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity

from .appliances import Status
from .appliances.settings import KINDS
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

    @callback
    def _updated(self) -> None:
        if self.appliance.status is not None:
            self.update_from(self.appliance.status)
            self.async_write_ha_state()

    async def async_restore(self) -> None:
        """Take the last known value until the appliance reports (the washer reports only when something changes)."""

    def update_from(self, status: Status) -> None:
        raise NotImplementedError


def add_settings(
    hass: HomeAssistant, entry: ConfigEntry, add: Callable, domain: str, kinds: tuple[str, ...], make: Callable[[Appliance, str], Entity]
) -> None:
    """Add an entity for each setting an appliance has: those known from before now, any others once it is known how to read
    the appliance. A setting its model doesn't have (any more) stays, without a new value."""

    def watch(appliance: Appliance) -> None:
        added: set[str] = set()

        @callback
        def update(keys=()) -> None:
            layout = appliance.layout
            wanted = {*keys, *(k for k, f in (layout.fields if layout else {}).items() if f.kind in kinds)} - added
            added.update(wanted)
            if wanted:
                add([make(appliance, key) for key in sorted(wanted)])

        prefix = f"{appliance.did}_"
        update(
            key
            for known in er.async_entries_for_config_entry(er.async_get(hass), entry.entry_id)
            if known.domain == domain and known.unique_id.startswith(prefix)
            and KINDS.get(key := known.unique_id.removeprefix(prefix)) in kinds
        )
        entry.async_on_unload(async_dispatcher_connect(hass, layout_signal(appliance.did), update))

    for appliance in entry.runtime_data.appliances.values():
        watch(appliance)
