"""What the setup tool (setup-tool/) reads and writes, on Home Assistant's own web server, for admins only.

The setup adds an appliance that has connected. The decoding tool sees the status records and hands over a model file. The
only thing they can make an appliance do is report its status.
"""

from __future__ import annotations

from http import HTTPStatus
from pathlib import Path
import time

from aiohttp import web
import voluptuous as vol

from homeassistant.components import persistent_notification
from homeassistant.components.http import KEY_HASS, HomeAssistantView, require_admin
from homeassistant.config_entries import ConfigEntry, ConfigEntryState
from homeassistant.const import CONF_ID, CONF_NAME, CONF_TYPE
from homeassistant.core import HomeAssistant
from homeassistant.exceptions import ServiceValidationError
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.util import slugify

from .appliances import protocol
from .appliances.models import MAX_FILE, own_files, save, take_out
from .const import (
    CONF_APPLIANCES,
    CONF_HTTPS_PORT,
    CONF_LIVE_ACTIVITY,
    CONF_MQTT_HOST,
    CONF_MQTT_PORT,
    CONF_MQTT_SERVER,
    CONF_OPEN,
    CONF_SETTINGS,
    DOMAIN,
    MODEL_FILES,
)
from .hub import Appliance, Hub
from .log import Log

log = Log("tool")


def register_tool_views(hass: HomeAssistant) -> None:
    for view in (AppliancesView, ApplianceView, LiveActivityView, PreviewView, SettingsView, CertificateView, RecordsView, ModelView):
        hass.http.register_view(view())


def _entry(request: web.Request) -> ConfigEntry:
    for entry in request.app[KEY_HASS].config_entries.async_entries(DOMAIN):
        if entry.state is ConfigEntryState.LOADED:
            return entry
    raise web.HTTPServiceUnavailable(text="lg_laundry isn't running")


def _hub(request: web.Request) -> Hub:
    return _entry(request).runtime_data


def _prefix(hass: HomeAssistant, appliance: Appliance) -> str:
    """What its entities start with. They keep it when the appliance gets another name."""
    status = er.async_get(hass).async_get_entity_id("sensor", DOMAIN, f"{appliance.did}_status")
    if status and status.endswith("_status"):
        return status.removeprefix("sensor.").removesuffix("_status")
    return slugify(appliance.name)


def _about(hub: Hub, appliance: Appliance, added: set[str] = frozenset()) -> dict:
    status, layout = appliance.status, appliance.layout
    return {
        "id": appliance.did,
        "name": appliance.name,
        "prefix": _prefix(hub.hass, appliance),
        "added_here": appliance.did in added,  # and not in configuration.yaml
        "type": appliance.type,
        "model": appliance.thinq_model,
        "connected": hub.transport.connected(appliance.did),
        "registered": appliance.registration is not None,
        # A similar model's file isn't its own.
        "model_file": layout.id if layout else None,
        "listed": layout is not None and appliance.thinq_model in layout.models,
        "own_file": layout is not None and layout.own,
        "file_problem": hub.file_problem(appliance),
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
        added = {a[CONF_ID] for a in _entry(request).options.get(CONF_APPLIANCES, [])}
        return self.json(
            {
                "appliances": [_about(hub, a, added) for a in hub.appliances.values()],
                "not_configured": len(hub.strangers),
                "new": [{"id": a.did, "type": a.type or None, "model": a.thinq_model} for a in hub.strangers.values()],
            }
        )


class ApplianceView(HomeAssistantView):
    """Adds an appliance that has connected, and removes one that was added here. One in configuration.yaml is changed there."""

    url = "/api/lg_laundry/appliances/{did}"
    name = "api:lg_laundry:appliance"

    @require_admin
    async def put(self, request: web.Request, did: str) -> web.Response:
        entry = _entry(request)
        hub: Hub = entry.runtime_data
        try:
            data = await request.json()
            name, kind = str(data[CONF_NAME]).strip(), data[CONF_TYPE]
        except (ValueError, KeyError, TypeError) as err:
            raise web.HTTPBadRequest from err
        added = {a[CONF_ID]: a for a in entry.options.get(CONF_APPLIANCES, [])}
        if did not in hub.strangers and did not in added:
            raise web.HTTPNotFound
        if kind not in (protocol.WASHER, protocol.DRYER) or not 0 < len(name) <= 50 or not slugify(name, separator=""):
            return self.json_message("It needs a name, and to be a washer or a dryer", HTTPStatus.BAD_REQUEST)
        if any(slugify(a.name) == slugify(name) for a in hub.appliances.values() if a.did != did):
            return self.json_message("Another appliance has this name", HTTPStatus.CONFLICT)
        known = did in added
        added[did] = {CONF_ID: did, CONF_NAME: name, CONF_TYPE: kind}
        await _save_appliances(request, entry, list(added.values()))
        persistent_notification.async_dismiss(request.app[KEY_HASS], f"{DOMAIN}_{did}")
        log.info("changed" if known else "added", f"The setup {'changed' if known else 'added'} the appliance", did, type=kind)
        return self.json({CONF_ID: did})

    @require_admin
    async def delete(self, request: web.Request, did: str) -> web.Response:
        entry = _entry(request)
        added = {a[CONF_ID]: a for a in entry.options.get(CONF_APPLIANCES, [])}
        if added.pop(did, None) is None:
            raise web.HTTPNotFound
        devices = dr.async_get(request.app[KEY_HASS])
        if device := devices.async_get_device(identifiers={(DOMAIN, did)}):
            devices.async_remove_device(device.id)
        await _save_appliances(request, entry, list(added.values()))
        log.info("removed", "The setup took the appliance out", did)
        return self.json({CONF_ID: did})


class LiveActivityView(HomeAssistantView):
    """Turns running cycles on phones on (`open` is a page), or off (null). `live_activity:` in configuration.yaml
    wins over it."""

    url = "/api/lg_laundry/live_activity"
    name = "api:lg_laundry:live_activity"

    @require_admin
    async def put(self, request: web.Request) -> web.Response:
        try:
            page = (await request.json())[CONF_OPEN]
        except (ValueError, KeyError, TypeError) as err:
            raise web.HTTPBadRequest from err
        entry, hass = _entry(request), request.app[KEY_HASS]
        in_yaml = CONF_LIVE_ACTIVITY in hass.data[DOMAIN].conf
        if page is None and in_yaml:
            return self.json_message("live_activity is in configuration.yaml. Take it out there", HTTPStatus.CONFLICT)
        if page is not None and (not isinstance(page, str) or not page.startswith("/") or len(page) > 200):
            return self.json_message("It needs a page of Home Assistant, such as /lg-laundry", HTTPStatus.BAD_REQUEST)
        chosen = None if page is None else {CONF_OPEN: page}
        if entry.options.get(CONF_LIVE_ACTIVITY) != chosen:
            log.info("lock_screen", "The setup turned running cycles on phones on or off", on=chosen is not None)
            hass.config_entries.async_update_entry(entry, options={**entry.options, CONF_LIVE_ACTIVITY: chosen})
            if not in_yaml and entry.state is ConfigEntryState.LOADED:
                from . import async_show_cycles  # it imports this module

                await async_show_cycles(hass, entry, chosen)  # not a reload, which would cut the appliances off
        return self.json({CONF_OPEN: page})


class PreviewView(HomeAssistantView):
    """A sample cycle on one phone, for trying it. post starts it, and put goes on to a step; after the last one it is
    done. get says whether the device has the card, which it needs to have before it can change."""

    url = "/api/lg_laundry/preview"
    name = "api:lg_laundry:preview"

    @require_admin
    async def get(self, request: web.Request) -> web.Response:
        return self.json(self._sample(request).state())

    @require_admin
    async def post(self, request: web.Request) -> web.Response:
        hass = request.app[KEY_HASS]
        _entry(request)
        now = hass.data[DOMAIN]
        if now.live_activity is None or now.showing is None:
            return self.json_message("Running cycles on phones are off", HTTPStatus.CONFLICT)
        try:
            data = vol.Schema({vol.Required("device_id"): str, vol.Required("appliance"): vol.In(["washer", "dryer"])})(await request.json())
            sample = now.live_activity.Preview(hass, now.showing, data["device_id"], data["appliance"])
        except (ValueError, vol.Invalid, ServiceValidationError) as err:
            return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
        if now.preview:
            await now.preview.stop()
        now.preview = sample
        await sample.start()
        log.info("sample", "A sample cycle on a phone started", type=data["appliance"])
        return self.json(sample.state())

    @require_admin
    async def put(self, request: web.Request) -> web.Response:
        sample = self._sample(request)
        try:
            step = vol.Schema({vol.Required("step"): vol.All(int, vol.Range(min=0))})(await request.json())["step"]
        except (ValueError, vol.Invalid) as err:
            raise web.HTTPBadRequest from err
        await sample.go(step)
        return self.json(sample.state())

    def _sample(self, request: web.Request):
        _entry(request)
        if (sample := request.app[KEY_HASS].data[DOMAIN].preview) is None:
            raise web.HTTPNotFound
        return sample


class SettingsView(HomeAssistantView):
    """How the appliances reach Home Assistant: the built-in servers, or your own proxy or broker (docs/server-setup.md).

    Certificates and names depend on it, so a change counts from the next start of Home Assistant."""

    url = "/api/lg_laundry/settings"
    name = "api:lg_laundry:settings"
    KEYS = (CONF_MQTT_SERVER, CONF_MQTT_HOST, CONF_MQTT_PORT, CONF_HTTPS_PORT)

    @require_admin
    async def get(self, request: web.Request) -> web.Response:
        _entry(request)
        now = request.app[KEY_HASS].data[DOMAIN]
        return self.json({**{key: now.conf.get(key) for key in self.KEYS}, "yaml": now.yaml})

    @require_admin
    async def put(self, request: web.Request) -> web.Response:
        from . import CONFIG_SCHEMA  # it imports this module

        entry, hass = _entry(request), request.app[KEY_HASS]
        if hass.data[DOMAIN].yaml:
            return self.json_message("These are set in configuration.yaml. Change them there", HTTPStatus.CONFLICT)
        try:
            data = await request.json()
            chosen = {key: data[key] for key in self.KEYS if data.get(key) is not None}
            CONFIG_SCHEMA({DOMAIN: chosen})
        except vol.Invalid as err:
            return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
        except (ValueError, AttributeError, TypeError) as err:
            raise web.HTTPBadRequest from err
        hass.config_entries.async_update_entry(entry, options={**entry.options, CONF_SETTINGS: chosen})
        log.info(
            "settings", "The setup changed how the appliances connect, from the next start", own_broker=CONF_MQTT_SERVER in chosen,
            own_proxy=CONF_MQTT_HOST in chosen, mqtt_port=chosen.get(CONF_MQTT_PORT), https_port=chosen.get(CONF_HTTPS_PORT),
        )
        return self.json({"restart": True})


class CertificateView(HomeAssistantView):
    """server.crt and server.key from ca_dir, for your own proxy or broker. The CA's own key never leaves Home Assistant."""

    url = "/api/lg_laundry/certificate"
    name = "api:lg_laundry:certificate"

    @require_admin
    async def get(self, request: web.Request) -> web.Response:
        _entry(request)
        authority = request.app[KEY_HASS].data[DOMAIN].enrollment.authority
        return self.json(
            {"certificate": authority.server_cert.decode(), "key": authority.server_key.decode()},
            headers={"Cache-Control": "no-store"},
        )


async def _save_appliances(request: web.Request, entry: ConfigEntry, appliances: list[dict]) -> None:
    """Makes their entities. The ones that are connected stay connected."""
    if entry.options.get(CONF_APPLIANCES) == appliances:
        return
    hass, hub = request.app[KEY_HASS], entry.runtime_data
    hass.config_entries.async_update_entry(entry, options={**entry.options, CONF_APPLIANCES: appliances})
    settings = hass.data[DOMAIN]
    settings.kept = hub if hub.stop_poll is not None else None  # with your own broker it may not have started yet
    try:
        await hass.config_entries.async_reload(entry.entry_id)
    finally:
        if settings.kept is hub:  # nobody took it over
            settings.kept = None
            if entry.state is not ConfigEntryState.LOADED:
                await hub.async_stop()


class RecordsView(HomeAssistantView):
    """The status records after number `after`, oldest first. Each call also lets the appliance be asked for its status.

    While none was recognised there are `frames` too: the messages after that number, whatever they are. `messages` has the
    forms they come in, the one that looks most like the status first, with the `record` a model file would need to have the
    status read from it (docs/developers/protocol.md)."""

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
        hub.async_ask(appliance, "fresh" in request.query)
        now = time.monotonic()
        said = {
            **_about(hub, appliance),
            # Seconds since the latest record, changed or not.
            "age": round(now - appliance.record_at, 2) if appliance.record_at else None,
            # Whether it says by itself when something changes. Every other one only does when it is asked.
            "pushes": appliance.pushes,
            # Lower than `after` when Home Assistant was restarted: the numbers begin again.
            "last": appliance.heard.last,
            "records": [
                {"number": number, "time": at.isoformat(), "data": rec.hex()} for number, at, rec in appliance.heard.records if number > after
            ],
        }
        if not appliance.heard.records:
            said["frames"] = [
                {"number": f.number, "time": f.at.isoformat(), "data": f.data, "body": f.body.hex(), "starts": f.starts}
                for f in appliance.heard.frames if f.number > after
            ]
            said["messages"] = [
                {
                    "starts": form.starts, "length": form.length, "count": form.count, "different": form.different,
                    "answers": form.answers, "age": round(now - form.clock, 1), "body": form.body.hex(), "record": protocol.place(form.body),
                }
                for form in appliance.heard.likely(appliance.type)
            ]
        return self.json(said)


class ModelView(HomeAssistantView):
    """The user's model files in <config>/lg_laundry_models/. One that is sent is used at once; get and delete are for `?model=`."""

    url = "/api/lg_laundry/model"
    name = "api:lg_laundry:model"

    @require_admin
    async def get(self, request: web.Request) -> web.Response:
        hass = request.app[KEY_HASS]
        found = await hass.async_add_executor_job(own_files, Path(hass.config.path(MODEL_FILES)), request.query.get("model", ""))
        if not found:
            raise web.HTTPNotFound
        return self.json(found[-1][1])  # the last one wins, as at the start

    @require_admin
    async def delete(self, request: web.Request) -> web.Response:
        """The integration's own file for the model counts again. A file for several models only loses this one."""
        hub, hass, model = _hub(request), request.app[KEY_HASS], request.query.get("model", "")
        folder = Path(hass.config.path(MODEL_FILES))
        async with hub.saving:
            found = await hass.async_add_executor_job(own_files, folder, model)
            if not found:
                raise web.HTTPNotFound
            await hass.async_add_executor_job(take_out, found, model)
            log.info("model_file_removed", "Removed a model file", files=", ".join(file.name for file, _ in found))
            await hub.async_reload_models(folder)
        return self.json({"model": model})

    @require_admin
    async def post(self, request: web.Request) -> web.Response:
        hub, hass = _hub(request), request.app[KEY_HASS]
        if (request.content_length or 0) > MAX_FILE:
            raise web.HTTPRequestEntityTooLarge(MAX_FILE, request.content_length or 0)
        text, folder = await request.text(), Path(hass.config.path(MODEL_FILES))
        # One after the other, so that the last one that was sent is the one that stays.
        async with hub.saving:
            try:
                layout = hub.models.check(text)
                file, aside = await hass.async_add_executor_job(save, folder, layout, text, hub.models.base, "replace" in request.query)
            except (OSError, ValueError) as err:  # ModelError is one, too
                log.warning("model_file_refused", "A model file from the decoding tool can't be used", reason=err)
                return self.json_message(str(err), HTTPStatus.BAD_REQUEST)
            log.info("model_file", "Saved a model file from the decoding tool", file=file.name, settings=len(layout.fields))
            if aside:
                log.info("model_file_kept", "The file that was there is kept next to it", file=aside.name)
            await hub.async_reload_models(folder)
        # `old`: where the file is that was there before, if it isn't in the new one.
        return self.json({"file": f"{MODEL_FILES}/{file.name}", **({"old": f"{MODEL_FILES}/{aside.name}"} if aside else {})})
