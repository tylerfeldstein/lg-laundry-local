"""Decode recorded cycles (tests/fixtures) with protocol.py and check them against what the panel showed.

protocol.py has no Home Assistant imports, so it is loaded straight from its file: `pip install pytest && pytest`.
"""

from __future__ import annotations

import importlib.util
import json
from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parent.parent
FIXTURES = Path(__file__).resolve().parent / "fixtures"

_spec = importlib.util.spec_from_file_location("lg_protocol", ROOT / "custom_components/lg_laundry/protocol.py")
protocol = importlib.util.module_from_spec(_spec)
sys.modules["lg_protocol"] = protocol
_spec.loader.exec_module(protocol)


def statuses(name: str, kind: str) -> list:
    out = []
    for line in (FIXTURES / name).read_text().splitlines():
        status = protocol.decode(kind, json.loads(line)["data"])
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
    assert protocol.WASHER_COURSES[first.course] == "normal"
    assert protocol.WASH_TEMPERATURES[first.temperature] == "warm"
    assert first.turbo_wash  # Normal turns TurboWash on by itself
    assert first.extra_rinse == 0 and first.rinses_left == 1
    assert protocol.WASHER_COURSES[items[-1].washer.course] == "spin_only"
    assert all(s.state is not None for s in items), "every state code is known"


def test_washer_towels_with_extra_rinse():
    items = statuses("washer-towels-extra-rinse.jsonl", protocol.WASHER)
    assert phases(items) == ["idle", "detecting", "washing", "rinsing", "spinning", "done", "off"]
    start = next(s for s in items if s.state == "detecting")
    w = start.washer
    assert protocol.WASHER_COURSES[w.course] == "towels"
    assert protocol.WASH_TEMPERATURES[w.temperature] == "warm"
    assert protocol.SPIN_SPEEDS[w.spin] == "extra_high"
    assert protocol.SOIL_LEVELS[w.soil] == "normal"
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
    assert protocol.DRYER_COURSES[d.course] == "normal"
    assert all(s.remaining <= s.total for s in items)


@pytest.mark.parametrize("kind", [protocol.WASHER, protocol.DRYER])
def test_rejects_garbage(kind):
    assert protocol.decode(kind, "not hex") is None
    assert protocol.decode(kind, "AA05BB") is None


def test_short_frame_checksum():
    frame = protocol.aabb(protocol.DRYER_STATUS_REQUEST)
    assert frame.upper() == "AA0EF0ED1121010000001800B5BB"
    broken = frame[:-4] + "00BB"
    assert protocol._frame(broken) is None
