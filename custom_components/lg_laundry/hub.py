"""The appliances: answers their registration, asks them to report, and keeps their latest status."""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta
import logging
import time

from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from . import appliances
from .appliances import protocol, washer
from .const import signal
from .transport import BuiltIn, Broker

_LOGGER = logging.getLogger(__name__)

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
ISSUES = "https://github.com/tylerfeldstein/lg-laundry-local/issues"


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
    deploy_tries: int = 0  # reconnects forced since the last deploy
    thinq_model: str | None = None  # what it says it is
    info: dict = field(default_factory=dict)  # appInfo of the latest registration, for diagnostics
    frames: deque[tuple[datetime, str]] = field(default_factory=lambda: deque(maxlen=200))  # the latest different ones
    warned: set[str] = field(default_factory=set)

    @property
    def silent_when_off(self) -> bool:
        return self.type == protocol.WASHER and self.thinq_model in washer.SILENT_WHEN_OFF

    def warn_once(self, key: str, message: str, *args) -> None:
        if key not in self.warned:
            self.warned.add(key)
            _LOGGER.warning(message, *args)


@dataclass(eq=False)
class Hub:
    hass: HomeAssistant
    appliances: dict[str, Appliance]
    transport: BuiltIn | Broker
    strangers: dict[str, Appliance] = field(default_factory=dict)  # washers and dryers that aren't configured
    ignored: set[str] = field(default_factory=set)  # other appliances
    timers: set = field(default_factory=set)
    stop_poll: object = None

    async def async_start(self) -> None:
        """Raises OSError if the transport can't start."""
        await self.transport.async_start(self.async_message)
        self.stop_poll = async_track_time_interval(self.hass, self._poll, POLL)
        if self.transport.reconnect_at_start:
            # An appliance registers only when it connects, and reports only after that registration is answered.
            for appliance in self.appliances.values():
                self.hass.async_create_task(self._kick(appliance, KICK_TRIES))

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
            _LOGGER.debug("Ignored a message from %s: %s", did, payload[:200])
            return
        cmd = msg.get("cmd")
        appliance = self.appliances.get(did)
        if appliance is None:
            # A new one gets its registration answered too: until then its Wi-Fi light keeps blinking, as if the setup
            # had failed. Its status waits until it is configured.
            appliance = self.strangers.get(did)
            if appliance is None and cmd in ("preDeploy", "deploy"):
                appliance = self._stranger(did, msg)
            if appliance is None or cmd == "device_packet":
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
        appliance.registration, appliance.registered_at = cmd, time.monotonic()
        if cmd == "deploy":
            appliance.deploy_tries = 0
        _LOGGER.info("%s registered (%s, ThinQ model %s)", appliance.name, cmd, appliance.thinq_model)
        actual = protocol.DEVICE_TYPES.get(device_type or "")
        if device_type and appliance.did in self.appliances and actual != appliance.type:
            appliance.warn_once(
                "type", "%s is configured as a %s, but says it is a %s (type %s, model %s). Its status can't be read like this",
                appliance.name, appliance.type, actual or "different kind of appliance", device_type, appliance.thinq_model,
            )
        if appliance.silent_when_off:
            self._later(STATUS_TIMEOUT, self._check_washer_off, appliance, appliance.registered_at)
        self.transport.publish(appliance.did, protocol.complete_provisioning(appliance.did, cmd, _mid()))

    def _stranger(self, did: str, msg: dict) -> Appliance | None:
        if did in self.ignored or len(self.strangers) + len(self.ignored) >= MAX_STRANGERS:
            return None
        model, device_type, _info = protocol.identity(msg)
        kind = protocol.DEVICE_TYPES.get(device_type or "")
        if device_type and kind is None:
            self.ignored.add(did)
            _LOGGER.warning("An appliance that isn't a washer or dryer connected: %s (type %s, model %s)", did, device_type, model)
            return None
        appliance = self.strangers[did] = Appliance(did, f"The new {kind or 'appliance'}", kind or "", None)
        kind = kind or "washer or dryer"
        _LOGGER.warning(
            "A new %s (model %s) connected. To use it, add this under lg_laundry: appliances: in configuration.yaml and "
            "restart Home Assistant:\n    - id: %s\n      name: %s\n      type: %s", kind, model, did, kind.capitalize(), kind,
        )
        return appliance

    def _frame(self, appliance: Appliance, data: str) -> None:
        if not appliance.frames or appliance.frames[-1][1] != data:
            appliance.frames.append((dt_util.utcnow(), data))
            _LOGGER.debug("%s sent %s", appliance.name, data)
        status = appliances.decode(appliance.type, data)
        if status is None:
            if appliances.unsupported(appliance.type, data):
                appliance.warn_once(
                    "layout", "%s (model %s) sends its status in a layout this version can't read, so its entities stay "
                    "unknown. Please open an issue at %s with the diagnostics file of the integration (Settings > Devices & "
                    "services > LG Laundry > Download diagnostics). One frame: %s",
                    appliance.name, appliance.thinq_model, ISSUES, data,
                )
            return
        appliance.status_at = time.monotonic()
        if status.state is None:
            appliance.warn_once(
                f"state {status.code}", "%s (model %s) reported an unknown state 0x%02X. Please report it at %s",
                appliance.name, appliance.thinq_model, status.code, ISSUES,
            )
        if status != appliance.status:
            appliance.status = status
            async_dispatcher_send(self.hass, signal(appliance.did))

    def _request_status(self, appliance: Appliance) -> None:
        if appliance.silent_when_off:
            return  # it reports by itself
        self.transport.publish(appliance.did, protocol.packet(appliance.did, protocol.STATUS_REQUEST, _mid()))

    @callback
    def _poll(self, _now) -> None:
        for appliance in self.appliances.values():
            # Washers push every change; they are asked only once, when they register.
            if appliance.type == protocol.DRYER or (appliance.registration and appliance.status_at < appliance.registered_at):
                self._request_status(appliance)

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
            appliance.warn_once(
                "deploy", "%s (model %s) doesn't finish its registration. If its status stays unknown, please open an issue at %s",
                appliance.name, appliance.thinq_model, ISSUES,
            )
            return
        appliance.deploy_tries += 1
        self.hass.async_create_task(self._kick(appliance))

    @callback
    def _check_washer_off(self, appliance: Appliance, registered_at: float) -> None:
        if appliance.registered_at != registered_at or appliance.status_at > registered_at:
            return  # registered again since, or reported
        if appliance.status is not None and not appliance.status.running:
            return
        _LOGGER.info("%s sent no status after registering: it is off", appliance.name)
        appliance.status = appliances.Status("off", 0, 0, 0)
        async_dispatcher_send(self.hass, signal(appliance.did))

    @callback
    def _check_registered(self, appliance: Appliance, tries: int) -> None:
        if appliance.registration is None:
            _LOGGER.info("%s didn't register after reconnecting; trying again", appliance.name)
            self.hass.async_create_task(self._kick(appliance, tries))

    async def _kick(self, appliance: Appliance, tries: int = 1) -> None:
        """Make the appliance reconnect."""
        appliance.registration = None
        if tries > 1:
            self._later(REGISTER_TIMEOUT, self._check_registered, appliance, tries - 1)
        await self.transport.async_disconnect(appliance.did)


def _mid() -> int:
    return int(time.time() * 1000) % 1_000_000_000
