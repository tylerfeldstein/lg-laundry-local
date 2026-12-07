"""LG washer and dryer without LG's cloud.

The appliances' Wi-Fi modules talk ThinQ2: at setup they ask https://common.lgthinq.com/route for their servers, get
a client certificate signed, then connect over MQTTS and stream status. Here:
- common.lgthinq.com resolves in the house (local DNS override) to a reverse proxy that serves HTTPS for that name
  and routes /route and /device/ to this component's HTTP views (views.py); certificates come from your own private
  "LG ThinQ" CA (docs/server-setup.md).
- The appliances then connect to Mosquitto's TLS listener (8883 by default), where each may use only its own
  topics. hub.py answers their registration and reads their status through Home Assistant's MQTT integration;
  each appliance is a device with sensors.

Configured in configuration.yaml (`lg_laundry:`), imported into one config entry at each start. See docs/install.md.
"""

from __future__ import annotations

import logging
from pathlib import Path

import voluptuous as vol

from homeassistant.config_entries import SOURCE_IMPORT, ConfigEntry
from homeassistant.const import CONF_ID, CONF_NAME, CONF_TYPE, Platform
from homeassistant.core import HomeAssistant
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.helpers.typing import ConfigType

from . import protocol
from .const import CONF_API_SERVER, CONF_APPLIANCES, CONF_CA_DIR, CONF_MODEL, CONF_MQTT_SERVER, DOMAIN
from .hub import Appliance, Hub
from .views import register_views

_LOGGER = logging.getLogger(__name__)

PLATFORMS = [Platform.SENSOR, Platform.BINARY_SENSOR]

CONFIG_SCHEMA = vol.Schema(
    {
        DOMAIN: vol.Schema(
            {
                vol.Required(CONF_API_SERVER): cv.url,
                vol.Required(CONF_MQTT_SERVER): cv.string,
                vol.Optional(CONF_CA_DIR, default="/etc/lg-laundry-ca"): cv.string,
                vol.Required(CONF_APPLIANCES): vol.All(
                    cv.ensure_list,
                    [
                        vol.Schema(
                            {
                                vol.Required(CONF_ID): vol.All(cv.string, vol.Lower),
                                vol.Required(CONF_NAME): cv.string,
                                vol.Required(CONF_TYPE): vol.In([protocol.WASHER, protocol.DRYER]),
                                vol.Optional(CONF_MODEL): cv.string,
                            }
                        )
                    ],
                ),
            }
        )
    },
    extra=vol.ALLOW_EXTRA,
)


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    if DOMAIN not in config:
        return True
    conf = config[DOMAIN]
    ca_dir = Path(conf[CONF_CA_DIR])
    try:
        ca_cert, ca_key = await hass.async_add_executor_job(
            lambda: ((ca_dir / "tls.crt").read_bytes(), (ca_dir / "tls.key").read_bytes())
        )
    except OSError as err:
        _LOGGER.error("LG ThinQ CA not readable in %s (%s): appliance setup won't work", ca_dir, err)
    else:
        register_views(hass, conf[CONF_API_SERVER], conf[CONF_MQTT_SERVER], ca_cert, ca_key)
    hass.async_create_task(
        hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_IMPORT}, data={CONF_APPLIANCES: conf[CONF_APPLIANCES]})
    )
    return True


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    appliances = {
        a[CONF_ID]: Appliance(a[CONF_ID], a[CONF_NAME], a[CONF_TYPE], a.get(CONF_MODEL)) for a in entry.data[CONF_APPLIANCES]
    }
    # Gone for good: the Laundry alerts switches (every mobile app device gets the alerts; people opt out in iOS
    # Settings) and the washer's "Cycles" sensor (it was washes since Tub Clean, now sensor tub_clean_count).
    registry = er.async_get(hass)
    for old in er.async_entries_for_config_entry(registry, entry.entry_id):
        if old.domain == "switch" or (old.domain == "sensor" and old.unique_id.endswith("_cycles")):
            registry.async_remove(old.entity_id)
    hub = entry.runtime_data = Hub(hass, appliances)
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    entry.async_create_background_task(hass, hub.async_start(), f"{DOMAIN} start")
    entry.async_on_unload(hub.async_stop)
    return True


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)
