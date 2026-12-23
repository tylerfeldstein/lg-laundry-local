"""LG dryers: what the bytes of their status record mean (docs/developers/protocol.md)."""

from __future__ import annotations

from dataclasses import dataclass

# After cooling the dryer reports done (0x04), then with Wrinkle Care on 0x38 while it tumbles the finished load
# (rec[5:7] then counts the minutes of it); the cycle is over, so it isn't running.
STATES = {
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
LAYOUT_27_INCH = 0x1B  # UDV_TI4441_US and the RV13 models: decoded in full
LAYOUT_24_INCH = 0x19  # the RC90 models (anszom/rethink cloud/devices/RC90U2_WW.ts): state and times
LAYOUTS = (LAYOUT_27_INCH, LAYOUT_24_INCH)
# The dryer record (rec, 29 bytes: 00 1B then 27), as a UDV_TI4441_US reports it. Same layout as the RV13
# dryers anszom/rethink decodes (cloud/devices/RV13D4ASJW_D_US.ts; its offsets count from 1B, so ours are +1).
# Checked on this dryer with single changes on the panel (2026-12-02): rec[7] course, rec[9] dry level, rec[10]
# temperature, rec[11] Time Dry length, rec[13] More/Less Time, rec[16] 0x08 Damp Dry Signal and 0x10 Wrinkle Care,
# rec[17] 0x02 Energy Saver and 0x04 Turbo Steam. rec[8] error is rethink's (found there by injecting codes), and so are
# (from RV13D4ASJW_D_US.ts, the DLEX4000W, whose record this one matches byte for byte): rec[12] 0x04 Signal, rec[16]
# 0x01 Child Lock, 0x02 Reduce Static, 0x40 drum light, rec[18] 0x04 the AI lamp, rec[24] the load-item step and
# rec[25] the smart course in the Downloaded slot (0x64 Super Dry, as this dryer reports it).
COURSES = {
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
DOWNLOADED_COURSES = {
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

ERRORS = {0x01: "tE1", 0x02: "tE2", 0x05: "tE5", 0x06: "tE6", 0x0D: "PS", 0x13: "nP"}
TIME_DRY = 0x12


@dataclass(frozen=True)
class DryerSettings:
    course: int  # COURSES
    error: int  # 0 = none; ERRORS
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
    downloaded_course: int  # DOWNLOADED_COURSES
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


def record(body: bytes) -> bytes | None:
    """The current status record in a dryer's frame. 30 EB = one record (the answer to STATUS_REQUEST), 30 EC = previous +
    current. A record is 00, its length, and that many bytes; the lengths seen are in LAYOUTS."""
    if len(body) < 4 or body[0] != 0x30 or body[1] not in (0xEB, 0xEC) or body[2] != 0:
        return None
    size = body[3] + 2
    if body[3] not in LAYOUTS or len(body) != 2 + size * (body[1] - 0xEA):
        return None
    rec = body[-size:]
    return rec if rec[0:2] == bytes([0, body[3]]) else None
