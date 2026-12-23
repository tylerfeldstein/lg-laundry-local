"""Status, time remaining, cycle time, progress, finish time, and each appliance's course and settings."""

from __future__ import annotations

from datetime import timedelta
import logging

from homeassistant.components.sensor import (
    RestoreSensor,
    SensorDeviceClass,
    SensorStateClass,
)
from homeassistant.const import PERCENTAGE, EntityCategory, UnitOfEnergy, UnitOfTime
from homeassistant.util import dt as dt_util

from . import appliances
from .appliances import dryer, protocol, washer
from .entity import LaundryEntity

_LOGGER = logging.getLogger(__name__)


async def async_setup_entry(hass, entry, async_add_entities):
    entities = []
    for appliance in entry.runtime_data.appliances.values():
        entities += [Status(appliance), Remaining(appliance), CycleTime(appliance), Progress(appliance), FinishesAt(appliance)]
        if appliance.type == protocol.WASHER:
            entities += [
                SettingEnum(appliance, "course", "washer", "course", washer.COURSES, "mdi:washing-machine"),
                SettingEnum(
                    appliance, "downloaded_course", "washer", "downloaded_course", washer.DOWNLOADED_COURSES,
                    "mdi:download-box-outline",
                ),
                SettingEnum(
                    appliance, "wash_temperature", "washer", "temperature", washer.TEMPERATURES, "mdi:thermometer",
                    keep_mid_cycle=True,
                ),
                SettingEnum(appliance, "spin", "washer", "spin", washer.SPIN_SPEEDS, "mdi:autorenew"),
                SettingEnum(appliance, "soil", "washer", "soil", washer.SOIL_LEVELS, "mdi:liquid-spot", keep_mid_cycle=True),
                ExtraRinse(appliance),
                RinsesLeft(appliance),
                DelayWash(appliance),
                Energy(appliance),
                TubCleanCount(appliance),
            ]
        if appliance.type == protocol.DRYER:
            entities += [
                SettingEnum(appliance, "course", "dryer", "course", dryer.COURSES, "mdi:tumble-dryer"),
                SettingEnum(appliance, "dry_level", "dryer", "dry_level", dryer.DRY_LEVELS, "mdi:water-percent"),
                SettingEnum(appliance, "temperature_setting", "dryer", "temperature", dryer.TEMPERATURES, "mdi:thermometer"),
                SettingEnum(
                    appliance, "downloaded_course", "dryer", "downloaded_course", dryer.DOWNLOADED_COURSES,
                    "mdi:download-box-outline",
                ),
                TimeDry(appliance),
                MoreLessTime(appliance),
            ]
    async_add_entities(entities)


class _Sensor(LaundryEntity, RestoreSensor):
    async def async_restore(self) -> None:
        if (last := await self.async_get_last_sensor_data()) is not None:
            options = getattr(self, "_attr_options", None)
            if options and last.native_value not in options:
                return  # an enum value since renamed (soil "none" → "not_selected"); HA would refuse the entity
            self._attr_native_value = last.native_value


class Status(_Sensor):
    _attr_device_class = SensorDeviceClass.ENUM
    _attr_options = appliances.STATES

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "status")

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
    page and the Live Activity."""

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


class _WasherValue(_Sensor):
    """A number the washer reports with its settings."""

    _field = ""

    def update_from(self, status: appliances.Status) -> None:
        if status.washer is not None:
            self._attr_native_value = getattr(status.washer, self._field)


class ExtraRinse(_WasherValue):
    """Rinses added with the Extra Rinse button (0-3), as set for the cycle.

    The washer counts the setting down as it does the extra rinses (a Towels cycle with +1 reads 0 from the end of its
    first rinse), so while a cycle runs this keeps the highest value it was set to.
    """

    _attr_icon = "mdi:water-plus"
    _field = "extra_rinse"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "extra_rinse")

    def update_from(self, status: appliances.Status) -> None:
        if status.washer is None:
            return
        value = status.washer.extra_rinse
        if status.state in appliances.RUNNING and isinstance(self._attr_native_value, int) and value < self._attr_native_value:
            return
        self._attr_native_value = value


class RinsesLeft(_WasherValue):
    """Rinses still to come this cycle, the extra ones included (Normal 1, Towels 3); counts down as each one ends."""

    _attr_icon = "mdi:water-sync"
    _field = "rinses_left"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "rinses_left")


class DelayWash(_WasherValue):
    """Minutes left on Delay Wash before the cycle starts; 0 when no delay is set."""

    _attr_device_class = SensorDeviceClass.DURATION
    _attr_native_unit_of_measurement = UnitOfTime.MINUTES
    _attr_icon = "mdi:clock-plus-outline"
    _field = "delay"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "delay_wash")


class Energy(_WasherValue):
    """Energy the current (or last) cycle has used; starts again from 0 with each cycle."""

    _attr_device_class = SensorDeviceClass.ENERGY
    _attr_native_unit_of_measurement = UnitOfEnergy.WATT_HOUR
    _attr_state_class = SensorStateClass.TOTAL_INCREASING
    _field = "energy"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "energy")


class TubCleanCount(_WasherValue):
    """Washes since the last Tub Clean (the washer asks for one at 30)."""

    _attr_icon = "mdi:counter"
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _field = "tub_clean_count"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "tub_clean_count")


class SettingEnum(_Sensor):
    """One of the appliance's settings as the panel shows it; a code not seen yet is unknown and logged once."""

    _attr_device_class = SensorDeviceClass.ENUM

    def __init__(
        self, appliance, key: str, source: str, field: str, codes: dict[int, str], icon: str, keep_mid_cycle: bool = False
    ) -> None:
        super().__init__(appliance, key)
        self._source, self._field, self._codes = source, field, codes
        self._keep_mid_cycle = keep_mid_cycle
        self._attr_options = sorted(set(codes.values()))
        self._attr_icon = icon
        self._warned: set[int] = set()

    def update_from(self, status: appliances.Status) -> None:
        if (settings := getattr(status, self._source)) is None:
            return
        code = getattr(settings, self._field)
        if self._keep_mid_cycle and code == 0 and status.state in appliances.RUNNING and self._attr_native_value:
            return  # the washer clears soil (after washing) and temperature (for the spin) to 0; keep what the cycle was set to
        self._attr_native_value = self._codes.get(code)
        self._attr_extra_state_attributes = {"code": f"0x{code:02X}"}
        if self._attr_native_value is None and code not in self._warned:
            self._warned.add(code)
            _LOGGER.warning("%s reported an unknown %s 0x%02X", self.appliance.name, self._field, code)


class TimeDry(_Sensor):
    """The Time Dry length (20-60 min); unknown on other courses."""

    _attr_device_class = SensorDeviceClass.DURATION
    _attr_native_unit_of_measurement = UnitOfTime.MINUTES
    _attr_icon = "mdi:timer-cog-outline"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "time_dry")

    def update_from(self, status: appliances.Status) -> None:
        if status.dryer is not None:
            self._attr_native_value = status.dryer.time_dry or None


class MoreLessTime(_Sensor):
    """Minutes added (+) or taken off (-) the course's default time with the More/Less Time buttons."""

    _attr_device_class = SensorDeviceClass.DURATION
    _attr_native_unit_of_measurement = UnitOfTime.MINUTES
    _attr_entity_category = EntityCategory.DIAGNOSTIC
    _attr_icon = "mdi:plus-minus-variant"

    def __init__(self, appliance) -> None:
        super().__init__(appliance, "more_less_time")

    def update_from(self, status: appliances.Status) -> None:
        if status.dryer is not None:
            self._attr_native_value = status.dryer.more_less
