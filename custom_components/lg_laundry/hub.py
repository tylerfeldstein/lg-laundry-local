"""The appliances' MQTT side, through Home Assistant's MQTT integration (user homeassistant on Mosquitto)."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import timedelta
import logging
import threading
import time

from homeassistant.components import mqtt
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_send
from homeassistant.helpers.event import async_track_time_interval
from homeassistant.util import dt as dt_util

from . import protocol
from .const import signal

_LOGGER = logging.getLogger(__name__)

DRYER_POLL = timedelta(seconds=30)
KICK_DELAY = 1.0  # seconds after a first registration's ack; see Hub._on_message


@dataclass
class Appliance:
    did: str
    name: str
    type: str
    model: str | None
    status: protocol.Status | None = None
    registration: str | None = None  # preDeploy or deploy, from the latest registration


@dataclass
class Hub:
    hass: HomeAssistant
    appliances: dict[str, Appliance]
    unsubscribe: list = field(default_factory=list)

    async def async_start(self) -> None:
        if not await mqtt.async_wait_for_mqtt_client(self.hass):
            _LOGGER.error("MQTT is not available; LG appliances can't be reached")
            return
        for topic in [*protocol.PROVISIONING_TOPICS, protocol.MESSAGE_TOPIC]:
            self.unsubscribe.append(await mqtt.async_subscribe(self.hass, topic, self._on_message, qos=1, encoding=None))
        self.unsubscribe.append(async_track_time_interval(self.hass, self._poll_dryers, DRYER_POLL))
        # An appliance registers only when it connects, and reports only after that registration is answered. If it
        # reconnected while Home Assistant was down, nobody answered: make every appliance reconnect now.
        for did in self.appliances:
            self.hass.async_create_task(self._kick(did))

    @callback
    def async_stop(self, *_) -> None:
        while self.unsubscribe:
            self.unsubscribe.pop()()

    @callback
    def _on_message(self, message) -> None:
        msg = protocol.parse(message.payload)
        # The appliance is the one the topic names, never the payload's "did": Mosquitto lets each appliance publish
        # only to its own topics (acl, pattern %c), so another appliance can't speak for it.
        appliance = self.appliances.get(protocol.did_from_topic(message.topic) or "")
        if msg is None or appliance is None:
            _LOGGER.debug("Ignored %s: %s", message.topic, message.payload[:200])
            return
        cmd = msg.get("cmd")
        if cmd in ("preDeploy", "deploy"):
            appliance.registration = cmd
            _LOGGER.info("%s registered (%s, ThinQ model %s)", appliance.name, cmd, msg.get("kind"))
            self._publish(appliance.did, protocol.complete_provisioning(appliance.did, cmd, _mid()))
        elif cmd == "completeProvisioning_ack":
            # After a first registration (preDeploy) the appliance stays connected but silent, Wi-Fi light blinking,
            # until it reconnects and registers as deploy. Make it reconnect.
            if appliance.registration == "preDeploy":
                self.hass.loop.call_later(KICK_DELAY, lambda: self.hass.async_create_task(self._kick(appliance.did)))
            elif appliance.type == protocol.DRYER:
                self._request_status(appliance)
        elif cmd == "req_timesync":
            self._publish(appliance.did, protocol.time_sync(appliance.did, dt_util.utcnow(), _mid()))
        elif cmd == "device_packet":
            status = protocol.decode(appliance.type, str(msg.get("data", "")))
            if status is None:
                return
            if status.state is None:
                _LOGGER.warning("%s reported an unknown state 0x%02X", appliance.name, status.code)
            if status != appliance.status:
                appliance.status = status
                async_dispatcher_send(self.hass, signal(appliance.did))

    def _publish(self, did: str, payload: str) -> None:
        self.hass.async_create_task(mqtt.async_publish(self.hass, protocol.command_topic(did), payload, qos=1))

    def _request_status(self, appliance: Appliance) -> None:
        self._publish(appliance.did, protocol.packet(appliance.did, protocol.DRYER_STATUS_REQUEST, _mid()))

    @callback
    def _poll_dryers(self, _now) -> None:
        for appliance in self.appliances.values():
            if appliance.type == protocol.DRYER:
                self._request_status(appliance)

    async def _kick(self, did: str) -> None:
        """Make the appliance reconnect: Mosquitto ends a session when another client connects with its client id."""
        entries = self.hass.config_entries.async_entries("mqtt")
        if not entries:
            return
        data = entries[0].data
        try:
            await self.hass.async_add_executor_job(
                _take_over, data["broker"], data.get("port", 1883), data.get("username"), data.get("password"), did
            )
        except Exception as err:  # noqa: BLE001 - a failed kick only delays the appliance's next report
            _LOGGER.warning("Couldn't reconnect %s: %s", did, err)


def _take_over(host: str, port: int, username: str | None, password: str | None, did: str) -> None:
    import paho.mqtt.client as paho  # Home Assistant's MQTT integration ships paho-mqtt

    connected = threading.Event()
    client = paho.Client(paho.CallbackAPIVersion.VERSION2, client_id=did, protocol=paho.MQTTv311)
    if username:
        client.username_pw_set(username, password)
    client.on_connect = lambda *_: connected.set()
    client.connect(host, port, keepalive=10)
    client.loop_start()
    try:
        if not connected.wait(5):
            raise TimeoutError("no CONNACK")
    finally:
        client.disconnect()
        client.loop_stop()


def _mid() -> int:
    return int(time.time() * 1000) % 1_000_000_000
