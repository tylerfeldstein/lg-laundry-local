"""The servers an appliance talks to, built in: HTTPS for its setup and MQTT for everything after. No Home Assistant
imports, so the tests can run this file by itself.

The MQTT part is only what these appliances need, not a broker. They connect without a user name, which many brokers don't
allow (the Mosquitto app for Home Assistant among them), speak MQTT 3.1 with a 36-character client id, and each one has
a single topic to listen to. An appliance is known by its client id, its uuid: it can only speak for itself.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
import json
import logging
import re
import ssl
import tempfile

from aiohttp import web
from cryptography import x509

from .certs import Authority
from .protocol import command_topic, did_from_topic

_LOGGER = logging.getLogger(__name__)

CONNECT_TIMEOUT = 20.0
MAX_PACKET = 256 * 1024  # a deploy message is about 4 KB
MAX_CONNECTIONS = 32

CONNECT, CONNACK, PUBLISH, PUBACK, PUBREC, PUBREL, PUBCOMP = 1, 2, 3, 4, 5, 6, 7
SUBSCRIBE, SUBACK, UNSUBSCRIBE, UNSUBACK, PINGREQ, PINGRESP, DISCONNECT = 8, 9, 10, 11, 12, 13, 14


class ProtocolError(Exception):
    """The client sent something that isn't MQTT 3.1 or 3.1.1."""


class Enrollment:
    """The answers to an appliance's HTTPS requests, whichever server they arrive through."""

    def __init__(self, api_server: str, mqtt_server: str, authority: Authority) -> None:
        self.servers = {"apiServer": api_server, "mqttServer": mqtt_server}
        self.authority = authority

    async def route(self, request: web.Request) -> web.Response:
        _LOGGER.info("Setup: %r (%r) asked for its servers", request.headers.get("x-device-id"), request.headers.get("x-model-name"))
        return _ok(self.servers)

    async def roots(self, request: web.Request) -> web.Response:
        # Without ?name= the appliance asks which roots exist; it then fetches the one it needs. Both are our CA:
        # "common-server" is for this server, "aws-iot" for the MQTT server.
        name = request.query.get("name")
        _LOGGER.info("Setup: %r asked for %s", request.headers.get("x-device-id"), f"the CA {name!r}" if name else "the list of CAs")
        return _ok({"certificatePem": self.authority.pem} if name else ["common-server", "aws-iot"])

    async def certificate(self, request: web.Request) -> web.Response:
        did = request.match_info["did"]
        try:
            csr = x509.load_pem_x509_csr(extract_csr(await request.text()).encode())
            pem = self.authority.sign_request(csr)
        except ValueError as err:
            _LOGGER.error("Setup: certificate request from %r not signed: %s", did, err)
            return web.json_response({"resultCode": "9999", "result": None})
        _LOGGER.info("Setup: signed a client certificate for %r", did)
        return _ok({"certificatePem": pem})


def _ok(result) -> web.Response:
    return web.json_response({"resultCode": "0000", "result": result})


def extract_csr(body: str) -> str:
    """The PEM certificate request in the appliance's JSON body ({"otp": ..., "csr": "-----BEGIN ..."})."""
    try:
        data = json.loads(body)
        if isinstance(data, dict) and isinstance(data.get("csr"), str):
            body = data["csr"]
    except ValueError:
        pass
    body = body.replace("\\n", "\n").replace("\r", "")
    found = re.search(r"-----BEGIN [A-Z ]*REQUEST-----[\s\S]*?-----END [A-Z ]*REQUEST-----", body)
    if not found:
        raise ValueError("no certificate request in the body")
    return found.group(0) + "\n"


def tls_context(authority: Authority) -> ssl.SSLContext:
    """TLS as these Wi-Fi modules speak it: 1.2, with older cipher suites some of them still prefer."""
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    context.set_ciphers("DEFAULT:ECDHE-RSA-AES256-SHA:ECDHE-RSA-AES128-SHA:AES256-SHA:AES128-SHA:@SECLEVEL=1")
    with tempfile.NamedTemporaryFile() as pem:  # load_cert_chain takes files only; this one is readable by us alone
        pem.write(authority.server_cert + authority.server_key)
        pem.flush()
        context.load_cert_chain(pem.name)
    return context


@dataclass(eq=False)
class _Client:
    did: str
    writer: asyncio.StreamWriter


class ApplianceServer:
    """Runs until stop(). `on_message(did, payload)` gets everything an appliance publishes."""

    def __init__(self, on_message: Callable[[str, bytes], None]) -> None:
        self.on_message = on_message
        self.clients: dict[str, _Client] = {}
        self._open: set[asyncio.StreamWriter] = set()
        self._mqtt: asyncio.Server | None = None
        self._http: web.AppRunner | None = None

    async def start_mqtt(self, port: int, context: ssl.SSLContext) -> None:
        self._mqtt = await asyncio.start_server(
            self._serve, None, port, ssl=context, limit=MAX_PACKET, ssl_handshake_timeout=CONNECT_TIMEOUT
        )

    async def start_https(self, port: int, context: ssl.SSLContext, enrollment: Enrollment) -> None:
        app = web.Application()
        app.add_routes(
            [
                web.get("/route", enrollment.route),
                web.get("/route/certificate", enrollment.roots),
                web.post("/device/{did}/certificate", enrollment.certificate),
            ]
        )
        runner = web.AppRunner(app, access_log=None)
        await runner.setup()
        try:
            await web.TCPSite(runner, None, port, ssl_context=context).start()
        except OSError:
            await runner.cleanup()
            raise
        self._http = runner

    async def stop(self) -> None:
        if self._mqtt is not None:
            self._mqtt.close()
            self._mqtt = None
        for writer in list(self._open):
            writer.close()
        if self._http is not None:
            await self._http.cleanup()
            self._http = None

    def publish(self, did: str, payload: str) -> bool:
        """Send a command to an appliance; False if it isn't connected."""
        client = self.clients.get(did)
        if client is None or client.writer.is_closing():
            return False
        topic = command_topic(did).encode()
        client.writer.write(_packet(PUBLISH, len(topic).to_bytes(2) + topic + payload.encode()))
        return True

    def disconnect(self, did: str) -> None:
        """End an appliance's connection; it comes back by itself."""
        if (client := self.clients.pop(did, None)) is not None:
            client.writer.close()

    async def _serve(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        peer = (writer.get_extra_info("peername") or ("?",))[0]
        if len(self._open) >= MAX_CONNECTIONS:
            _LOGGER.warning("Refused a connection from %s: too many are open", peer)
            writer.close()
            return
        self._open.add(writer)
        client: _Client | None = None
        try:
            _kind, _flags, body = await asyncio.wait_for(_read(reader, only=CONNECT), CONNECT_TIMEOUT)
            client_id, keepalive = _parse_connect(body)
            did = did_from_topic(client_id)
            if did is None or did != client_id.lower():
                _LOGGER.warning("Refused %s: its client id %r isn't an appliance's uuid", peer, client_id[:64])
                writer.write(_packet(CONNACK, b"\x00\x02"))
                await writer.drain()
                return
            self.disconnect(did)  # a new connection replaces the old one
            client = self.clients[did] = _Client(did, writer)
            writer.write(_packet(CONNACK, b"\x00\x00"))
            _LOGGER.info("%s connected from %s", did, peer)
            await self._session(client, reader, keepalive * 1.5 if keepalive else None)
        except (asyncio.IncompleteReadError, TimeoutError, ConnectionError, ssl.SSLError):
            pass
        except ProtocolError as err:
            _LOGGER.warning("Closed the connection from %s: %s", peer, err)
        finally:
            self._open.discard(writer)
            if client is not None:
                if self.clients.get(client.did) is client:
                    del self.clients[client.did]
                _LOGGER.info("%s disconnected", client.did)
            writer.close()

    async def _session(self, client: _Client, reader: asyncio.StreamReader, timeout: float | None) -> None:
        writer = client.writer
        while True:
            kind, flags, body = await asyncio.wait_for(_read(reader), timeout)
            if kind == PUBLISH:
                topic, rest = _string(body)
                qos = flags >> 1 & 3
                if qos:
                    packet_id, rest = _take(rest, 2)
                    writer.write(_packet(PUBACK if qos == 1 else PUBREC, packet_id))
                if did_from_topic(topic) != client.did:
                    _LOGGER.warning("Ignored a message from %s on another topic, %r", client.did, topic[:120])
                    continue
                try:
                    self.on_message(client.did, rest)
                except Exception:  # one bad message must not end the connection
                    _LOGGER.exception("Failed on a message from %s", client.did)
            elif kind == PUBREL:
                writer.write(_packet(PUBCOMP, body[:2]))
            elif kind == SUBSCRIBE:
                packet_id, rest = _take(body, 2)
                granted = b""
                while rest:
                    topic, rest = _string(rest)
                    _qos, rest = _take(rest, 1)
                    if topic.lower() != command_topic(client.did):
                        _LOGGER.debug("%s listens to %r, where nothing is sent", client.did, topic[:120])
                    granted += b"\x00"  # everything is sent with QoS 0
                writer.write(_packet(SUBACK, packet_id + granted))
            elif kind == UNSUBSCRIBE:
                writer.write(_packet(UNSUBACK, body[:2]))
            elif kind == PINGREQ:
                writer.write(_packet(PINGRESP))
            elif kind == DISCONNECT:
                return
            elif kind not in (PUBACK, PUBREC, PUBCOMP):
                raise ProtocolError(f"unexpected packet type {kind}")
            await writer.drain()


async def _read(reader: asyncio.StreamReader, only: int | None = None) -> tuple[int, int, bytes]:
    first = (await reader.readexactly(1))[0]
    if only is not None and first >> 4 != only:
        raise ProtocolError("it doesn't speak MQTT")
    size = shift = 0
    while True:
        byte = (await reader.readexactly(1))[0]
        size |= (byte & 0x7F) << shift
        if not byte & 0x80:
            break
        shift += 7
        if shift > 21:
            raise ProtocolError("bad packet length")
    if size > MAX_PACKET:
        raise ProtocolError(f"a packet of {size} bytes")
    return first >> 4, first & 0x0F, await reader.readexactly(size)


def _packet(kind: int, body: bytes = b"") -> bytes:
    size, length = len(body), bytearray()
    while True:
        size, byte = size >> 7, size & 0x7F
        length.append(byte | 0x80 if size else byte)
        if not size:
            break
    # SUBSCRIBE-like packets have fixed flag bits, but the server never sends those.
    return bytes([kind << 4]) + bytes(length) + body


def _take(data: bytes, size: int) -> tuple[bytes, bytes]:
    if len(data) < size:
        raise ProtocolError("a packet ends too early")
    return data[:size], data[size:]


def _string(data: bytes) -> tuple[str, bytes]:
    size, data = _take(data, 2)
    text, data = _take(data, int.from_bytes(size))
    return text.decode("utf-8", "replace"), data


def _parse_connect(body: bytes) -> tuple[str, int]:
    """The client id and keepalive. A user name, password or last will may follow; none of them is used."""
    name, rest = _string(body)
    head, rest = _take(rest, 4)
    if (name, head[0] & 0x7F) not in (("MQIsdp", 3), ("MQTT", 4)):
        raise ProtocolError(f"unsupported protocol {name!r} {head[0]}")
    return _string(rest)[0].rstrip("\0"), int.from_bytes(head[2:4])
