"""Running: on while a cycle is under way (appliances.RUNNING). Each appliance's options and error."""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.const import STATE_ON, EntityCategory
from homeassistant.helpers.restore_state import RestoreEntity

from . import appliances
from .appliances import dryer, protocol, washer
from .entity import LaundryEntity


async def async_setup_entry(hass, entry, async_add_entities):
    entities = []
    for appliance in entry.runtime_data.appliances.values():
        entities.append(Running(appliance))
        if appliance.type == protocol.WASHER:
            entities += [
                Option(appliance, "washer", "turbo_wash", "mdi:rocket-launch-outline"),
                Option(appliance, "washer", "steam", "mdi:kettle-steam"),
                Option(appliance, "washer", "pre_wash", "mdi:water-sync"),
                Option(appliance, "washer", "cold_wash", "mdi:snowflake"),
                Option(appliance, "washer", "fresh_care", "mdi:tumble-dryer"),
                Option(appliance, "washer", "rinse_spin", "mdi:water-sync"),
                Option(appliance, "washer", "signal", "mdi:bell-ring-outline"),
                Option(appliance, "washer", "remote_start", "mdi:cellphone-wireless"),
                Option(appliance, "washer", "child_lock", "mdi:account-lock-outline"),
                Option(appliance, "washer", "add_item", "mdi:tshirt-crew-outline"),
                Option(appliance, "washer", "ai_dd", "mdi:brain", EntityCategory.DIAGNOSTIC),
                Error(appliance, "washer", washer.ERRORS),
            ]
        if appliance.type == protocol.DRYER:
            entities += [
                Option(appliance, "dryer", "wrinkle_care", "mdi:tshirt-crew-outline"),
                Option(appliance, "dryer", "damp_dry_signal", "mdi:bell-ring-outline"),
                Option(appliance, "dryer", "energy_saver", "mdi:leaf"),
                Option(appliance, "dryer", "turbo_steam", "mdi:kettle-steam"),
                Option(appliance, "dryer", "reduce_static", "mdi:flash-off-outline"),
                Option(appliance, "dryer", "signal", "mdi:bell-ring-outline"),
                Option(appliance, "dryer", "child_lock", "mdi:account-lock-outline"),
                Option(appliance, "dryer", "drum_light", "mdi:lightbulb-outline", EntityCategory.DIAGNOSTIC),
                Option(appliance, "dryer", "drum_turning", "mdi:rotate-right", EntityCategory.DIAGNOSTIC),
                Option(appliance, "dryer", "ai", "mdi:brain", EntityCategory.DIAGNOSTIC),
                Error(appliance, "dryer", dryer.ERRORS),
            ]
    async_add_entities(entities)


class _BinarySensor(LaundryEntity, BinarySensorEntity, RestoreEntity):
    async def async_restore(self) -> None:
        if (last := await self.async_get_last_state()) is not None:
            self._attr_is_on = last.state == STATE_ON


class Running(_BinarySensor):
    _attr_device_class = BinarySensorDeviceClass.RUNNING

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "running")

    def update_from(self, status: appliances.Status) -> None:
        self._attr_is_on = status.running


class Option(_BinarySensor):
    """An option set on the appliance's panel (or by its course)."""

    def __init__(self, appliance, source: str, key: str, icon: str, category: EntityCategory | None = None) -> None:
        super().__init__(appliance, key)
        self._source = source
        self._attr_icon = icon
        self._attr_entity_category = category

    def update_from(self, status: appliances.Status) -> None:
        if (settings := getattr(status, self._source)) is not None:
            self._attr_is_on = getattr(settings, self._attr_translation_key)


class Error(_BinarySensor):
    """On while the appliance reports an error; attribute `error` is the code the display shows (tE1, OE...)."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def __init__(self, appliance, source: str, codes: dict[int, str]) -> None:
        super().__init__(appliance, "error")
        self._source, self._codes = source, codes

    def update_from(self, status: appliances.Status) -> None:
        if (settings := getattr(status, self._source)) is None:
            return
        code = settings.error
        self._attr_is_on = code != 0
        self._attr_extra_state_attributes = {
            "error_code": f"0x{code:02X}",
            "error": self._codes.get(code) if code else None,
        }
