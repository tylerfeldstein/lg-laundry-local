"""Status, time remaining, cycle time, progress, finish time, and the course and settings each model has."""

from __future__ import annotations

from datetime import timedelta

from homeassistant.components.sensor import (
    RestoreSensor,
    SensorDeviceClass,
    SensorStateClass,
)
from homeassistant.const import PERCENTAGE, EntityCategory, UnitOfEnergy, UnitOfTime
from homeassistant.util import dt as dt_util

from . import appliances
from .appliances import protocol
from .appliances.settings import NUMBER, TEXT
from .entity import LaundryEntity, SettingEntity, async_add_settings

ICONS = {
    "downloaded_course": "mdi:download-box-outline",
    "wash_temperature": "mdi:thermometer",
    "temperature_setting": "mdi:thermometer",
    "spin": "mdi:autorenew",
    "soil": "mdi:liquid-spot",
    "dry_level": "mdi:water-percent",
    "drying_mode": "mdi:tumble-dryer",
    "rinse": "mdi:water-sync",
    "detergent": "mdi:cup-outline",
    "softener": "mdi:cup-outline",
    "extra_rinse": "mdi:water-plus",
    "rinses_left": "mdi:water-sync",
    "delay_wash": "mdi:clock-plus-outline",
    "delay_dry": "mdi:clock-plus-outline",
    "time_dry": "mdi:timer-cog-outline",
    "more_less_time": "mdi:plus-minus-variant",
    "tub_clean_count": "mdi:counter",
}
MACHINE = {protocol.WASHER: "mdi:washing-machine", protocol.DRYER: "mdi:tumble-dryer"}
UNITS = {
    "delay_wash": UnitOfTime.MINUTES, "delay_dry": UnitOfTime.MINUTES, "time_dry": UnitOfTime.MINUTES,
    "more_less_time": UnitOfTime.MINUTES, "energy": UnitOfEnergy.WATT_HOUR,
}
DIAGNOSTIC = {"more_less_time", "tub_clean_count"}
# The washer clears soil (after washing) and temperature (for the spin) to 0; the sensors keep what the cycle was set to.
KEPT_MID_CYCLE = {"soil", "wash_temperature"}


async def async_setup_entry(hass, entry, async_add_entities):
    entities = []
    for appliance in entry.runtime_data.appliances.values():
        entities += [Status(appliance), Remaining(appliance), CycleTime(appliance), Progress(appliance), FinishesAt(appliance)]
    async_add_entities(entities)
    await async_add_settings(hass, entry, {TEXT: TextSetting, NUMBER: _number})


class _Sensor(LaundryEntity, RestoreSensor):
    async def async_restore(self) -> None:
        if (last := await self.async_get_last_sensor_data()) is not None and self.fits(last.native_value):
            self._attr_native_value = last.native_value

    def fits(self, value) -> bool:
        """An enum value may have been renamed since (soil "none" → "not_selected"). HA would refuse the entity."""
        options = getattr(self, "_attr_options", None)
        return not options or value in options

    def forget(self) -> None:
        self._attr_native_value = None


class Status(_Sensor):
    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = list(appliances.STATES)

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "status")
        self._attr_icon = MACHINE[appliance.type]

    def update_from(self, status: appliances.Status) -> None:
        self._attr_native_value = status.state
        self._attr_extra_state_attributes = {"state_code": f"0x{status.code:02X}"}


class Remaining(_Sensor):
    _attr_device_class = SensorDeviceClass.DURATION
    _attr_native_unit_of_measurement = UnitOfTime.MINUTES

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "remaining")

    def update_from(self, status: appliances.Status) -> None:
        # The appliance keeps its last count (1 min) after the cycle ends.
        self._attr_native_value = status.remaining if status.running else 0


class CycleTime(_Sensor):
    _attr_device_class = SensorDeviceClass.DURATION
    _attr_native_unit_of_measurement = UnitOfTime.MINUTES

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "cycle_time")

    def update_from(self, status: appliances.Status) -> None:
        # Only during a cycle: when idle or off the appliances hold leftovers (the dryer reads 1 min), so the sensor
        # keeps the last cycle's length.
        if status.running:
            self._attr_native_value = status.total


class Progress(_Sensor):
    """Share of the cycle done: 0 when not running, 100 once done (and during the dryer's Wrinkle Care). Feeds the Laundry
    page."""

    _attr_native_unit_of_measurement = PERCENTAGE
    _attr_icon = "mdi:progress-clock"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "progress")

    def update_from(self, status: appliances.Status) -> None:
        if status.running and status.total:
            self._attr_native_value = max(0, min(100, round(100 * (status.total - status.remaining) / status.total)))
        else:
            self._attr_native_value = 100 if status.state in ("done", "wrinkle_care") else 0


class FinishesAt(_Sensor):
    """While running: the expected finish. Once the cycle ends: when it actually ended, kept (and restored across
    restarts) until the next cycle starts, so the Laundry Room card can say when the load finished."""

    _attr_device_class = SensorDeviceClass.TIMESTAMP

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "finishes_at")
        self._remaining: int | None = None

    def update_from(self, status: appliances.Status) -> None:
        if not status.running:
            if self._remaining is not None:  # the cycle just ended (not on every idle report, nor after a restart)
                self._attr_native_value, self._remaining = dt_util.utcnow().replace(microsecond=0), None
        elif status.remaining != self._remaining:  # don't move the time on every 1 s dryer report
            self._remaining = status.remaining
            self._attr_native_value = dt_util.utcnow().replace(second=0, microsecond=0) + timedelta(minutes=status.remaining)


class Setting(SettingEntity, _Sensor):
    """One of the settings of the appliance's model file."""

    def __init__(self, appliance, key: str, kind: str) -> None:
        super().__init__(appliance, key, kind)
        # Energy has the icon of its kind; a setting from the user's own model file gets a general one.
        if icon := ICONS.get(key, None if key == "energy" else "mdi:tune-variant"):
            self._attr_icon = icon
        if key in DIAGNOSTIC:
            self._attr_entity_category = EntityCategory.DIAGNOSTIC


class TextSetting(Setting):
    """A setting with a list of values, as the panel shows it: course, temperature, spin."""

    _attr_device_class = SensorDeviceClass.ENUM

    def __init__(self, appliance, key: str) -> None:
        super().__init__(appliance, key, TEXT)
        if key == "course":
            self._attr_icon = "mdi:format-list-bulleted"
        if self.field:
            self._attr_options = _options(self.field)

    def fits(self, value) -> bool:
        return isinstance(value, str) and super().fits(value)

    def update_from(self, status: appliances.Status) -> None:
        if (reading := self.reading(status)) is None:
            return
        self._attr_options = _options(status.layout.fields[self.key])
        kept = self._attr_native_value if self._attr_native_value in self._attr_options else None
        if self.key in KEPT_MID_CYCLE and reading.code == 0 and status.running and kept:
            self._attr_native_value = kept
            return
        if self.key == "course" and reading.unset(self.key) and status.state not in ("off", "idle") and kept:
            return  # some washers clear it for the last spin
        self._attr_native_value = reading.value
        self._attr_extra_state_attributes = {"code": f"0x{reading.code:02X}"}


def _options(field) -> list[str]:
    return sorted(set(field.values.values()))


class NumberSetting(Setting):
    def __init__(self, appliance, key: str) -> None:
        super().__init__(appliance, key, NUMBER)
        unit = {"min": UnitOfTime.MINUTES, "Wh": UnitOfEnergy.WATT_HOUR}[self.field.unit] if self.field and self.field.unit else UNITS.get(key)
        if unit:
            self._attr_native_unit_of_measurement = unit
            self._attr_device_class = SensorDeviceClass.ENERGY if unit == UnitOfEnergy.WATT_HOUR else SensorDeviceClass.DURATION

    def fits(self, value) -> bool:
        return type(value) in (int, float)  # it may have been a list of texts before

    def update_from(self, status: appliances.Status) -> None:
        if (reading := self.reading(status)) is not None:
            self._attr_native_value = reading.value


class ExtraRinse(NumberSetting):
    """Rinses added with the Extra Rinse button, as set for the cycle.

    The washer counts the setting down as it does the extra rinses (a Towels cycle with +1 reads 0 from the end of its
    first rinse), so while a cycle runs this keeps the highest value it was set to.
    """

    def update_from(self, status: appliances.Status) -> None:
        reading, before = self.reading(status), self._attr_native_value
        value = reading.value if reading else None
        if not (status.running and isinstance(before, int) and isinstance(value, int) and value < before):
            super().update_from(status)


class Energy(NumberSetting):
    """Energy the current (or last) cycle has used; starts again from 0 with each cycle."""

    _attr_state_class = SensorStateClass.TOTAL_INCREASING


def _number(appliance, key: str) -> NumberSetting:
    return {"extra_rinse": ExtraRinse, "energy": Energy}.get(key, NumberSetting)(appliance, key)
