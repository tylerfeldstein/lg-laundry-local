"""The MQTT server the appliances connect to, built in.

It is only what these appliances need, not a broker. They connect without a user name, which many brokers don't allow (the
Mosquitto app for Home Assistant among them), speak MQTT 3.1 with a 36-character client id, and each one has a single
topic to listen to. An appliance is known by its client id, its uuid: it can only speak for itself.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass
import ssl

from ..appliances.protocol import command_topic, did_from_topic
from ..log import Log

log = Log("mqtt")

CONNECT_TIMEOUT = 20.0
MAX_PACKET = 256 * 1024  # a deploy message is about 4 KB
MAX_CONNECTIONS = 32

CONNECT, CONNACK, PUBLISH, PUBACK, PUBREC, PUBREL, PUBCOMP = 1, 2, 3, 4, 5, 6, 7
SUBSCRIBE, SUBACK, UNSUBSCRIBE, UNSUBACK, PINGREQ, PINGRESP, DISCONNECT = 8, 9, 10, 11, 12, 13, 14


class ProtocolError(Exception):
    """The client sent something that isn't MQTT 3.1 or 3.1.1."""


@dataclass(eq=False)
class _Client:
    did: str
    writer: asyncio.StreamWriter


class MqttServer:
    """Runs until stop(). `on_message(did, payload)` gets everything an appliance publishes."""

    def __init__(self, on_message: Callable[[str, bytes], None]) -> None:
        self.on_message = on_message
        self.clients: dict[str, _Client] = {}
        self._open: set[asyncio.StreamWriter] = set()
        self._mqtt: asyncio.Server | None = None

    async def start(self, port: int, context: ssl.SSLContext) -> None:
        self._mqtt = await asyncio.start_server(
            self._serve, None, port, ssl=context, limit=MAX_PACKET, ssl_handshake_timeout=CONNECT_TIMEOUT
        )

    async def stop(self) -> None:
        if self._mqtt is not None:
            self._mqtt.close()
            self._mqtt = None
        for writer in list(self._open):
            writer.close()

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
            log.warning("refused", "Refused a connection: too many are open", peer=peer, open=len(self._open))
            writer.close()
            return
        self._open.add(writer)
        client: _Client | None = None
        ended = "it said goodbye"
        try:
            _kind, _flags, body = await asyncio.wait_for(_read(reader, only=CONNECT), CONNECT_TIMEOUT)
            client_id, keepalive = _parse_connect(body)
            did = did_from_topic(client_id)
            if did is None or did != client_id.lower():
                log.warning("refused", "Refused a client whose id isn't an appliance's", peer=peer, length=len(client_id))
                writer.write(_packet(CONNACK, b"\x00\x02"))
                await writer.drain()
                return
            self.disconnect(did)  # a new connection replaces the old one
            client = self.clients[did] = _Client(did, writer)
            writer.write(_packet(CONNACK, b"\x00\x00"))
            log.info("connected", "The appliance connected", did, peer=peer)
            await self._session(client, reader, keepalive * 1.5 if keepalive else None)
        except TimeoutError:
            ended = "it was silent for too long"
        except (asyncio.IncompleteReadError, ConnectionError):
            ended = "the connection was lost"
        except ssl.SSLError as err:
            ended = f"TLS: {err.reason or type(err).__name__}"
        except ProtocolError as err:
            ended = str(err)
            log.warning("closed", "Closed a connection", client.did if client else None, peer=peer, reason=err)
        finally:
            self._open.discard(writer)
            if client is not None:
                if self.clients.get(client.did) is client:
                    del self.clients[client.did]
                else:
                    ended = "a new connection replaced it, or it was asked to reconnect"
                log.info("disconnected", "The appliance disconnected", client.did, reason=ended)
            elif ended != "it said goodbye":
                log.info("no_login", "Something connected, but didn't say which appliance it is", peer=peer, reason=ended)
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
                    log.warning("wrong_topic", "Ignored a message on a topic that isn't the appliance's", client.did, topic=topic[:120])
                    continue
                try:
                    self.on_message(client.did, rest)
                except Exception:  # one bad message must not end the connection
                    log.exception("failed", "Failed on a message from the appliance", client.did)
            elif kind == PUBREL:
                writer.write(_packet(PUBCOMP, body[:2]))
            elif kind == SUBSCRIBE:
                packet_id, rest = _take(body, 2)
                granted = b""
                while rest:
                    topic, rest = _string(rest)
                    _qos, rest = _take(rest, 1)
                    if topic.lower() != command_topic(client.did):
                        log.debug("other_topic", "The appliance listens where nothing is sent", client.did, topic=topic[:120])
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
