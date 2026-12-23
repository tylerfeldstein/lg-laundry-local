"""Settings > Devices & services > LG Laundry > Download diagnostics: what is needed to support another model."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .hub import Appliance, Hub
from .transport import BuiltIn


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: ConfigEntry) -> dict:
    """No uuids, names, addresses or certificates: people attach this file to public issues."""
    hub: Hub = entry.runtime_data
    return {
        "server": "built-in" if isinstance(hub.transport, BuiltIn) else "own broker",
        "appliances": [_appliance(hub, a) for a in hub.appliances.values()],
        "not_configured": [a.thinq_model for a in hub.strangers.values()],
    }


def _appliance(hub: Hub, appliance: Appliance) -> dict:
    # Only these: the rest of appInfo holds the Wi-Fi's name and where you live.
    info = {k: v for k, v in appliance.info.items() if k in ("DeviceType", "modelName", "softVer", "appVersion", "modemType", "protocolVer")}
    return {
        "type": appliance.type,
        "model": appliance.model,
        "thinq_model": appliance.thinq_model,
        "info": info,
        "connected": hub.transport.connected(appliance.did),
        "registration": appliance.registration,
        "decoded": appliance.status is not None,
        "state": appliance.status.state if appliance.status else None,
        "frames": [{"time": at.isoformat(timespec="seconds"), "data": data} for at, data in appliance.frames],
    }
