"""Show a recording (dev/record.py, tests/recordings) as decoded status, with the record bytes that changed.

    python3 dev/show.py washer washer.jsonl          # one line per change: state, times, settings
    python3 dev/show.py washer washer.jsonl --bytes  # also every record byte that changed (rec[i]:old>new)
    python3 dev/show.py dryer dryer.jsonl --bytes

The byte offsets are into the record as appliances/washer.py and dryer.py number them,
so a byte that changes when you change one thing on the panel is easy to spot. To map a new setting: start a
recording, change one setting at a time on the panel, a few seconds apart, and note the times.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict
import json
from pathlib import Path
import sys
import types

ROOT = Path(__file__).resolve().parent.parent
# The parts without Home Assistant imports, without running the integration's __init__.py.
package = types.ModuleType("lg_laundry")
package.__path__ = [str(ROOT / "custom_components/lg_laundry")]
sys.modules["lg_laundry"] = package
from lg_laundry import appliances  # noqa: E402
from lg_laundry.appliances import dryer, protocol, washer  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("kind", choices=[protocol.WASHER, protocol.DRYER])
parser.add_argument("recording")
parser.add_argument("--bytes", action="store_true", help="also list the record bytes that changed")
args = parser.parse_args()

# Bytes that change on every frame (counters, check bytes) and would drown the rest.
NOISY = {protocol.WASHER: {19, 49}, protocol.DRYER: {19, 20}}  # washer: Wh used, check byte; dryer: drum counter
NAMES = {
    protocol.WASHER: {
        "course": washer.COURSES, "downloaded_course": washer.DOWNLOADED_COURSES,
        "temperature": washer.TEMPERATURES, "spin": washer.SPIN_SPEEDS, "soil": washer.SOIL_LEVELS,
        "error": washer.ERRORS,
    },
    protocol.DRYER: {
        "course": dryer.COURSES, "dry_level": dryer.DRY_LEVELS, "temperature": dryer.TEMPERATURES,
        "downloaded_course": dryer.DOWNLOADED_COURSES, "error": dryer.ERRORS,
    },
}


def record(data: str) -> bytes | None:
    body = protocol.frame(data)
    if body is None:
        return None
    return (washer if args.kind == protocol.WASHER else dryer).record(body)


prev_line = prev_rec = None
for line in Path(args.recording).read_text().splitlines():
    row = json.loads(line)
    t = f"{row['t']:>8.1f}s"
    if "cmd" in row:
        print(t, "message", row["cmd"])
        continue
    status = appliances.decode(args.kind, row["data"])
    if status is None:
        body = protocol.frame(row["data"])
        print(t, "other frame", body[:2].hex() if body else "(bad)", len(body or b""), "bytes")
        continue
    settings = asdict(status.washer or status.dryer) if status.washer or status.dryer else {}
    names = NAMES[args.kind]
    text = f"{status.state or hex(status.code)} {status.remaining}/{status.total} min | " + " ".join(
        f"{k}={names[k].get(v, hex(v)) if k in names else v}" for k, v in settings.items() if v not in (0, False)
    )
    rec = record(row["data"])
    changed = ""
    if args.bytes and prev_rec is not None and rec is not None:
        changed = " ".join(
            f"{i}:{prev_rec[i]:02x}>{b:02x}"
            for i, b in enumerate(rec)
            if i < len(prev_rec) and prev_rec[i] != b and i not in NOISY[args.kind]
        )
    if text != prev_line or changed:
        print(t, text, ("|| " + changed) if changed else "")
    prev_line, prev_rec = text, rec
