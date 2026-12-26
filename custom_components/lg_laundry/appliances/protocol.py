"""The LG ThinQ2 appliance protocol, as an LG washer and dryer speak it to local endpoints instead of LG's cloud.

Decoded from captures of real cycles (docs/developers/protocol.md). Pure Python with no Home Assistant
imports, so it can be tested on its own.

Messages are JSON, sent by the appliance as C strings (a trailing NUL). Status arrives as `device_packet` messages
whose `data` is a hex "AABB" frame: AA <length> <body> <checksum> BB, checksum = (sum of the preceding bytes) ^ 0x55.
A length byte of FF marks a long frame: the body starts with a 2-byte command and a 2-byte total length, and its
checksum is not the short frame's (not decoded, so long frames are taken unchecked).
"""

from __future__ import annotations

import base64
from datetime import datetime
import json
import re

WASHER = "washer"
DRYER = "dryer"
# ThinQ DeviceType, sent in preDeploy/deploy (data.appInfo.DeviceType)
DEVICE_TYPES = {"201": WASHER, "202": DRYER}


def command_topic(did: str) -> str:
    """The topic the appliance subscribes to."""
    return f"lime/devices/{did}"


# What the appliance publishes to. The two $aws/rules topics are LG's names; we hand them back unchanged in
# completeProvisioning so the module keeps topics the official cloud would also accept.
PROVISIONING_TOPICS = [
    "clip/provisioning/devices/+",  # preDeploy, undeploy (first registration, reset)
    "$aws/rules/clip_provisioning_rule/clip/provisioning/devices/+",  # deploy (every reconnect)
]
MESSAGE_TOPIC = "$aws/rules/clip_http_action_rule/clip/devices/+/message"  # device_packet, acks, req_timesync


_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}")


def did_from_topic(topic: str) -> str | None:
    """The appliance id (its uuid, also its MQTT client id) in one of the topics above."""
    found = _UUID.search(topic.lower())
    return found.group(0) if found else None


def publication(did: str) -> dict[str, str]:
    return {
        "message": f"$aws/rules/clip_http_action_rule/clip/devices/{did}/message",
        "provisioning": f"$aws/rules/clip_provisioning_rule/clip/provisioning/devices/{did}",
    }


def parse(payload: bytes | str) -> dict | None:
    """A message from the appliance, or None if it isn't a JSON object."""
    if isinstance(payload, bytes):
        payload = payload.decode("utf-8", "replace")
    try:
        msg = json.loads(payload.rstrip("\0"))
    except ValueError:
        return None
    return msg if isinstance(msg, dict) else None


def identity(msg: dict) -> tuple[str | None, str | None, dict]:
    """What a preDeploy/deploy says about the appliance: its ThinQ model, its device type (DEVICE_TYPES), and appInfo."""
    data = msg.get("data")
    info = data.get("appInfo") if isinstance(data, dict) else None
    info = info if isinstance(info, dict) else {}
    kind = msg.get("kind") or info.get("modelName")
    device_type = info.get("DeviceType")
    return str(kind) if kind else None, str(device_type) if device_type else None, info


def complete_provisioning(did: str, provisioning_type: str, mid: int) -> str:
    """The reply to preDeploy/deploy that lets the appliance start reporting."""
    return json.dumps(
        {
            "did": did,
            "mid": mid,
            "cmd": "completeProvisioning",
            "type": 0,
            "data": {
                "result": 0,
                "host": "message",
                "appInfo": {"host": "message", "publication": publication(did)},
                "provisioningType": provisioning_type,
                "deployInterval": 600,
            },
        },
        separators=(",", ":"),
    )


def aabb(body: bytes) -> str:
    head = bytes([0xAA, len(body) + 4])
    checksum = (sum(head + body) & 0xFF) ^ 0x55
    return (head + body + bytes([checksum, 0xBB])).hex().upper()


def time_sync(did: str, now: datetime, mid: int) -> str:
    """The answer to the appliance's req_timesync (it asks every 10 s until answered): the UTC time as 7 bytes, year % 100,
    month counted from 0, day, hour, minute, second, weekday from Sunday = 0, as LG's cloud sends it (anszom/rethink
    cloud/thinq2/device.ts timeSyncRequest). `now` is in UTC."""
    raw = bytes([now.year % 100, now.month - 1, now.day, now.hour, now.minute, now.second, (now.weekday() + 1) % 7])
    return json.dumps(
        {"did": did, "mid": mid, "cmd": "resp_timesync", "type": 1, "data": base64.b64encode(raw).decode()},
        separators=(",", ":"),
    )


def new_provisioning(did: str) -> str:
    """What LG's cloud sends a few seconds after it has answered a first registration (preDeploy): the appliance then
    registers again with `deploy`. Modules other than the Beken one never get past preDeploy without it, and after some
    minutes leave the Wi-Fi (https://github.com/anszom/rethink/issues/317)."""
    return json.dumps({"did": did, "mid": 0, "cmd": "newProvisioning", "type": 0, "data": None}, separators=(",", ":"))


def packet(did: str, body: bytes, mid: int) -> str:
    """A command frame for the appliance."""
    return json.dumps({"did": did, "mid": mid, "cmd": "packet", "type": 1, "data": aabb(body)}, separators=(",", ":"))


# The dryer reports only when asked (the washer pushes changes unprompted). It answers with 30 EB and, while running,
# then pushes 30 EC about every second. Washers that use the 20 EB/EC frames answer it too. The other two are the ones some
# models want instead (appliances/models/); they too only ask. For a model without a file they are tried in turn.
STATUS_REQUEST = bytes.fromhex("F0ED1121010000001800")
STATUS_REQUESTS = (
    STATUS_REQUEST, bytes.fromhex("F0ED112101000000180413140000"), bytes.fromhex("F0ED112101000000180411120000"),
)


def frame(data: str) -> bytes | None:
    """The body of an AABB frame in hex, or None if it isn't one."""
    try:
        raw = bytes.fromhex(data)
    except ValueError:
        return None
    if len(raw) < 6 or raw[0] != 0xAA or raw[-1] != 0xBB:
        return None
    if raw[1] == 0xFF:
        return raw[2:-2]
    if raw[1] != len(raw) or raw[-2] != (sum(raw[:-2]) & 0xFF) ^ 0x55:
        return None
    return raw[2:-2]


def content(data: str) -> bytes | None:
    """What is in a message of any form: the body of an AABB frame, or else all of its bytes. None if it isn't hex."""
    if (body := frame(data)) is not None:
        return body
    try:
        return bytes.fromhex(data) or None
    except ValueError:
        return None


def form(body: bytes) -> tuple[str, int]:
    """What messages of one form have in common: how their content starts, and its length. A long frame starts with its
    command and the length of the whole frame, a short one with the command only."""
    return body[: _head(body)].hex(" ").upper(), len(body)


def _head(body: bytes) -> int:
    return 4 if len(body) > 4 and body[2] << 8 | body[3] == len(body) + 4 else 2


def place(body: bytes) -> dict | None:
    """Everything after the command, as `record` of a model file: the settings are somewhere in it, if this is the status."""
    at = _head(body)
    size = min(len(body) - at, 512)
    return {"starts": form(body)[0], "at": at, "size": size, "length": len(body)} if size >= 8 else None
