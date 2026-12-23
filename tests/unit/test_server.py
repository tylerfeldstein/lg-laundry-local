"""The built-in server (server/) with a simulated appliance (tests/simulator), over real sockets."""

from __future__ import annotations

import asyncio
import json
import socket
import ssl

import pytest

from appliance import Appliance
from lg_laundry import appliances, log
from lg_laundry.appliances import protocol
from lg_laundry.server import certs, https, mqtt

DRYER_FRAME = protocol.aabb(bytes.fromhex("30EB001901021e00000700030102000000000804000000000000006b00"))


class Running:
    """The server on free ports, answering registrations the way hub.py does."""

    def __init__(self, tmp_path):
        self.authority = certs.open_authority(tmp_path, list(certs.SETUP_HOSTS))
        self.messages: list[tuple[str, dict]] = []
        self.server = mqtt.MqttServer(self.on_message)

    def on_message(self, did: str, payload: bytes) -> None:
        message = protocol.parse(payload)
        self.messages.append((did, message))
        if message["cmd"] in ("preDeploy", "deploy"):
            self.server.publish(did, protocol.complete_provisioning(did, message["cmd"], 1))
            if message["cmd"] == "preDeploy":
                self.server.publish(did, protocol.new_provisioning(did))
            else:
                self.server.publish(did, protocol.packet(did, protocol.STATUS_REQUEST, 2))

    async def __aenter__(self):
        context = certs.tls_context(self.authority, log.Log("mqtt"))
        await self.server.start(0, context)
        # Port 0 can give IPv4 and IPv6 a port each.
        self.mqtt = next(s.getsockname()[1] for s in self.server._mqtt.sockets if s.family == socket.AF_INET)
        enrollment = https.Enrollment("https://common.lgthinq.com", f"ssl://common.lgthinq.com:{self.mqtt}", self.authority)
        self.runner = await https.serve(0, context, enrollment)
        self.https = next(a[1] for a in self.runner.addresses if len(a) == 2)
        return self

    async def __aexit__(self, *_):
        await self.server.stop()
        await self.runner.cleanup()

    def commands(self, did: str) -> list[str]:
        return [m["cmd"] for d, m in self.messages if d == did]


async def until(condition, seconds: float = 5) -> None:
    async with asyncio.timeout(seconds):
        while not condition():
            await asyncio.sleep(0.02)


def test_whole_setup(tmp_path):
    async def run():
        async with Running(tmp_path) as home:
            dryer = Appliance("dryer", frames=[DRYER_FRAME])
            task = asyncio.create_task(dryer.run(("127.0.0.1", home.https), "127.0.0.1"))
            await until(lambda: "device_packet" in home.commands(dryer.did))
            assert home.commands(dryer.did)[:3] == ["preDeploy", "completeProvisioning_ack", "deploy"]
            assert appliances.record(home.messages[-1][1]["data"])[0] == "dryer"
            # A forced reconnect: it comes back and registers again.
            before = len(home.messages)
            home.server.disconnect(dryer.did)
            await until(lambda: "deploy" in [m["cmd"] for _, m in home.messages[before:]])
            task.cancel()
        assert home.server.clients == {} or task.cancelled

    asyncio.run(run())


def test_appliance_can_only_speak_for_itself(tmp_path):
    async def run():
        async with Running(tmp_path) as home:
            other = "00000000-0000-0000-0000-000000000001"
            liar = Appliance("dryer")
            liar.ca = home.authority.pem
            task = asyncio.create_task(liar.run_mqtt(f"ssl://common.lgthinq.com:{home.mqtt}", "127.0.0.1"))
            await until(lambda: home.messages)
            count = len(home.messages)
            liar._send(f"clip/provisioning/devices/{other}", {"cmd": "undeploy"})
            liar._message("mark")
            await until(lambda: "mark" in home.commands(liar.did))
            assert "undeploy" not in [m["cmd"] for _, m in home.messages[count:]]
            assert {d for d, _ in home.messages} == {liar.did}
            task.cancel()

    asyncio.run(run())


@pytest.mark.parametrize(
    "sent",
    [
        b"GET / HTTP/1.1\r\n\r\n",
        b"\x10\xff\xff\xff\xff\x7f",  # a length that never ends
        b"\x10\xff\xff\xff\x7f",  # 256 MB
        b"\x10\x02\x00\x50",  # a string longer than the packet
        b"\x10\x12\x00\x04MQTT\x05\x02\x00\x3c\x00\x00\x05hello",  # MQTT 5
        b"\x10\x11\x00\x04MQTT\x04\x02\x00\x3c\x00\x05hello",  # a client id that isn't a uuid
    ],
)
def test_garbage_ends_only_that_connection(tmp_path, sent):
    async def run():
        async with Running(tmp_path) as home:
            context = ssl.create_default_context(cadata=home.authority.pem)
            reader, writer = await asyncio.open_connection("127.0.0.1", home.mqtt, ssl=context, server_hostname="common.lgthinq.com")
            writer.write(sent)
            answer = await asyncio.wait_for(reader.read(), 5)
            assert answer in (b"", b"\x20\x02\x00\x02")
            writer.close()
            assert home.server.clients == {}
            dryer = Appliance("dryer")
            task = asyncio.create_task(dryer.run(("127.0.0.1", home.https), "127.0.0.1"))
            await asyncio.wait_for(dryer.deployed.wait(), 5)
            task.cancel()

    asyncio.run(run())


def test_bad_certificate_request(tmp_path):
    async def run():
        async with Running(tmp_path) as home:
            appliance = Appliance("washer")
            for body in ("", "{}", json.dumps({"csr": "-----BEGIN CERTIFICATE REQUEST-----\\nAAAA\\n-----END CERTIFICATE REQUEST-----"})):
                with pytest.raises(RuntimeError, match="refused"):
                    await appliance._http(("127.0.0.1", home.https), "POST", "/device/x/certificate", body, verify=False)

    asyncio.run(run())


def test_the_log_says_why_something_did_not_connect(tmp_path):
    def lines(event: str) -> list[str]:
        return [x for x in log.RECENT if f"| {event} |" in x]

    async def run():
        async with Running(tmp_path) as home:
            log.RECENT.clear()
            stranger = ssl.create_default_context()  # as an appliance that was set up with another CA
            for _ in range(3):
                with pytest.raises(ssl.SSLError):
                    await asyncio.open_connection("127.0.0.1", home.mqtt, ssl=stranger, server_hostname="common.lgthinq.com")
            await until(lambda: lines("tls_failed"))
            assert len(lines("tls_failed")) == 1 and "WARNING" in lines("tls_failed")[0]
            assert "set up with another CA" in lines("tls_failed")[0] and "reason=LEFT" in lines("tls_failed")[0]

            def refuse() -> None:  # and one that says why it leaves
                with socket.create_connection(("127.0.0.1", home.mqtt)) as raw, pytest.raises(ssl.SSLError):
                    stranger.wrap_socket(raw, server_hostname="common.lgthinq.com")

            await asyncio.to_thread(refuse)
            await until(lambda: len(lines("tls_failed")) == 2)
            assert "set up with another CA" in lines("tls_failed")[1] and "UNKNOWN_CA" in lines("tls_failed")[1]

            _reader, writer = await asyncio.open_connection("127.0.0.1", home.mqtt)  # only looks
            writer.close()

            _reader, writer = await asyncio.open_connection("127.0.0.1", home.https)
            writer.write(b"GET / HTTP/1.1\r\n\r\n")
            await until(lambda: len(lines("tls_failed")) == 3)
            assert "without TLS" in lines("tls_failed")[2]
            writer.close()

            ours = ssl.create_default_context(cadata=home.authority.pem)
            reader, writer = await asyncio.open_connection("127.0.0.1", home.https, ssl=ours, server_hostname="common.lgthinq.com")
            writer.write(b"GET /something/new HTTP/1.1\r\nHost: common.lgthinq.com\r\n\r\n")
            assert b"404" in await reader.readline()
            assert "path=/something/new" in lines("other_request")[0]
            writer.close()

            _reader, writer = await asyncio.open_connection("127.0.0.1", home.mqtt, ssl=ours, server_hostname="common.lgthinq.com")
            writer.close()
            await until(lambda: lines("no_login"))
            assert "x.x.x.1" in lines("no_login")[0]

    asyncio.run(run())
