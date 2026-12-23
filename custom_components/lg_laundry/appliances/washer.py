"""LG washers: what the bytes of their status record mean (docs/developers/protocol.md)."""

from __future__ import annotations

from dataclasses import dataclass

# Washers that push their status when on and send no status record at all when off (hub.STATUS_TIMEOUT).
SILENT_WHEN_OFF = {"FATIU21019"}
# The washer's state byte (rec[22]), as LG's modelJson numbers it (anszom/rethink cloud/devices/F3P2CYUBE__.ts, the
# WM4000HWA, which shares this record; checked on a WM8900HBA: rec[23], the previous state, reads 0x03 while
# rec[22] is 0x0B on a fresh Normal wash). The 0x1B-0x1D codes are the same states with freeze prevention on.
STATES = {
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

# The washer record (rec = body[12:], 48 bytes led by 0x30), as a WM8900HBA (FATIU21019) reports it inside the
# 20 0A envelope. The first 44 bytes are laid out as the WM4000HWA's record in anszom/rethink (F3P2CYUBE__.ts, offsets
# from its 0x2B marker = ours from 0x30); the values below match this washer's panel (Normal, Warm, High spin, soil 3,
# Small Load in the Downloaded slot, TurboWash locked on by Normal).
COURSES = {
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

TEMPERATURES = {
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
ERRORS = {
    0x02: "IE", 0x03: "OE", 0x04: "UE", 0x05: "FE", 0x06: "AE", 0x07: "PE", 0x08: "tE", 0x09: "LE", 0x0A: "CE",
    0x0B: "dHE", 0x0C: "PF", 0x0D: "FF", 0x0E: "dCE", 0x0F: "EE", 0x10: "LOE", 0x13: "PS", 0x14: "dE1", 0x15: "dE2",
    0x17: "vS", 0x23: "PF", 0x29: "Sud", 0x2B: "Ed1", 0x2C: "Ed2", 0x2D: "Ed3", 0x2E: "Ed4", 0x2F: "Ed5",
}


@dataclass(frozen=True)
class WasherSettings:
    course: int  # COURSES
    downloaded_course: int  # DOWNLOADED_COURSES
    soil: int  # SOIL_LEVELS
    temperature: int  # TEMPERATURES
    spin: int  # SPIN_SPEEDS
    extra_rinse: int  # rinses added with Extra Rinse, 0-3; the washer counts it down as it does them
    rinses_left: int  # rinses still to come this cycle, the extra ones included; 0 once the last rinse ends
    delay: int  # minutes left on Delay Wash, 0 when none is set
    error: int  # 0 = none; ERRORS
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


def record(body: bytes) -> bytes | None:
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
