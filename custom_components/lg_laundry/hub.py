"""The appliances: answers their registration, asks them to report, and keeps their latest status."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import timedelta
from pathlib import Path
import time

from homeassistant.components import persistent_notification
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import device_registry as dr
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from . import appliances
from .appliances import protocol, settings
from .appliances.messages import ANSWER, Messages
from .const import DOMAIN, layout_signal, signal
from .log import Log, know
from .transport import BuiltIn, Broker

log = Log("hub")

POLL = timedelta(seconds=30)
# After the first registration (preDeploy) an appliance has to register a second time, as deploy. LG's cloud asks for it
# about 4 s after the appliance acknowledged the first. Some modules don't react but do it when they reconnect, so an
# appliance that hasn't answered by DEPLOY_TIMEOUT gets its connection ended, up to DEPLOY_TRIES times in a row.
NEW_PROVISIONING_DELAY = 4.0
DEPLOY_TIMEOUT = 10.0
DEPLOY_TRIES = 5
# With your own broker: a disconnected appliance comes back and registers within about 30 s. If no registration arrives in
# this time (one was seen going unanswered while Home Assistant was starting), disconnect it again, up to KICK_TRIES times.
REGISTER_TIMEOUT = 120.0
KICK_TRIES = 5
# A WM8900HBA that is on sends its status record right after it registers; one that is off sends only other reports. With
# no record this long after a registration, it is off (otherwise a cycle that ended while nobody listened stays
# "running" until the next one). Other washers are asked for their status instead.
STATUS_TIMEOUT = 60.0
MAX_STRANGERS = 32
HELP = "https://github.com/tylerfeldstein/lg-laundry-local/blob/main/docs/other-models.md"


def _device(registry: dr.DeviceRegistry, appliance: Appliance) -> dr.DeviceEntry | None:
    entry = (DOMAIN, appliance.did)
    if hasattr(registry, "async_get_devices"):  # newer than 2026.7; the other one ends with 2027.8
        return next(iter(registry.async_get_devices(identifiers={entry})), None)
    return registry.async_get_device(identifiers={entry})


@dataclass(eq=False)
class Appliance:
    did: str
    name: str
    type: str
    model: str | None
    status: appliances.Status | None = None
    registration: str | None = None  # preDeploy or deploy, from the latest registration; None after a kick until then
    registered_at: float = 0.0  # time.monotonic() of that registration
    status_at: float = 0.0  # time.monotonic() of the latest status record
    record_at: float = 0.0  # the same, whether or not it could be read
    asked_at: float = 0.0  # time.monotonic() of the latest status request
    pushes: bool = False  # it says by itself when something changes
    unanswered: bool = False  # the request before the latest one had no answer
    unasked: int = 0  # changes it reported after such requests, since it last answered one
    request: int = 0  # which of protocol.STATUS_REQUESTS it is asked with, if its model file doesn't say
    layout: appliances.Layout | None = None  # how its status is read
    read_with: appliances.Layout | None = None  # the same, once a record was
    deploy_tries: int = 0  # reconnects forced since the last deploy
    thinq_model: str | None = None  # what it says it is
    info: dict = field(default_factory=dict)  # appInfo of the latest registration, for diagnostics
    settled: bool = False  # it is certain which settings it has: those of a file for its model, which fits
    fits: bool = False  # a record was read with that file since it registered
    heard: Messages = field(default_factory=Messages)  # everything it sent
    warned: set[str] = field(default_factory=set)

    def warn_once(self, key: str, event: str, message: str, **details) -> None:
        if key not in self.warned:
            self.warned.add(key)
            log.warning(event, message, self.did, model=self.thinq_model, **details)

    def notice(self, rec: bytes, now: float) -> None:
        """Find out whether it reports by itself. A change that comes when nothing was asked says so, and so do two of them
        from one that doesn't answer. It may also have been off while it was asked, which is why one isn't enough."""
        asked = self.record_at < self.asked_at and now - self.asked_at < ANSWER
        if self.heard.records and self.heard.records[-1][2] != rec:
            self.unasked += self.unanswered
            self.pushes = self.pushes or not asked or self.unasked > 1
        elif asked:
            self.unasked = 0
        self.record_at, self.unanswered = now, False

    def hear(self, data: str) -> bool:
        return self.heard.hear(data, dt_util.utcnow(), time.monotonic(), self.asked_at)


@dataclass(eq=False)
class Hub:
    hass: HomeAssistant
    appliances: dict[str, Appliance]
    transport: BuiltIn | Broker
    models: appliances.Library
    strangers: dict[str, Appliance] = field(default_factory=dict)  # washers and dryers that aren't configured
    ignored: set[str] = field(default_factory=set)  # other appliances
    timers: set = field(default_factory=set)
    stop_poll: object = None
    unfollow: Callable[[], None] | None = None  # ends the cycles on phones
    saving: asyncio.Lock = field(default_factory=asyncio.Lock)  # one change of the user's model files after the other

    async def async_start(self) -> None:
        """Raises OSError if the transport can't start."""
        for model, left_out in self.models.partly.items():
            log.warning(
                "model_file_partly", "A part of your model file can't be used. The rest is", file=f"{model}.json", reason="; ".join(left_out),
            )
        for appliance in self.appliances.values():
            self._prepare(appliance)
        await self.transport.async_start(self.async_message)
        self.stop_poll = async_track_time_interval(self.hass, self._poll, POLL)
        if self.transport.reconnect_at_start:
            # An appliance registers only when it connects, and reports only after that registration is answered.
            for appliance in self.appliances.values():
                self.hass.async_create_task(self._kick(appliance, KICK_TRIES))

    def _prepare(self, appliance: Appliance) -> None:
        know(appliance.did, appliance.type)
        # The ThinQ model it had last time, until it registers.
        device = _device(dr.async_get(self.hass), appliance)
        appliance.thinq_model = device.model_id if device else None
        self._expect_layout(appliance)

    @callback
    def async_configure(self, configured: dict[str, Appliance]) -> None:
        """Another list of appliances, or other names for them, while all of them stay connected."""
        known = {**self.strangers, **self.appliances}
        before = set(self.appliances)
        self.strangers = {
            did: a for did, a in known.items() if did not in configured and a.registration and self.transport.connected(did) is not False
        }
        self.appliances = {}
        for did, new in configured.items():
            appliance = self.appliances[did] = known.get(did, new)
            if appliance is new:
                self._prepare(new)
                continue
            new_here = did not in before
            if appliance.type != new.type:
                appliance.layout = appliance.read_with = appliance.status = None
                appliance.fits = False
                appliance.heard.forget_records()
                appliance.warned.clear()
            appliance.name, appliance.type, appliance.model = new.name, new.type, new.model
            know(did, appliance.type)
            self._expect_layout(appliance)  # also from what it said before it was configured
            if new_here:
                self._request_status(appliance)

    async def async_stop(self) -> None:
        if self.stop_poll is not None:
            self.stop_poll()
            self.stop_poll = None
        while self.timers:
            self.timers.pop().cancel()
        await self.transport.async_stop()

    @callback
    def _later(self, delay: float, action, *args) -> None:
        def run() -> None:
            self.timers.discard(handle)
            action(*args)

        handle = self.hass.loop.call_later(delay, run)
        self.timers.add(handle)

    @callback
    def async_message(self, did: str, payload: bytes) -> None:
        msg = protocol.parse(payload)
        if msg is None:
            log.debug("not_json", "Ignored a message that isn't JSON", did, size=len(payload))
            return
        cmd = msg.get("cmd")
        log.debug("message", "The appliance sent a message", did, cmd=cmd)
        appliance = self.appliances.get(did)
        if appliance is None:
            # A new one gets its registration answered too: until then its Wi-Fi light keeps blinking, as if the setup
            # had failed. What it says is kept until it is configured, because some report only when something changes.
            appliance = self.strangers.get(did)
            if appliance is None and cmd in ("preDeploy", "deploy"):
                appliance = self._stranger(did, msg)
            if appliance is None:
                return
            if cmd == "device_packet":
                appliance.hear(str(msg.get("data", "")))
                return
        if cmd in ("preDeploy", "deploy"):
            self._registered(appliance, cmd, msg)
        elif cmd == "completeProvisioning_ack":
            if appliance.registration == "preDeploy":
                self._later(NEW_PROVISIONING_DELAY, self._ask_deploy, appliance, appliance.registered_at)
            if appliance.registration != "preDeploy" or appliance.deploy_tries >= DEPLOY_TRIES:
                self._request_status(appliance)
        elif cmd == "req_timesync":
            self.transport.publish(did, protocol.time_sync(did, dt_util.utcnow(), _mid()))
        elif cmd == "device_packet":
            self._frame(appliance, str(msg.get("data", "")))

    def _registered(self, appliance: Appliance, cmd: str, msg: dict) -> None:
        kind, device_type, appliance.info = protocol.identity(msg)
        appliance.thinq_model = kind or appliance.thinq_model
        appliance.registration, appliance.registered_at, appliance.fits = cmd, time.monotonic(), False
        if cmd == "deploy":
            appliance.deploy_tries = 0
        log.info(
            "registered", "The appliance registered", appliance.did, step=cmd, model=appliance.thinq_model, type=device_type,
            firmware=appliance.info.get("softVer"), modem=appliance.info.get("modemType"),
        )
        self._remember_model(appliance)
        actual = protocol.DEVICE_TYPES.get(device_type or "")
        if device_type and appliance.did in self.appliances and actual != appliance.type:
            appliance.warn_once(
                "type", "wrong_type", f"It is configured as a {appliance.type}, but says it is a "
                f"{actual or 'different kind of appliance'}. Correct its type in configuration.yaml", type=device_type,
            )
        if self._silent_when_off(appliance):
            self._later(STATUS_TIMEOUT, self._check_washer_off, appliance, appliance.registered_at)
        self.transport.publish(appliance.did, protocol.complete_provisioning(appliance.did, cmd, _mid()))

    def _stranger(self, did: str, msg: dict) -> Appliance | None:
        if did in self.ignored or len(self.strangers) + len(self.ignored) >= MAX_STRANGERS:
            return None
        model, device_type, _info = protocol.identity(msg)
        kind = protocol.DEVICE_TYPES.get(device_type or "")
        if device_type and kind is None:
            self.ignored.add(did)
            log.warning("not_laundry", "An appliance that isn't a washer or dryer connected", did, type=device_type, model=model)
            return None
        appliance = self.strangers[did] = Appliance(did, f"The new {kind or 'appliance'}", kind or "", None)
        know(did, kind or "appliance")
        log.warning(
            "new_appliance", "A new appliance connected. Add it with the setup tool, or with the lines in Home "
            "Assistant's notifications (the bell in the sidebar)", did, type=device_type, model=model,
        )
        # Not in the log, which people post in public: this has the appliance's whole id.
        kind = kind or "washer or dryer"
        persistent_notification.async_create(
            self.hass, f"A new {kind} (model {model}) connected. The setup tool adds it. Or add this under `lg_laundry:` "
            f"`appliances:` in configuration.yaml and restart Home Assistant:\n\n```yaml\n    - id: {did}\n      name: {kind.capitalize()}\n"
            f"      type: {kind}\n```", "LG Laundry", f"{DOMAIN}_{did}",
        )
        return appliance

    def _frame(self, appliance: Appliance, data: str) -> None:
        if appliance.hear(data):
            log.debug("frame", "The appliance sent a frame", appliance.did, data=data)
        self._status(appliance, data)

    def _status(self, appliance: Appliance, data: str) -> None:
        if (rec := appliances.record_for(self._file(appliance), appliance.type, data)) is None:
            return
        appliance.notice(rec, time.monotonic())
        appliance.heard.keep(rec, dt_util.utcnow())
        self._read(appliance, rec)

    def _file(self, appliance: Appliance) -> appliances.Layout | None:
        """The model file for its model, the user's or the integration's, whether or not it fits."""
        file = self.models.find(appliance.thinq_model)
        return file if file is not None and file.kind == appliance.type else None

    def file_problem(self, appliance: Appliance) -> str | None:
        """Why the user's file for its model isn't used, or not all of it."""
        model = appliance.thinq_model or ""
        if model in self.models.broken:
            return self.models.broken[model]
        file = self._file(appliance)
        if file is not None and file.own and appliance.heard.records and file.size != (size := len(appliance.heard.records[-1][2])):
            return f"it is for a status of {file.size} bytes, and the machine sends {size}"
        return "; ".join(self.models.partly.get(model, [])) or None

    def _read(self, appliance: Appliance, rec: bytes) -> None:
        layout = appliances.layout_for(self.models, appliance.type, appliance.thinq_model, rec)
        file = self.models.find(appliance.thinq_model)
        if (reason := self.models.broken.get(appliance.thinq_model or "")) is not None:
            appliance.warn_once(
                "broken", "model_file_skipped", "Your model file for this model can't be used, so the appliance is read without it. "
                f"The setup app can make a new one: {HELP}", reason=reason, like=layout.id if layout else None,
            )
        if file is not None and file is not layout and file.kind == appliance.type:
            appliance.warn_once(
                "size", "model_file_unfit", "This model has a model file, but it is for a status of another length, so it isn't used. "
                f"The decoding tool can make one that fits: {HELP}", file=file.id, own=file.own, file_size=file.size, size=len(rec),
                like=layout.id if layout else None, record=rec.hex(),
            )
            if appliance.fits:
                return  # something else that only looks like a status
            if layout is None:
                self._unreadable(appliance)
                return
        elif layout is None:
            appliance.warn_once(
                "layout", "unknown_layout", "No model file describes this appliance's status, so its entities stay unknown. The "
                f"decoding tool can make one: {HELP}", size=len(rec), record=rec.hex(),
            )
            if appliance.read_with is None:
                self._unreadable(appliance)
            return
        elif appliance.thinq_model and appliance.thinq_model not in layout.models:
            appliance.warn_once(
                "model", "unlisted_model", "There is no model file for this model. It is read like a similar one; if a value "
                f"is wrong or missing, the decoding tool can make a file for it: {HELP}",
                like=layout.id, reads="everything" if layout.fields else "state and times", size=len(rec),
            )
        appliance.fits = any(layout is own for own in self.models.files(appliance.thinq_model))
        self._set_layout(appliance, layout, appliance.fits)
        if layout is not appliance.read_with:
            appliance.read_with = layout
            log.info(
                "layout", "Reading the appliance with a model file", appliance.did, file=layout.id,
                own=layout.own, settings=len(layout.fields),
            )
        status = appliances.decode(layout, rec)
        if status is None:
            return
        status = status.after(appliance.status)
        appliance.status_at = appliance.record_at
        if status.state is None:
            appliance.warn_once(
                f"state {status.code}", "unknown_state", f"The appliance reported a state its model file doesn't list. {HELP}",
                code=f"0x{status.code:02X}", record=rec.hex(),
            )
        for key, reading in status.settings.items():
            if reading.value is None and not reading.unset(key) and layout.fields[key].kind in (settings.TEXT, settings.ERROR) and (reading.code or layout.fields[key].kind == settings.TEXT):
                appliance.warn_once(
                    f"{key} {reading.code}", "unknown_value", f"The appliance reported a value its model file doesn't list. {HELP}",
                    setting=key, code=f"0x{reading.code:02X}", record=rec.hex(),
                )
        if status != appliance.status or appliance.status.layout is not layout:
            if appliance.status is None or status.state != appliance.status.state:
                log.info(
                    "state", "The appliance's state changed", appliance.did, state=status.state, code=f"0x{status.code:02X}",
                    remaining=status.remaining, total=status.total,
                )
            appliance.status = status
            async_dispatcher_send(self.hass, signal(appliance.did))

    def _expect_layout(self, appliance: Appliance) -> None:
        """The settings of its model are there before its first record, which then tells whether the file fits."""
        file = self._file(appliance)
        if (at := appliance.heard.collect(file, appliance.type)) is not None:
            appliance.record_at = time.monotonic() - (dt_util.utcnow() - at).total_seconds()
        if appliance.heard.records:
            self._read(appliance, appliance.heard.records[-1][2])
        elif file is not None:
            self._set_layout(appliance, file, False)

    def _set_layout(self, appliance: Appliance, layout: appliances.Layout | None, settled: bool) -> None:
        settled = settled and appliance.thinq_model not in self.models.broken
        if layout is not appliance.layout or settled != appliance.settled:
            appliance.layout, appliance.settled = layout, settled
            async_dispatcher_send(self.hass, layout_signal(appliance.did))

    def _unreadable(self, appliance: Appliance) -> None:
        """Nothing says any more how to read it, so what it said last isn't its status."""
        if appliance.layout is not None:
            appliance.status = appliance.read_with = None
            self._set_layout(appliance, None, False)

    def _remember_model(self, appliance: Appliance) -> None:
        """Keep the ThinQ model with the device: shown on its page, and known at the next start."""
        if appliance.did not in self.appliances:
            return
        registry = dr.async_get(self.hass)
        device = _device(registry, appliance)
        if device is not None and appliance.thinq_model and device.model_id != appliance.thinq_model:
            registry.async_update_device(device.id, model_id=appliance.thinq_model)
        self._expect_layout(appliance)

    async def async_reload_models(self, folder: Path) -> None:
        """Read the user's model files again, as they are now, and the latest record of the appliances they are about."""
        before = {a.did: self.models.files(a.thinq_model) for a in self.appliances.values()}
        await self.hass.async_add_executor_job(self.models.load_own, folder)
        for appliance in self.appliances.values():
            files, old = self.models.files(appliance.thinq_model), before.get(appliance.did, [])
            if len(files) == len(old) and all(a is b for a, b in zip(files, old)):
                continue
            appliance.warned -= {"size", "layout", "model", "broken", "status"}
            appliance.fits = False
            layout = appliance.layout
            if layout is not None and layout.own and not any(layout is file for file in files):
                # That file is gone or was replaced. An appliance that is off without having said so stays off.
                appliance.layout = appliance.read_with = None
                if appliance.status is not None and appliance.status.layout is not None:
                    appliance.status = None
            self._expect_layout(appliance)
            if layout is not None and layout is not appliance.layout:
                # The user did this, so settings that are no longer in the file go.
                appliance.settled = appliance.thinq_model not in self.models.broken
                async_dispatcher_send(self.hass, layout_signal(appliance.did))

    def _silent_when_off(self, appliance: Appliance) -> bool:
        layout = self.models.find(appliance.thinq_model)
        return layout is not None and layout.silent_when_off and appliance.type == layout.kind

    @callback
    def _request_status(self, appliance: Appliance) -> None:
        if self._silent_when_off(appliance):
            return  # it reports by itself
        layout = self.models.find(appliance.thinq_model)
        if layout is None or layout.own:
            # What the file it extends asks with comes first, but that may be a similar model's.
            requests = list(dict.fromkeys([*([layout.request] if layout and layout.request else []), *protocol.STATUS_REQUESTS]))
            if appliance.asked_at and appliance.record_at < appliance.asked_at:
                appliance.request += 1  # no answer: try the next one
            request = requests[appliance.request % len(requests)]
        else:
            request = layout.request or protocol.STATUS_REQUEST
        appliance.unanswered = appliance.record_at < appliance.asked_at
        appliance.asked_at = time.monotonic()
        self.transport.publish(appliance.did, protocol.packet(appliance.did, request, _mid()))

    @callback
    def async_ask(self, appliance: Appliance, fresh: bool = False) -> None:
        """For the decoding tool, which looks every second. `fresh`: someone has just said what the appliance shows, so it is
        asked again, unless an answer is on its way."""
        now = time.monotonic()
        rested = fresh and appliance.record_at >= appliance.asked_at
        if rested or (now - appliance.asked_at >= 2 and now - appliance.record_at >= 1):
            self._request_status(appliance)

    @callback
    def _poll(self, _now) -> None:
        for appliance in self.appliances.values():
            # Washers push every change; they are asked only once, when they register.
            if appliance.type == protocol.DRYER or (appliance.registration and appliance.record_at < appliance.registered_at):
                self._request_status(appliance)
            self._check_heard(appliance)

    @callback
    def _check_heard(self, appliance: Appliance) -> None:
        """Say so when it sends messages, and none of them is known as a status."""
        if (
            appliance.heard.records or not appliance.registration or self._silent_when_off(appliance)
            or time.monotonic() - appliance.registered_at < STATUS_TIMEOUT
        ):
            return
        if (forms := appliance.heard.likely(appliance.type)) and len(forms[0].body) >= appliances.SMALLEST:
            appliance.warn_once(
                "status", "no_status", "The appliance sends messages, but none that is known to be its status, so its entities stay "
                f"unknown. It may be off. If it is on, the setup app can find the status: {HELP}",
                forms=len(forms), likely=forms[0].starts, length=forms[0].length,
            )

    @callback
    def _ask_deploy(self, appliance: Appliance, registered_at: float) -> None:
        if appliance.registered_at != registered_at:
            return  # registered again since
        self.transport.publish(appliance.did, protocol.new_provisioning(appliance.did))
        self._later(DEPLOY_TIMEOUT, self._check_deployed, appliance, registered_at)

    @callback
    def _check_deployed(self, appliance: Appliance, registered_at: float) -> None:
        if appliance.registered_at != registered_at:
            return
        if appliance.deploy_tries >= DEPLOY_TRIES:
            appliance.warn_once("deploy", "not_deployed", "The appliance doesn't finish its registration", tries=appliance.deploy_tries)
            return
        appliance.deploy_tries += 1
        self.hass.async_create_task(self._kick(appliance))

    @callback
    def _check_washer_off(self, appliance: Appliance, registered_at: float) -> None:
        if appliance.registered_at != registered_at or appliance.status_at > registered_at:
            return  # registered again since, or reported
        if appliance.status is not None and not appliance.status.running:
            return
        log.info("off", "The appliance sent no status after registering: it is off", appliance.did)
        appliance.status = appliances.Status("off", 0, 0, 0)
        async_dispatcher_send(self.hass, signal(appliance.did))

    @callback
    def _check_registered(self, appliance: Appliance, tries: int) -> None:
        if appliance.registration is None:
            log.info("not_registered", "The appliance didn't register after reconnecting; trying again", appliance.did, tries=tries)
            self.hass.async_create_task(self._kick(appliance, tries))

    async def _kick(self, appliance: Appliance, tries: int = 1) -> None:
        """Make the appliance reconnect."""
        appliance.registration = None
        if tries > 1:
            self._later(REGISTER_TIMEOUT, self._check_registered, appliance, tries - 1)
        await self.transport.async_disconnect(appliance.did)


def _mid() -> int:
    return int(time.time() * 1000) % 1_000_000_000
