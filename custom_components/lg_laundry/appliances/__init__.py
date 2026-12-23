"""What the appliances say: their messages (protocol.py), and their status records, read with a model file (models.py).

No Home Assistant imports, so it can be tested on its own.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass, field

from .models import Layout, Library, ModelError, Reading
from .protocol import DRYER, WASHER, frame
from .settings import RUNNING, STATES

__all__ = ["DRYER", "RUNNING", "STATES", "WASHER", "Layout", "Library", "ModelError", "Reading", "Status", "decode", "layout_for", "record"]

CLASSES = {0x20: WASHER, 0x30: DRYER}
SMALLEST = 20  # shorter records aren't a status


@dataclass(frozen=True)
class Status:
    state: str | None  # one of STATES; None for a code the model file doesn't list (see `code`)
    code: int  # the raw state byte
    remaining: int  # minutes
    total: int  # minutes the cycle was set for
    settings: Mapping[str, Reading] = field(default_factory=dict)  # settings.KINDS, those this model has
    layout: Layout | None = field(default=None, compare=False)

    @property
    def running(self) -> bool:
        return self.state in RUNNING

    def value(self, key: str) -> str | int | bool | None:
        reading = self.settings.get(key)
        return None if reading is None else reading.value


def record(data: str) -> tuple[str, bytes] | None:
    """The current status record in a device_packet's `data`, without its length, and the kind of appliance it is from.

    Every LG washer and dryer sends them alike: <class> EB with one record, or <class> EC with the previous and the current
    one, each led by its length (2 bytes). Newer ones put that in an envelope: <class> 0A, 8 bytes, EB or EC, the length of
    all records, and the records, which here have a length of their own on some models only.
    """
    body = frame(data)
    if body is None or len(body) < 4 or (kind := CLASSES.get(body[0])) is None:
        return None
    if body[1] in (0xEB, 0xEC):
        count, records = body[1] - 0xEA, body[2:]
    elif body[1] == 0x0A and len(body) > 13 and body[10] in (0xEB, 0xEC):
        count, size = body[10] - 0xEA, body[11] << 8 | body[12]
        if len(body) - 13 - size not in (0, 1):  # a long frame has one more checksum byte
            return None
        records = body[13 : 13 + size]
    else:
        return None
    size, odd = divmod(len(records), count)
    if odd or size < 2:
        return None
    current = records[-size:]
    if current[0] << 8 | current[1] == size - 2:
        current = current[2:]
    elif body[1] != 0x0A:
        return None
    return (kind, current) if len(current) >= SMALLEST else None


def layout_for(library: Library, kind: str, model: str | None, rec: bytes) -> Layout | None:
    """How to read this record. The model's own file comes first."""
    layout = library.find(model)
    if layout is not None and layout.kind == kind and layout.size == len(rec):
        return layout
    return library.similar(kind, len(rec))


def decode(layout: Layout, rec: bytes) -> Status | None:
    """The status in a record, or None if it says nothing."""
    if any(all(rec[at] == value for at, value in pattern) for pattern in layout.ignore):
        return None
    state = layout.state.read(rec)
    name = state.value
    for other, conditions in layout.overrides:
        if all(rec[at] == value for at, value in conditions):
            name = other
    return Status(
        name, state.code, layout.remaining.code(rec), layout.total.code(rec) if layout.total else 0,
        {key: item.read(rec) for key, item in layout.fields.items()}, layout,
    )
