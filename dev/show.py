"""Show a recording (dev/record.py, tests/recordings) as decoded status, with the record bytes that changed.

    python3 dev/show.py washer washer.jsonl                       # one line per change: state, times, settings
    python3 dev/show.py washer washer.jsonl --bytes               # also every record byte that changed (at:old>new)
    python3 dev/show.py dryer dryer.jsonl --model RV13D5JSD_D_US  # read it with this model's file
    python3 dev/show.py dryer dryer.jsonl --file mine.json        # or with one of your own

The byte numbers are the "at" of the model files. A model without a file shows the bytes only. When no message is known as a
status, the last lines say which forms of messages there were, the likeliest one first, and the "record" that a model file
needs to have the status read from it (docs/developers/protocol.md).
"""

from __future__ import annotations

import argparse
from datetime import datetime, timedelta, timezone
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
from lg_laundry.appliances import protocol  # noqa: E402
from lg_laundry.appliances.messages import Messages  # noqa: E402

parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
parser.add_argument("kind", choices=[protocol.WASHER, protocol.DRYER])
parser.add_argument("recording")
parser.add_argument("--model", help="the ThinQ model")
parser.add_argument("--file", type=Path, help="a model file")
parser.add_argument("--bytes", action="store_true", help="also list the record bytes that changed")
args = parser.parse_args()

library = appliances.Library()
model = library.add_own(args.file.read_text(encoding="utf-8-sig")).id if args.file else args.model
heard, found = Messages(), False
last_text = last = None
for line in Path(args.recording).read_text().splitlines():
    row = json.loads(line)
    t = f"{row['t']:>8.1f}s"
    if "cmd" in row:
        print(t, "message", row["cmd"])
        continue
    heard.hear(row["data"], datetime.fromtimestamp(0, timezone.utc) + timedelta(seconds=row["t"]), row["t"], 0)
    if (rec := appliances.record_for(library.find(model), args.kind, row["data"])) is None:
        body = protocol.content(row["data"])
        print(t, "other message", "{}, {} bytes".format(*protocol.form(body)) if body else "(not hex)")
        continue
    found = True
    layout = appliances.layout_for(library, args.kind, model, rec)
    status = appliances.decode(layout, rec) if layout else None
    if status is None:
        text = f"{len(rec)}-byte record {rec.hex(' ')}"
    else:
        text = f"{status.state or hex(status.code)} {status.remaining}/{status.total} min | " + " ".join(
            f"{key}={hex(r.code) if r.value is None else r.value}" for key, r in status.settings.items() if r.code
        )
    changed = ""
    if args.bytes and last is not None and len(last) == len(rec):
        changed = " ".join(f"{i}:{last[i]:02x}>{b:02x}" for i, b in enumerate(rec) if last[i] != b)
    if text != last_text or changed:
        print(t, text, ("|| " + changed) if changed else "")
    last_text, last = text, rec
if not found:
    print("\nNone of these is known as a status. The forms of messages, the likeliest first:")
    for form in heard.likely(args.kind):
        print(f"  {form.starts:<12} {form.length:>4} bytes, {form.count} times, {form.different} different. \"record\": {json.dumps(protocol.place(form.body))}")
