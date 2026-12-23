"""Running: on while a cycle is under way (appliances.RUNNING). The options each model has, and its error."""

from __future__ import annotations

from homeassistant.components.binary_sensor import BinarySensorDeviceClass, BinarySensorEntity
from homeassistant.const import STATE_ON, EntityCategory
from homeassistant.helpers.restore_state import RestoreEntity

from . import appliances
from .appliances.settings import ERROR, FLAG
from .entity import LaundryEntity, add_settings

ICONS = {
    "add_item": "mdi:tshirt-crew-outline",
    "ai": "mdi:brain",
    "ai_dd": "mdi:brain",
    "auto_soak": "mdi:water",
    "child_lock": "mdi:account-lock-outline",
    "cold_wash": "mdi:snowflake",
    "crease_care": "mdi:iron-outline",
    "damp_dry_signal": "mdi:bell-ring-outline",
    "door_locked": "mdi:lock-outline",
    "drum_light": "mdi:lightbulb-outline",
    "drum_turning": "mdi:rotate-right",
    "energy_saver": "mdi:leaf",
    "fresh_care": "mdi:tumble-dryer",
    "hand_iron": "mdi:iron-outline",
    "intensive": "mdi:arm-flex-outline",
    "medic_rinse": "mdi:water-check",
    "pre_wash": "mdi:water-sync",
    "reduce_static": "mdi:flash-off-outline",
    "remote_start": "mdi:cellphone-wireless",
    "rinse_spin": "mdi:water-sync",
    "signal": "mdi:bell-ring-outline",
    "soak": "mdi:water",
    "stain_care": "mdi:liquid-spot",
    "steam": "mdi:kettle-steam",
    "steam_softener": "mdi:kettle-steam-outline",
    "turbo_steam": "mdi:kettle-steam",
    "turbo_wash": "mdi:rocket-launch-outline",
    "water_plus": "mdi:water-plus",
    "wrinkle_care": "mdi:tshirt-crew-outline",
}
CLASSES = {
    "door": BinarySensorDeviceClass.DOOR,
    "detergent_refill": BinarySensorDeviceClass.PROBLEM,
    "softener_refill": BinarySensorDeviceClass.PROBLEM,
}
DIAGNOSTIC = {"ai", "ai_dd", "drum_light", "drum_turning"}


async def async_setup_entry(hass, entry, async_add_entities):
    async_add_entities([Running(appliance) for appliance in entry.runtime_data.appliances.values()])
    add_settings(hass, entry, async_add_entities, "binary_sensor", (FLAG,), Option)
    add_settings(hass, entry, async_add_entities, "binary_sensor", (ERROR,), Error)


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

    def __init__(self, appliance, key: str) -> None:
        super().__init__(appliance, key)
        self.key = key
        field = appliance.layout.fields.get(key) if appliance.layout else None
        if field and field.name:  # the model file's own setting, so there is no translation
            self._attr_translation_key = None
            self._attr_name = field.name
        # A door and the like have the icons of their kind; an option from the user's own model file gets a general one.
        if icon := ICONS.get(key, None if key in CLASSES else "mdi:tune-variant"):
            self._attr_icon = icon
        self._attr_device_class = CLASSES.get(key)
        if key in DIAGNOSTIC:
            self._attr_entity_category = EntityCategory.DIAGNOSTIC

    def update_from(self, status: appliances.Status) -> None:
        if (reading := status.settings.get(self.key)) is not None:
            self._attr_is_on = bool(reading.value)


class Error(_BinarySensor):
    """On while the appliance reports an error; attribute `error` is the code the display shows (tE1, OE...)."""

    _attr_device_class = BinarySensorDeviceClass.PROBLEM
    _attr_entity_category = EntityCategory.DIAGNOSTIC

    def update_from(self, status: appliances.Status) -> None:
        if (reading := status.settings.get("error")) is None:
            return
        self._attr_is_on = reading.code != 0
        self._attr_extra_state_attributes = {
            "error_code": f"0x{reading.code:02X}",
            "error": reading.value if reading.code else None,
        }
