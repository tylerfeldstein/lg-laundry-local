"""The configuration is YAML (configuration.yaml `lg_laundry:`). At each start it is imported into the one
config entry, which owns the devices and entities; there is nothing to set up in the UI."""

from __future__ import annotations

from homeassistant.config_entries import ConfigFlow

from .const import DOMAIN


class LaundryConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_import(self, data):
        await self.async_set_unique_id(DOMAIN)
        # Already imported: take the YAML as it is now (reloads the entry when it changed).
        self._abort_if_unique_id_configured(updates=data)
        return self.async_create_entry(title="LG Laundry", data=data)

    async def async_step_user(self, user_input=None):
        return self.async_abort(reason="yaml_only")
