"""Decode recorded cycles (tests/recordings) with appliances/ and check them against what the panel showed.

`pip install pytest cryptography aiohttp && pytest`; Home Assistant isn't needed (conftest.py).
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from lg_laundry import appliances
from lg_laundry.appliances import dryer, protocol, washer

RECORDINGS = Path(__file__).resolve().parents[1] / "recordings"


def statuses(name: str, kind: str) -> list:
    out = []
    for line in (RECORDINGS / name).read_text().splitlines():
        status = appliances.decode(kind, json.loads(line)["data"])
        if status is not None:
            out.append(status)
    return out


def phases(items: list) -> list[str]:
    """The states in order, each run of repeats collapsed to one."""
    seen: list[str] = []
    for s in items:
        if not seen or seen[-1] != s.state:
            seen.append(s.state)
    return seen


def test_washer_normal_then_spin_only():
    items = statuses("washer-normal-then-spin-only.jsonl", protocol.WASHER)
    assert phases(items) == ["washing", "rinsing", "spinning", "done", "off", "spinning"]
    first = items[0].washer
    assert washer.COURSES[first.course] == "normal"
    assert washer.TEMPERATURES[first.temperature] == "warm"
    assert first.turbo_wash  # Normal turns TurboWash on by itself
    assert first.extra_rinse == 0 and first.rinses_left == 1
    assert washer.COURSES[items[-1].washer.course] == "spin_only"
    assert all(s.state is not None for s in items), "every state code is known"


def test_washer_towels_with_extra_rinse():
    items = statuses("washer-towels-extra-rinse.jsonl", protocol.WASHER)
    assert phases(items) == ["idle", "detecting", "washing", "rinsing", "spinning", "done", "off"]
    start = next(s for s in items if s.state == "detecting")
    w = start.washer
    assert washer.COURSES[w.course] == "towels"
    assert washer.TEMPERATURES[w.temperature] == "warm"
    assert washer.SPIN_SPEEDS[w.spin] == "extra_high"
    assert washer.SOIL_LEVELS[w.soil] == "normal"
    assert w.extra_rinse == 1 and not w.turbo_wash and w.remote_start
    assert start.total == 71
    # Rinses left counts down 4 (Towels' 3 + the extra one) to 0, one per rinse.
    left = []
    for s in items:
        if s.running and (not left or left[-1] != s.washer.rinses_left):
            left.append(s.washer.rinses_left)
    assert left == [4, 3, 2, 1, 0]


def test_dryer_drying():
    items = statuses("dryer-normal.jsonl", protocol.DRYER)
    assert items and all(s.state == "drying" for s in items)
    d = items[0].dryer
    assert dryer.COURSES[d.course] == "normal"
    assert all(s.remaining <= s.total for s in items)


@pytest.mark.parametrize("kind", [protocol.WASHER, protocol.DRYER])
def test_rejects_garbage(kind):
    assert appliances.decode(kind, "not hex") is None
    assert appliances.decode(kind, "AA05BB") is None


def test_short_frame_checksum():
    frame = protocol.aabb(protocol.STATUS_REQUEST)
    assert frame.upper() == "AA0EF0ED1121010000001800B5BB"
    broken = frame[:-4] + "00BB"
    assert protocol.frame(broken) is None


# Real frames from other models, captured by anszom/rethink (tests/cloud/devices/, GPL v2).
WM4000HWA_RUNNING = (
    "aa6020ec002b00040d0f0f2e000000000000000038003800000000032469000000023b0400000000200000100040010000002b00040d0f0f2e00000000"
    "00000000280028000000000b0369030000023b040000000020000010004001000001bb"
)
WM4000HWA_OFF = "aa3320eb002b0000000e0000000000000000000001000000000000000169000000003b04000000000000000000000000009ebb"
RC90U2_OFF = "aa3C30EC001901021E00000700030102000000000804000000000000006B00001900000000000000000000000000000804000000010000006B0004BB"
RC90U2_READY = "aa2130eb001901021e00000700030102000000000804000000000000006b00f1bb"
RC90V9_DRYING = "AA3C30EC0019020224030007000401020000000000050000AD0100000071000019020224030007000401030000000000050000AE010000007100A5BB"
RC90V9_COOLING = "AA3C30EC00190200030300070004010400000000000500043F010000007100001902000203000700040105000000002005000444010000007100A8BB"


def test_washer_with_other_frames():
    status = appliances.decode(protocol.WASHER, WM4000HWA_RUNNING)
    assert (status.state, status.remaining, status.total) == ("washing", 40, 40)
    w = status.washer
    assert washer.COURSES[w.course] == "normal"
    assert w.extra_rinse == 1 and w.rinses_left == 2 and w.turbo_wash and w.remote_start and w.tub_clean_count == 59
    assert appliances.decode(protocol.WASHER, WM4000HWA_OFF).state == "off"


@pytest.mark.parametrize(
    ("frame", "expected"),
    [
        (RC90U2_OFF, ("off", 0, 0)),
        (RC90U2_READY, ("idle", 150, 0)),
        (RC90V9_DRYING, ("drying", 156, 180)),
        (RC90V9_COOLING, ("cooling", 2, 180)),
    ],
)
def test_24_inch_dryer(frame, expected):
    status = appliances.decode(protocol.DRYER, frame)
    assert (status.state, status.remaining, status.total) == expected
    assert status.dryer is None  # its settings have other codes


def test_unknown_layout_is_told_apart_from_other_frames():
    long_record = bytes([0x30, 0xEB, 0, 30]) + bytes(30)
    assert appliances.decode(protocol.DRYER, protocol.aabb(long_record)) is None
    assert appliances.unsupported(protocol.DRYER, protocol.aabb(long_record))
    other_washer = bytes([0x20, 0xEC]) + bytes(60)
    assert appliances.unsupported(protocol.WASHER, protocol.aabb(other_washer))
    # The machines we know send many other frames all the time; none of them may raise the warning.
    for name, kind in (
        ("washer-normal-then-spin-only.jsonl", protocol.WASHER),
        ("washer-towels-extra-rinse.jsonl", protocol.WASHER),
        ("dryer-normal.jsonl", protocol.DRYER),
    ):
        rows = [json.loads(line) for line in (RECORDINGS / name).read_text().splitlines()]
        assert not any(appliances.unsupported(kind, row["data"]) for row in rows if "data" in row)


def test_identity():
    msg = {"kind": "RC90V9_USA", "data": {"appInfo": {"DeviceType": 202}}}
    assert protocol.identity(msg)[:2] == ("RC90V9_USA", "202")
    assert protocol.identity({"data": None}) == (None, None, {})
