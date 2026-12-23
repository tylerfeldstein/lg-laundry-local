"""The built-in server (server/) with a simulated appliance (tests/simulator), over real sockets."""

from __future__ import annotations

import asyncio
import json
import socket
import ssl

import pytest

from appliance import Appliance
from lg_laundry import appliances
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
        context = certs.tls_context(self.authority)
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
            assert appliances.decode("dryer", home.messages[-1][1]["data"]).state == "idle"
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
