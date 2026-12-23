"""How the hub reaches the appliances: over the built-in server, or through your own MQTT broker."""

from __future__ import annotations

from collections.abc import Callable
import logging
import threading

from aiohttp import web

from homeassistant.core import HomeAssistant, callback

from .appliances import protocol
from .server import https
from .server.certs import Authority, tls_context
from .server.https import Enrollment
from .server.mqtt import MqttServer

_LOGGER = logging.getLogger(__name__)

type OnMessage = Callable[[str, bytes], None]  # the appliance's uuid, the payload


class BuiltIn:
    """The servers in server/, run by Home Assistant."""

    # Appliances connect by themselves once the server is there, so each one registers without help.
    reconnect_at_start = False

    def __init__(self, hass: HomeAssistant, authority: Authority, enrollment: Enrollment, https_port: int, mqtt_port: int) -> None:
        self.hass, self.authority, self.enrollment = hass, authority, enrollment
        self.https_port, self.mqtt_port = https_port, mqtt_port
        self.server: MqttServer | None = None
        self.https: web.AppRunner | None = None

    async def async_start(self, on_message: OnMessage) -> None:
        """Raises OSError if the MQTT port can't be opened."""
        context = await self.hass.async_add_executor_job(tls_context, self.authority)
        self.server = MqttServer(on_message)
        await self.server.start(self.mqtt_port, context)
        if not self.https_port:
            return
        try:
            self.https = await https.serve(self.https_port, context, self.enrollment)
        except OSError as err:
            # Appliances that are already set up don't need it.
            _LOGGER.error(
                "Can't serve https://common.lgthinq.com on port %s (%s). Appliances already set up keep working, but no new "
                "one can be set up. If something else on this machine uses the port, let that pass the requests on: "
                "docs/server-setup.md, \"Port 443 is taken\"", self.https_port, err,
            )

    async def async_stop(self) -> None:
        if self.server is not None:
            await self.server.stop()
        if self.https is not None:
            await self.https.cleanup()
            self.https = None

    @callback
    def publish(self, did: str, payload: str) -> None:
        if self.server is None or not self.server.publish(did, payload):
            _LOGGER.debug("Not sent, %s isn't connected: %s", did, payload[:120])

    async def async_disconnect(self, did: str) -> None:
        if self.server is not None:
            self.server.disconnect(did)

    def connected(self, did: str) -> bool | None:
        return self.server is not None and did in self.server.clients


class Broker:
    """Your own broker, through Home Assistant's MQTT integration. An ACL has to keep each appliance to its own topics."""

    # An appliance that reconnected while Home Assistant was down got no answer to its registration.
    reconnect_at_start = True

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self.unsubscribe: list[Callable[[], None]] = []

    async def async_start(self, on_message: OnMessage) -> None:
        from homeassistant.components import mqtt

        if "mqtt" not in self.hass.config.components or not await mqtt.async_wait_for_mqtt_client(self.hass):
            raise OSError("mqtt_server is set, but Home Assistant's MQTT integration isn't connected to a broker")

        @callback
        def received(message) -> None:
            # The appliance is the one the topic names, never the payload's "did": the broker's ACL lets each appliance
            # publish only to its own topics (pattern %c), so another appliance can't speak for it.
            if (did := protocol.did_from_topic(message.topic)) is not None:
                on_message(did, message.payload)

        for topic in [*protocol.PROVISIONING_TOPICS, protocol.MESSAGE_TOPIC]:
            self.unsubscribe.append(await mqtt.async_subscribe(self.hass, topic, received, qos=1, encoding=None))

    async def async_stop(self) -> None:
        while self.unsubscribe:
            self.unsubscribe.pop()()

    @callback
    def publish(self, did: str, payload: str) -> None:
        from homeassistant.components import mqtt

        self.hass.async_create_task(mqtt.async_publish(self.hass, protocol.command_topic(did), payload, qos=1))

    async def async_disconnect(self, did: str) -> None:
        """A broker ends a session when another client connects with its client id."""
        entries = self.hass.config_entries.async_entries("mqtt")
        if not entries:
            return
        data = entries[0].data
        try:
            await self.hass.async_add_executor_job(_take_over, dict(data), did)
        except Exception as err:  # noqa: BLE001 - this only delays the appliance's next report
            _LOGGER.warning("Couldn't reconnect %s: %s", did, err)

    def connected(self, did: str) -> bool | None:
        return None  # a broker doesn't tell


def _take_over(data: dict, did: str) -> None:
    import ssl

    import certifi
    from homeassistant.components.mqtt.util import get_file_path
    import paho.mqtt.client as paho  # Home Assistant's MQTT integration ships paho-mqtt

    connected = threading.Event()
    client = paho.Client(
        paho.CallbackAPIVersion.VERSION2, client_id=did, protocol=paho.MQTTv311, transport=data.get("transport", "tcp")
    )
    if data.get("username"):
        client.username_pw_set(data["username"], data.get("password"))
    if data.get("transport") == "websockets":
        client.ws_set_options(data.get("ws_path", "/"), data.get("ws_headers"))
    # The same TLS settings Home Assistant's own connection to the broker uses.
    certificate = data.get("certificate_file") or get_file_path("certificate", data.get("certificate"))
    if certificate == "auto":
        certificate = certifi.where()
    if certificate is not None:
        client.tls_set(
            certificate,
            certfile=data.get("client_cert_file") or get_file_path("client_cert", data.get("client_cert")),
            keyfile=data.get("client_key_file") or get_file_path("client_key", data.get("client_key")),
            tls_version=ssl.PROTOCOL_TLS_CLIENT,
        )
        if data.get("tls_insecure") is not None:
            client.tls_insecure_set(data["tls_insecure"])
    client.on_connect = lambda _client, _data, _flags, reason, _properties: None if reason.is_failure else connected.set()
    client.connect(data["broker"], data.get("port", 1883), keepalive=10)
    client.loop_start()
    try:
        if not connected.wait(5):
            raise TimeoutError("the broker didn't accept a second connection with the appliance's client id")
    finally:
        client.disconnect()
        client.loop_stop()
