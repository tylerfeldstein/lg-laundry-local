"""What the decoding tool (setup-tool/src/decode.ts) reads and writes, on Home Assistant's own web server, for admins only.

It sees the appliances' status records and hands over a model file. The only thing it can make an appliance do is report
its status.
"""

from __future__ import annotations

from http import HTTPStatus
import json
import os
from pathlib import Path
import tempfile
import time

from aiohttp import web

from homeassistant.components.http import KEY_HASS, HomeAssistantView, require_admin
from homeassistant.config_entries import ConfigEntryState
from homeassistant.core import HomeAssistant

from .appliances import ModelError
from .appliances.models import MAX_FILE
from .const import DOMAIN, MODEL_FILES
from .hub import Appliance, Hub
from .log import Log

log = Log("tool")


def register_tool_views(hass: HomeAssistant) -> None:
    for view in (AppliancesView, RecordsView, ModelView):
        hass.http.register_view(view())


def _hub(request: web.Request) -> Hub:
    for entry in request.app[KEY_HASS].config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            return entry.runtime_data
    raise web.HTTPServiceUnavailable(text="lg_laundry isn't running")


def _about(hub: Hub, appliance: Appliance) -> dict:
    status, layout = appliance.status, appliance.layout
    return {
        "id": appliance.did,
        "name": appliance.name,
        "type": appliance.type,
        "model": appliance.thinq_model,
        "connected": hub.transport.connected(appliance.did),
        "registered": appliance.registration is not None,
        # A similar model's file isn't its own.
        "model_file": layout.id if layout else None,
        "listed": layout is not None and appliance.thinq_model in layout.models,
        "own_file": layout is not None and layout.own,
        "state": status.state if status else None,
        "remaining": status.remaining if status else None,
        "total": status.total if status else None,
        "settings": {key: reading.value for key, reading in status.settings.items()} if status else {},
    }


class AppliancesView(HomeAssistantView):
    url = "/api/lg_laundry/appliances"
    name = "api:lg_laundry:appliances"

    @require_admin
    async def get(self, request: web.Request) -> web.Response:
        hub = _hub(request)
        return self.json({"appliances": [_about(hub, a) for a in hub.appliances.values()], "not_configured": len(hub.strangers)})


class RecordsView(HomeAssistantView):
    """The status records after number `after`, oldest first. Each call also lets the appliance be asked for its status."""

    url = "/api/lg_laundry/appliances/{did}/records"
    name = "api:lg_laundry:records"

    @require_admin
    async def get(self, request: web.Request, did: str) -> web.Response:
        hub = _hub(request)
        if (appliance := hub.appliances.get(did)) is None:
            raise web.HTTPNotFound
        try:
            after = int(request.query.get("after", 0))
        except ValueError as err:
            raise web.HTTPBadRequest from err
        hub.async_ask(appliance)
        return self.json(
            {
                **_about(hub, appliance),
                # Seconds since the latest record, changed or not.
                "age": round(time.monotonic() - appliance.record_at, 1) if appliance.record_at else None,
                # Lower than `after` when Home Assistant was restarted: the numbers begin again.
                "last": appliance.records[-1][0] if appliance.records else 0,
                "records": [
                    {"number": number, "time": at.isoformat(), "data": rec.hex()}
                    for number, at, rec in appliance.records if number > after
                ],
            }
        )


class ModelView(HomeAssistantView):
    """Takes a model file, puts it in <config>/lg_laundry_models/, and uses it at once."""

    url = "/api/lg_laundry/model"
    name = "api:lg_laundry:model"

    @require_admin
    async def post(self, request: web.Request) -> web.Response:
        hub, hass = _hub(request), request.app[KEY_HASS]
        if (request.content_length or 0) > MAX_FILE:
            raise web.HTTPRequestEntityTooLarge(MAX_FILE, request.content_length or 0)
        text = await request.text()
        try:
            layout = hub.models.add_own(text)
            # The name is the ThinQ model, which has only letters, digits, _ . and - (models.py).
            file = Path(hass.config.path(MODEL_FILES)) / f"{layout.id}.json"
            await hass.async_add_executor_job(_write, file, json.dumps(json.loads(text), indent=2, ensure_ascii=False) + "\n")
        except (ModelError, OSError) as err:
            log.warning("model_file_refused", "A model file from the decoding tool can't be used", reason=err)
            return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
        log.info("model_file", "Saved a model file from the decoding tool", file=file.name, settings=len(layout.fields))
        hub.async_models_changed()
        return self.json({"file": f"{MODEL_FILES}/{file.name}"})


def _write(file: Path, text: str) -> None:
    file.parent.mkdir(exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=file.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(text)
        os.chmod(temporary, 0o644)
        os.replace(temporary, file)
    except OSError:
        Path(temporary).unlink(missing_ok=True)
        raise
