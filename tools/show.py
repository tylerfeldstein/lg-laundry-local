"""Show a recording (tools/record.py, tests/fixtures) as decoded status, with the record bytes that changed.

    python3 tools/show.py washer washer.jsonl          # one line per change: state, times, settings
    python3 tools/show.py washer washer.jsonl --bytes  # also every record byte that changed (rec[i]:old>new)
    python3 tools/show.py dryer dryer.jsonl --bytes

The byte offsets are into the record as protocol.py numbers them (washer: rec = body[12:], dryer: the last 29 bytes),
so a byte that changes when you change one thing on the panel is easy to spot. To map a new setting: start a
recording, change one setting at a time on the panel, a few seconds apart, and note the times.
"""

from __future__ import annotations

import argparse
from dataclasses import asdict
import importlib.util
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parent.parent
_spec = importlib.util.spec_from_file_location("lg_protocol", ROOT / "custom_components/lg_laundry/protocol.py")
protocol = importlib.util.module_from_spec(_spec)
sys.modules["lg_protocol"] = protocol
_spec.loader.exec_module(protocol)

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("kind", choices=[protocol.WASHER, protocol.DRYER])
parser.add_argument("recording")
parser.add_argument("--bytes", action="store_true", help="also list the record bytes that changed")
args = parser.parse_args()

# Bytes that change on every frame (counters, check bytes) and would drown the rest.
NOISY = {protocol.WASHER: {19, 49}, protocol.DRYER: {19, 20}}  # washer: Wh used, check byte; dryer: drum counter
NAMES = {
    protocol.WASHER: {
        "course": protocol.WASHER_COURSES, "downloaded_course": protocol.DOWNLOADED_COURSES,
        "temperature": protocol.WASH_TEMPERATURES, "spin": protocol.SPIN_SPEEDS, "soil": protocol.SOIL_LEVELS,
        "error": protocol.WASHER_ERRORS,
    },
    protocol.DRYER: {
        "course": protocol.DRYER_COURSES, "dry_level": protocol.DRY_LEVELS, "temperature": protocol.TEMPERATURES,
        "downloaded_course": protocol.DRYER_DOWNLOADED_COURSES, "error": protocol.DRYER_ERRORS,
    },
}


def record(data: str) -> bytes | None:
    body = protocol._frame(data)
    if body is None:
        return None
    return body[12:] if args.kind == protocol.WASHER else body[-29:]


prev_line = prev_rec = None
for line in Path(args.recording).read_text().splitlines():
    row = json.loads(line)
    t = f"{row['t']:>8.1f}s"
    if "cmd" in row:
        print(t, "message", row["cmd"])
        continue
    status = protocol.decode(args.kind, row["data"])
    if status is None:
        body = protocol._frame(row["data"])
        print(t, "other frame", body[:2].hex() if body else "(bad)", len(body or b""), "bytes")
        continue
    settings = asdict(status.washer or status.dryer)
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
