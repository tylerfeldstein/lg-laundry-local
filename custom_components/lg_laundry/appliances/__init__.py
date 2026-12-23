"""What the appliances say: their messages (protocol.py) and status records (washer.py, dryer.py).

No Home Assistant imports, so it can be tested on its own.
"""

from __future__ import annotations

from dataclasses import dataclass

from . import dryer, washer
from .dryer import DryerSettings
from .protocol import DRYER, WASHER, frame
from .washer import WasherSettings

STATES = sorted(set(washer.STATES.values()) | set(dryer.STATES.values()))
# The cycle is under way (paused included: it isn't over). Not: delayed (armed, not started), refreshing and
# wrinkle_care (after done), confirm_start, error.
RUNNING = {
    "detecting", "filling", "detergent", "pre_wash", "washing", "rinsing", "rinse_hold", "spinning", "drying", "paused",
    "door_open_pause", "cooling",
}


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


def decode(kind: str, data: str) -> Status | None:
    """The appliance's status from a device_packet's `data`, or None if the frame carries no status we can read."""
    body = frame(data)
    if body is None:
        return None
    if kind == WASHER:
        rec = washer.record(body)
        # Right after power-on some washers send one blank record (only rec[4] and rec[23] set) before the real one.
        if rec is None or (rec[4] == 0x0E and rec[23] == 0x10 and not any(rec[1:4] + rec[5:23] + rec[24:41])):
            return None
        code = rec[22]
        # Times are 16-bit minutes (a Sanitary run of 140 min is 00 8C), not hours and minutes.
        return Status(
            washer.STATES.get(code), code, rec[14] << 8 | rec[15], rec[16] << 8 | rec[17], washer=WasherSettings.from_record(rec)
        )
    if kind == DRYER:
        rec = dryer.record(body)
        if rec is None:
            return None
        code = rec[2]
        state = dryer.STATES.get(code)
        times = rec[3] * 60 + rec[4], rec[5] * 60 + rec[6]
        if rec[1] == dryer.LAYOUT_24_INCH:
            # Only the state and the times are read: the courses and settings have other codes than dryer.COURSES. These
            # dryers stay in "drying" while they cool; rec[11] is the part of the cycle, 5 = cooling.
            return Status("cooling" if state == "drying" and rec[11] == 5 else state, code, *times)
        return Status(state, code, *times, dryer=DryerSettings.from_record(rec))
    return None


def unsupported(kind: str, data: str) -> bool:
    """Whether a frame that decode() can't read looks like a status record of a model with another layout."""
    body = frame(data)
    if body is None or len(body) < 20:
        return False
    if kind == WASHER:
        if body[0:4] == b"\x20\x0a\x00\x42" or body[0:2] in (b"\x20\xeb", b"\x20\xec"):
            return washer.record(body) is None
        return False
    return body[0] == 0x30 and body[1] in (0xEB, 0xEC) and dryer.record(body) is None
