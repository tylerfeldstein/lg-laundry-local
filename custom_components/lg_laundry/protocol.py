"""The LG ThinQ2 appliance protocol, as an LG washer and dryer speak it to local endpoints instead of LG's cloud.

Decoded from captures of real cycles (docs/protocol.md). Pure Python with no Home Assistant
imports, so it can be tested on its own.

Messages are JSON, sent by the appliance as C strings (a trailing NUL). Status arrives as `device_packet` messages
whose `data` is a hex "AABB" frame: AA <length> <body> <checksum> BB, checksum = (sum of the preceding bytes) ^ 0x55.
A length byte of FF marks a long frame: the body starts with a 2-byte command and a 2-byte total length, and its
checksum is not the short frame's (not decoded, so long frames are taken unchecked).
"""

from __future__ import annotations

import base64
from dataclasses import dataclass
from datetime import datetime
import json
import re

WASHER = "washer"
DRYER = "dryer"
# ThinQ DeviceType, sent in preDeploy/deploy (data.appInfo.DeviceType)
DEVICE_TYPES = {"201": WASHER, "202": DRYER}
# Washers that push their status when on and send no status record at all when off (hub.STATUS_TIMEOUT).
SILENT_WHEN_OFF = {"FATIU21019"}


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
# then pushes 30 EC about every second. Washers that use the 20 EB/EC frames answer it too.
STATUS_REQUEST = bytes.fromhex("F0ED1121010000001800")

# The washer's state byte (rec[22]), as LG's modelJson numbers it (anszom/rethink cloud/devices/F3P2CYUBE__.ts, the
# WM4000HWA, which shares this record; checked on a WM8900HBA: rec[23], the previous state, reads 0x03 while
# rec[22] is 0x0B on a fresh Normal wash). The 0x1B-0x1D codes are the same states with freeze prevention on.
WASHER_STATES = {
    0x00: "off",
    0x01: "idle",
    0x1B: "idle",
    0x02: "paused",
    0x1C: "paused",
    0x03: "detecting",
    0x05: "filling",
    0x06: "detergent",
    0x07: "delayed",
    0x09: "pre_wash",
    0x0B: "washing",
    0x1D: "washing",
    0x0C: "rinsing",
    0x0D: "rinse_hold",
    0x0E: "spinning",
    0x0F: "drying",
    0x10: "done",
    0x15: "refreshing",  # FreshCare tumbling the finished load
    0x17: "error",
    0x22: "diagnosis",  # Smart Diagnosis tones
    0x23: "door_open_pause",
    0x24: "confirm_start",
}
# After cooling the dryer reports done (0x04), then with Wrinkle Care on 0x38 while it tumbles the finished load
# (rec[5:7] then counts the minutes of it); the cycle is over, so it isn't running.
DRYER_STATES = {
    0x00: "off",
    0x01: "idle",
    0x02: "drying",  # RUNNING; 0x32 on this dryer, 0x02 on some RV13s (rethink dryer_common.ts)
    0x32: "drying",
    0x03: "paused",
    0x05: "error",
    0x08: "diagnosis",  # Smart Diagnosis
    0x33: "cooling",
    0x04: "done",
    0x38: "wrinkle_care",
    0x64: "delayed",  # 24-inch models
}
# The length byte of a dryer's status record tells its layout. State and times are at the same place in both.
DRYER_27_INCH = 0x1B  # UDV_TI4441_US and the RV13 models: decoded in full
DRYER_24_INCH = 0x19  # the RC90 models (anszom/rethink cloud/devices/RC90U2_WW.ts): state and times
DRYER_RECORDS = (DRYER_27_INCH, DRYER_24_INCH)
STATES = sorted(set(WASHER_STATES.values()) | set(DRYER_STATES.values()))
# The cycle is under way (paused included: it isn't over). Not: delayed (armed, not started), refreshing and
# wrinkle_care (after done), confirm_start, error.
RUNNING = {
    "detecting", "filling", "detergent", "pre_wash", "washing", "rinsing", "rinse_hold", "spinning", "drying", "paused",
    "door_open_pause", "cooling",
}


# The dryer record (rec, 29 bytes: 00 1B then 27), as a UDV_TI4441_US reports it. Same layout as the RV13
# dryers anszom/rethink decodes (cloud/devices/RV13D4ASJW_D_US.ts; its offsets count from 1B, so ours are +1).
# Checked on this dryer with single changes on the panel (2026-12-02): rec[7] course, rec[9] dry level, rec[10]
# temperature, rec[11] Time Dry length, rec[13] More/Less Time, rec[16] 0x08 Damp Dry Signal and 0x10 Wrinkle Care,
# rec[17] 0x02 Energy Saver and 0x04 Turbo Steam. rec[8] error is rethink's (found there by injecting codes), and so are
# (from RV13D4ASJW_D_US.ts, the DLEX4000W, whose record this one matches byte for byte): rec[12] 0x04 Signal, rec[16]
# 0x01 Child Lock, 0x02 Reduce Static, 0x40 drum light, rec[18] 0x04 the AI lamp, rec[24] the load-item step and
# rec[25] the smart course in the Downloaded slot (0x64 Super Dry, as this dryer reports it).
DRYER_COURSES = {
    0x01: "heavy_duty",
    0x02: "towels",
    0x03: "normal",
    0x04: "perm_press",
    0x05: "delicates",
    0x06: "ultra_delicate",
    0x07: "bedding",
    0x08: "antibacterial",
    0x09: "small_load",
    0x0A: "jeans",
    0x0B: "sportswear",
    0x0C: "kidswear",
    0x0D: "low_temp",
    0x0E: "jumbo",
    0x10: "speed_dry",
    0x11: "air_dry",
    0x12: "time_dry",
    0x13: "rack_dry",
    0x15: "steam_fresh",
    0x16: "steam_sanitary",
    0x1A: "super_dry",  # the Downloaded Cycle position (Super Dry unless another course was downloaded)
}
# 0 = the course takes no dry level (Time Dry, Air Dry) or temperature.
DRY_LEVELS = {0x00: "none", 0x01: "damp", 0x02: "less", 0x03: "normal", 0x04: "more", 0x05: "very"}
TEMPERATURES = {0x00: "none", 0x01: "ultra_low", 0x02: "low", 0x03: "medium", 0x04: "mid_high", 0x05: "high"}
# The smart course held in the Downloaded slot (rec[25]), named as the LG app's Manage Downloads list names them.
DRYER_DOWNLOADED_COURSES = {
    0x00: "none",
    0x64: "super_dry",
    0x65: "denim",
    0x66: "kids_clothes",
    0x67: "small_load",
    0x68: "ultra_delicate",
    0x6B: "gym_clothes",
    0x6C: "blankets",
    0x6D: "blanket_refresh",
    0x6E: "rainy_day",
    0x71: "socks",
    0x72: "overnight",
    0x73: "bedding_curtains",
    0xCA: "wrinkle_prevention",
    0xCC: "static_reduce",
    0xCD: "half_load",
    0xCE: "full_load",
    0xD0: "rack_dry",
}
DRYER_ERRORS = {0x01: "tE1", 0x02: "tE2", 0x05: "tE5", 0x06: "tE6", 0x0D: "PS", 0x13: "nP"}
TIME_DRY = 0x12


@dataclass(frozen=True)
class DryerSettings:
    course: int  # DRYER_COURSES
    error: int  # 0 = none; DRYER_ERRORS
    dry_level: int  # DRY_LEVELS
    temperature: int  # TEMPERATURES
    time_dry: int  # Time Dry length in minutes (20-60), 0 on other courses
    more_less: int  # minutes added (+) or taken off (-) the course's default time
    damp_dry_signal: bool
    wrinkle_care: bool
    energy_saver: bool
    turbo_steam: bool
    signal: bool
    child_lock: bool
    reduce_static: bool
    drum_light: bool
    drum_turning: bool
    ai: bool
    downloaded_course: int  # DRYER_DOWNLOADED_COURSES
    load_item: int  # the load-item step (0 = off)

    @classmethod
    def from_record(cls, rec: bytes) -> DryerSettings:
        return cls(
            course=rec[7],
            error=rec[8],
            dry_level=rec[9],
            temperature=rec[10],
            time_dry=rec[11] * 10 + 10 if rec[7] == TIME_DRY and 1 <= rec[11] <= 5 else 0,
            more_less=rec[13] - 256 if rec[13] > 127 else rec[13],
            damp_dry_signal=bool(rec[16] & 0x08),
            wrinkle_care=bool(rec[16] & 0x10),
            energy_saver=bool(rec[17] & 0x02),
            turbo_steam=bool(rec[17] & 0x04),
            signal=bool(rec[12] & 0x04),
            child_lock=bool(rec[16] & 0x01),
            reduce_static=bool(rec[16] & 0x02),
            drum_light=bool(rec[16] & 0x40),
            drum_turning=bool(rec[17] & 0x01),  # checked on this dryer (rethink's DLEX4000W has Remote Start here)
            ai=bool(rec[18] & 0x04),
            downloaded_course=rec[25],
            load_item=rec[24],
        )


# The washer record (rec = body[12:], 48 bytes led by 0x30), as a WM8900HBA (FATIU21019) reports it inside the
# 20 0A envelope. The first 44 bytes are laid out as the WM4000HWA's record in anszom/rethink (F3P2CYUBE__.ts, offsets
# from its 0x2B marker = ours from 0x30); the values below match this washer's panel (Normal, Warm, High spin, soil 3,
# Small Load in the Downloaded slot, TurboWash locked on by Normal).
WASHER_COURSES = {
    0x00: "none",
    0x05: "allergiene",
    0x0D: "bedding",
    0x16: "delicates",
    0x23: "heavy_duty",
    0x2E: "normal",
    0x30: "perm_press",
    0x3C: "sanitary",
    0x4A: "speed_wash",
    0x4E: "spin_only",
    0x54: "towels",
    0x55: "tub_clean",
    0x5A: "bright_whites",
    0x63: "sportswear",  # FAFXU25006's Activewear; the WM8900HBA dial says Sportswear
    0xFF: "downloaded",
}
# What the Downloaded slot holds (rec[24]): the SmartCourse the ThinQ app last downloaded; Small Load out of the box.
DOWNLOADED_COURSES = {
    0x00: "none",
    0x65: "sweat_stains",
    0x67: "swimwear",
    0x68: "baby_clothes",
    0x69: "small_load",
    0x6A: "overnight",
    0x6B: "single_garments",
    0x6D: "rainy_day",
    0x6E: "gym_clothes",
    0x6F: "color_care",
    0x70: "denim",
    0x71: "full_load",
    0x73: "beachwear",
    0x74: "new_clothes",
    0x76: "half_load",
    0x78: "econo_wash",
    0x79: "delicate_dresses",
    0xDD: "hand_wash_wool",
}
WASH_TEMPERATURES = {
    0x00: "none",
    0x0D: "tap_cold",
    0x0E: "cold",
    0x0F: "eco_warm",
    0x10: "warm",
    0x11: "warm_rinse",
    0x12: "hot",
    0x13: "extra_hot",
}
SPIN_SPEEDS = {0x00: "none", 0x0C: "no_spin", 0x0D: "low", 0x0E: "medium", 0x0F: "high", 0x10: "extra_high"}
SOIL_LEVELS = {0x00: "not_selected", 0x01: "light", 0x02: "light_normal", 0x03: "normal", 0x04: "normal_heavy", 0x05: "heavy"}
# The code the display shows for each error byte (rec[20]).
WASHER_ERRORS = {
    0x02: "IE", 0x03: "OE", 0x04: "UE", 0x05: "FE", 0x06: "AE", 0x07: "PE", 0x08: "tE", 0x09: "LE", 0x0A: "CE",
    0x0B: "dHE", 0x0C: "PF", 0x0D: "FF", 0x0E: "dCE", 0x0F: "EE", 0x10: "LOE", 0x13: "PS", 0x14: "dE1", 0x15: "dE2",
    0x17: "vS", 0x23: "PF", 0x29: "Sud", 0x2B: "Ed1", 0x2C: "Ed2", 0x2D: "Ed3", 0x2E: "Ed4", 0x2F: "Ed5",
}


@dataclass(frozen=True)
class WasherSettings:
    course: int  # WASHER_COURSES
    downloaded_course: int  # DOWNLOADED_COURSES
    soil: int  # SOIL_LEVELS
    temperature: int  # WASH_TEMPERATURES
    spin: int  # SPIN_SPEEDS
    extra_rinse: int  # rinses added with Extra Rinse, 0-3; the washer counts it down as it does them
    rinses_left: int  # rinses still to come this cycle, the extra ones included; 0 once the last rinse ends
    delay: int  # minutes left on Delay Wash, 0 when none is set
    error: int  # 0 = none; WASHER_ERRORS
    energy: int  # Wh the cycle has used so far
    tub_clean_count: int  # washes since the last Tub Clean
    signal: bool
    cold_wash: bool
    turbo_wash: bool
    pre_wash: bool
    steam: bool
    rinse_spin: bool  # the Rinse+Spin subcycle (temp and soil read none while it runs)
    fresh_care: bool
    remote_start: bool
    child_lock: bool
    add_item: bool
    ai_dd: bool  # the panel's AI DD badge, set by the course and soil level

    @classmethod
    def from_record(cls, rec: bytes) -> WasherSettings:
        return cls(
            course=rec[6],
            downloaded_course=rec[24],
            soil=rec[2],
            temperature=rec[3],
            spin=rec[5],
            extra_rinse=max(0, min(3, rec[4] - 0x0E)),
            rinses_left=rec[28],  # rec[40] 0x40 is on while an Extra Rinse is still to come: rec[4] already says so
            delay=rec[12] << 8 | rec[13],
            error=rec[20],
            energy=rec[19],
            tub_clean_count=rec[29],
            signal=rec[30] != 0,
            cold_wash=bool(rec[35] & 0x04),
            turbo_wash=bool(rec[35] & 0x20),
            pre_wash=bool(rec[35] & 0x40),
            steam=bool(rec[36] & 0x10),
            rinse_spin=bool(rec[36] & 0x20),
            fresh_care=bool(rec[37] & 0x40),
            remote_start=bool(rec[38] & 0x10),
            child_lock=bool(rec[38] & 0x20),
            add_item=bool(rec[38] & 0x80),
            ai_dd=bool(rec[41] & 0x01),
        )


@dataclass(frozen=True)
class Status:
    state: str | None  # one of STATES; None for a code not seen yet (see `code`)
    code: int  # the raw state byte
    remaining: int  # minutes
    total: int  # minutes the cycle was set for
    washer: WasherSettings | None = None  # washer only: course and options
    dryer: DryerSettings | None = None  # dryer only: course and options

    @property
    def running(self) -> bool:
        return self.state in RUNNING


def _frame(data: str) -> bytes | None:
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


def _washer_record(body: bytes) -> bytes | None:
    """The current status record in a washer's frame. Two envelopes carry the same layout: 20 0A 00 42 with a record led
    by 0x30 (WM8900HBA), and 20 EB (one record) or 20 EC (previous + current) with 44-byte records led by 0x2B (WM4000HWA,
    WM3850HVA: anszom/rethink cloud/devices/F3P2CYUBE__.ts)."""
    if body[0:4] == b"\x20\x0a\x00\x42" and len(body) >= 54 and body[12] == 0x30:
        return body[12:]
    if (body[0:2] == b"\x20\xeb" and len(body) == 47) or (body[0:2] == b"\x20\xec" and len(body) == 92):
        rec = body[-44:]
        if rec[0] != 0x2B:
            return None
        return rec
    return None


def _dryer_record(body: bytes) -> bytes | None:
    """The current status record in a dryer's frame. 30 EB = one record (the answer to STATUS_REQUEST), 30 EC = previous +
    current. A record is 00, its length, and that many bytes; the lengths seen are in DRYER_RECORDS."""
    if len(body) < 4 or body[0] != 0x30 or body[1] not in (0xEB, 0xEC) or body[2] != 0:
        return None
    size = body[3] + 2
    if body[3] not in DRYER_RECORDS or len(body) != 2 + size * (body[1] - 0xEA):
        return None
    rec = body[-size:]
    return rec if rec[0:2] == bytes([0, body[3]]) else None


def decode(kind: str, data: str) -> Status | None:
    """The appliance's status from a device_packet's `data`, or None if the frame carries no status we can read."""
    body = _frame(data)
    if body is None:
        return None
    if kind == WASHER:
        rec = _washer_record(body)
        # Right after power-on some washers send one blank record (only rec[4] and rec[23] set) before the real one.
        if rec is None or (rec[4] == 0x0E and rec[23] == 0x10 and not any(rec[1:4] + rec[5:23] + rec[24:41])):
            return None
        code = rec[22]
        # Times are 16-bit minutes (a Sanitary run of 140 min is 00 8C), not hours and minutes.
        return Status(
            WASHER_STATES.get(code), code, rec[14] << 8 | rec[15], rec[16] << 8 | rec[17], washer=WasherSettings.from_record(rec)
        )
    if kind == DRYER:
        rec = _dryer_record(body)
        if rec is None:
            return None
        code = rec[2]
        state = DRYER_STATES.get(code)
        times = rec[3] * 60 + rec[4], rec[5] * 60 + rec[6]
        if rec[1] == DRYER_24_INCH:
            # Only the state and the times are read: the courses and settings have other codes than DRYER_COURSES. These
            # dryers stay in "drying" while they cool; rec[11] is the part of the cycle, 5 = cooling.
            return Status("cooling" if state == "drying" and rec[11] == 5 else state, code, *times)
        return Status(state, code, *times, dryer=DryerSettings.from_record(rec))
    return None


def unsupported(kind: str, data: str) -> bool:
    """Whether a frame that decode() can't read looks like a status record of a model with another layout."""
    body = _frame(data)
    if body is None or len(body) < 20:
        return False
    if kind == WASHER:
        if body[0:4] == b"\x20\x0a\x00\x42" or body[0:2] in (b"\x20\xeb", b"\x20\xec"):
            return _washer_record(body) is None
        return False
    return body[0] == 0x30 and body[1] in (0xEB, 0xEC) and _dryer_record(body) is None
