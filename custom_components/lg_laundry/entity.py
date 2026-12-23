"""Shared base: one Home Assistant device per appliance, updated when the hub decodes a new status."""

from __future__ import annotations

from homeassistant.core import callback
from homeassistant.helpers.device_registry import DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity import Entity

from .appliances import Status
from .const import DOMAIN, signal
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
