"""A simulated ThinQ2 appliance: does what the real ones were logged doing after Wi-Fi setup (docs/developers/protocol.md).

    python3 tests/simulator/appliance.py --https 192.168.1.10:443 --type dryer --seconds 20

talks to a running lg_laundry like a new appliance would, and prints each step. It needs `pip install cryptography`.
Like the Wi-Fi modules it speaks TLS 1.2 with ECDHE-RSA and MQTT 3.1 with a 36-character client id, ends its JSON with a
NUL, and trusts nothing but the CA it was given.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import ssl
from urllib.parse import urlparse
import uuid

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID

HOST = "common.lgthinq.com"
MODELS = {"washer": ("201", "FATIU21019"), "dryer": ("202", "UDV_TI4441_US")}


class Appliance:
    def __init__(self, kind: str, did: str | None = None, model: str | None = None, frames=(), needs_reconnect=False, log=print):
        self.kind, self.did = kind, did or str(uuid.uuid4())
        self.device_type, default = MODELS[kind]
        self.model = model or default
        self.frames = list(frames)  # status frames it answers a request with (dryer) or pushes after deploy (washer)
        self.needs_reconnect = needs_reconnect  # ignores newProvisioning, as if the module didn't know it
        self.log = log
        self.ca: str | None = None
        self.deployed = asyncio.Event()
        self.received: list[dict] = []
        self.events: list[str] = []
        self._registered = False
        self._writer: asyncio.StreamWriter | None = None

    def note(self, text: str) -> None:
        self.events.append(text)
        self.log(f"[{self.kind}] {text}")

    def _tls(self, verify: bool) -> ssl.SSLContext:
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.minimum_version = context.maximum_version = ssl.TLSVersion.TLSv1_2
        context.set_ciphers("ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-SHA")
        if verify:
            context.verify_flags |= ssl.VERIFY_X509_STRICT
            context.load_verify_locations(cadata=self.ca)
        else:
            context.check_hostname, context.verify_mode = False, ssl.CERT_NONE
        return context

    async def _http(self, server: tuple[str, int], method: str, path: str, body: str = "", verify: bool = True) -> dict:
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(*server, ssl=self._tls(verify), server_hostname=HOST), 10
        )
        writer.write(
            f"{method} {path} HTTP/1.1\r\nHost: {HOST}\r\nx-device-id: {self.did}\r\nx-model-name: {self.model}\r\n"
            f"Connection: close\r\nContent-Length: {len(body)}\r\n\r\n{body}".encode()
        )
        reply = await asyncio.wait_for(reader.read(), 10)
        writer.close()
        head, _, content = reply.partition(b"\r\n\r\n")
        self.note(f"{method} {path.replace(self.did, '<uuid>')}: {head.split(b'\r\n')[0].decode()}")
        if b" 200 " not in head.split(b"\r\n")[0]:
            raise RuntimeError(f"{path} failed: {reply[:300]!r}")
        if b"transfer-encoding: chunked" in head.lower():
            chunks, rest = b"", content
            while size := int(rest.split(b"\r\n", 1)[0], 16):
                rest = rest.split(b"\r\n", 1)[1]
                chunks, rest = chunks + rest[:size], rest[size + 2 :]
            content = chunks
        answer = json.loads(content)
        if answer["resultCode"] != "0000":
            raise RuntimeError(f"{path} was refused: {answer}")
        return answer["result"]

    async def enroll(self, https: tuple[str, int]) -> str:
        """The HTTPS part; returns the MQTT server."""
        servers = await self._http(https, "GET", "/route", verify=False)
        self.note(f"servers: {servers}")
        names = await self._http(https, "GET", "/route/certificate", verify=False)
        assert set(names) == {"common-server", "aws-iot"}, names
        self.ca = (await self._http(https, "GET", "/route/certificate?name=common-server", verify=False))["certificatePem"]
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "*.clip.com")])
        csr = x509.CertificateSigningRequestBuilder().subject_name(name).sign(key, hashes.SHA256())
        body = json.dumps({"otp": "x", "csr": csr.public_bytes(serialization.Encoding.PEM).decode()})
        signed = await self._http(https, "POST", f"/device/{self.did}/certificate", body)
        x509.load_pem_x509_certificate(signed["certificatePem"].encode()).verify_directly_issued_by(
            x509.load_pem_x509_certificate(self.ca.encode())
        )
        self.ca = (await self._http(https, "GET", "/route/certificate?name=aws-iot"))["certificatePem"]
        return servers["mqttServer"]

    async def run_mqtt(self, server: str, address: str | None = None) -> None:
        """Connect, register and report until the server ends the connection. `address` instead of asking DNS."""
        url = urlparse(server)
        reader, writer = await asyncio.wait_for(
            asyncio.open_connection(address or url.hostname, url.port, ssl=self._tls(True), server_hostname=url.hostname), 10
        )
        self._writer = writer
        client_id = self.did.encode()
        body = b"\x00\x06MQIsdp\x03\x02\x00\x3c" + len(client_id).to_bytes(2) + client_id
        writer.write(bytes([0x10, len(body)]) + body)
        try:
            kind, answer = await _read(reader)
            if kind != 2 or answer[1]:
                raise RuntimeError(f"CONNACK {answer.hex()}")
            self.note("MQTT connected")
            topic = f"lime/devices/{self.did}".encode()
            writer.write(bytes([0x82, len(topic) + 5, 0, 1]) + len(topic).to_bytes(2) + topic + b"\x01")
            kind, _ = await _read(reader)
            assert kind == 9, kind
            self._register("deploy" if self._registered else "preDeploy")
            while True:
                kind, data = await _read(reader)
                if kind == 3:
                    size = int.from_bytes(data[:2])
                    self._command(json.loads(data[2 + size + (2 if self._qos else 0) :]))
        except (asyncio.IncompleteReadError, ConnectionError):
            self.note("MQTT disconnected")
        finally:
            writer.close()

    _qos = 0

    def _register(self, cmd: str) -> None:
        self.note(f"registers as {cmd}")
        topic = f"clip/provisioning/devices/{self.did}"
        if cmd == "deploy":
            topic = "$aws/rules/clip_provisioning_rule/" + topic
        info = {"modelName": self.model, "DeviceType": self.device_type, "softVer": "2.10.121", "HomeApSsid": "secret-ssid"}
        self._send(topic, {"did": self.did, "mid": 1, "cmd": cmd, "type": 0, "kind": self.model, "data": {"appInfo": info}})

    def _send(self, topic: str, message: dict) -> None:
        payload = json.dumps(message).encode() + b"\0"
        body = len(topic).to_bytes(2) + topic.encode() + payload
        size, length = len(body), b""
        while True:
            size, byte = size >> 7, size & 0x7F
            length += bytes([byte | (0x80 if size else 0)])
            if not size:
                break
        self._writer.write(b"\x30" + length + body)

    def _message(self, cmd: str, data=None) -> None:
        topic = f"$aws/rules/clip_http_action_rule/clip/devices/{self.did}/message"
        self._send(topic, {"did": self.did, "mid": 2, "cmd": cmd, "type": 1, "kind": self.model, "data": data})

    def _command(self, message: dict) -> None:
        self.received.append(message)
        cmd = message["cmd"]
        if cmd == "completeProvisioning":
            self._message("completeProvisioning_ack", {"result": 0})
            if message["data"]["provisioningType"] == "deploy":
                self.note("registered")
                self.deployed.set()
                if self.kind == "washer":
                    self._message("req_timesync")
                    self.report()
            else:
                self._registered = True
        elif cmd == "newProvisioning" and not self.needs_reconnect:
            self._register("deploy")
        elif cmd == "packet" and self.deployed.is_set():
            self.note("was asked for its status")
            self.report()

    def report(self) -> None:
        for frame in self.frames:
            self._message("device_packet", frame)

    async def run(self, https: tuple[str, int], mqtt_address: str | None = None) -> None:
        server = await self.enroll(https)
        while True:
            try:
                await self.run_mqtt(server, mqtt_address)
            except OSError as err:  # Home Assistant restarts
                self.note(f"tries again: {err}")
            await asyncio.sleep(0.5)


async def _read(reader: asyncio.StreamReader) -> tuple[int, bytes]:
    first = (await reader.readexactly(1))[0]
    size = shift = 0
    while True:
        byte = (await reader.readexactly(1))[0]
        size |= (byte & 0x7F) << shift
        shift += 7
        if not byte & 0x80:
            break
    Appliance._qos = first >> 1 & 3
    return first >> 4, await reader.readexactly(size)


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--https", required=True, help="<address>:<port> that serves common.lgthinq.com")
    parser.add_argument("--mqtt-address", help="connect to MQTT here instead of asking DNS")
    parser.add_argument("--type", choices=MODELS, default="dryer")
    parser.add_argument("--uuid")
    parser.add_argument("--model")
    parser.add_argument("--frame", action="append", default=[], help="a status frame to report (hex)")
    parser.add_argument("--needs-reconnect", action="store_true")
    parser.add_argument("--seconds", type=float, default=20)
    args = parser.parse_args()
    host, _, port = args.https.rpartition(":")
    appliance = Appliance(args.type, args.uuid, args.model, args.frame, args.needs_reconnect)
    try:
        # With the real name, DNS says where MQTT is too.
        mqtt = args.mqtt_address or (None if host == "common.lgthinq.com" else host)
        await asyncio.wait_for(appliance.run((host, int(port)), mqtt), args.seconds)
    except TimeoutError:
        pass
    raise SystemExit(0 if appliance.deployed.is_set() else 1)


if __name__ == "__main__":
    asyncio.run(main())
