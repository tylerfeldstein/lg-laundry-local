"""Settings > Devices & services > LG Laundry > Download diagnostics: what is needed to support another model."""

from __future__ import annotations

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant

from .hub import Appliance, Hub
from .log import RECENT
from .transport import BuiltIn


async def async_get_config_entry_diagnostics(hass: HomeAssistant, entry: ConfigEntry) -> dict:
    """No uuids, names, addresses or certificates: people attach this file to public issues."""
    hub: Hub = entry.runtime_data
    return {
        "server": "built-in" if isinstance(hub.transport, BuiltIn) else "own broker",
        "appliances": [_appliance(hub, a) for a in hub.appliances.values()],
        "not_configured": [a.thinq_model for a in hub.strangers.values()],
        "log": list(RECENT),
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
        "model_file": appliance.layout.id if appliance.layout else None,
        "own_model_file": appliance.layout is not None and appliance.layout.own,
        "model_file_problem": hub.file_problem(appliance),
        "state": appliance.status.state if appliance.status else None,
        "settings": {k: r.value for k, r in appliance.status.settings.items()} if appliance.status else None,
        "records": [{"time": at.isoformat(timespec="seconds"), "data": rec.hex()} for _seq, at, rec in list(appliance.heard.records)[-200:]],
        # The forms its messages come in, the one that looks most like the status first.
        "messages": [
            {"starts": f.starts, "length": f.length, "count": f.count, "different": f.different, "answers": f.answers}
            for f in appliance.heard.likely(appliance.type)
        ],
        "frames": [{"time": f.at.isoformat(timespec="seconds"), "data": f.data} for f in appliance.heard.frames],
    }
