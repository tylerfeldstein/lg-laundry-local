"""One config entry owns the devices and entities. The setup tool makes it (async_step_user); there is nothing to fill in.
With `lg_laundry:` in configuration.yaml it is made from that, and brought up to date at each start."""

from __future__ import annotations

import voluptuous as vol

from homeassistant.config_entries import ConfigFlow

from .const import CONF_APPLIANCES, DOMAIN

TITLE = "LG Laundry"


class LaundryConfigFlow(ConfigFlow, domain=DOMAIN):
    VERSION = 1

    async def async_step_import(self, data):
        await self.async_set_unique_id(DOMAIN)
        # Already there: take the YAML as it is now (reloads the entry when it changed).
        self._abort_if_unique_id_configured(updates=data)
        return self.async_create_entry(title=TITLE, data=data)

    async def async_step_user(self, user_input=None):
        await self.async_set_unique_id(DOMAIN)
        self._abort_if_unique_id_configured()
        if user_input is None:
            return self.async_show_form(step_id="user", data_schema=vol.Schema({}))
        return self.async_create_entry(title=TITLE, data={CONF_APPLIANCES: []})
