"""What one appliance has sent: its latest messages of every form, and the status records found in them.

Most messages of these machines aren't their status. For a machine whose status nobody has seen yet, `likely` puts the
forms of messages in the order in which they are worth looking at.
"""

from __future__ import annotations

from collections import deque
from dataclasses import dataclass
from datetime import datetime
from typing import NamedTuple

from . import CLASSES, SMALLEST, Layout, record_for
from .protocol import content, form

ANSWER = 2.0  # a message this many seconds after a request is an answer to it
MAX_FORMS = 50
MAX_FRAME = 8192  # characters of hex; longer messages aren't kept


class Frame(NamedTuple):
    number: int  # frames and records are counted together, from 1
    at: datetime
    data: str
    body: bytes  # protocol.content
    starts: str  # protocol.form


@dataclass(eq=False)
class Form:
    """The messages that start alike and have the same length (protocol.form)."""

    starts: str
    length: int
    count: int = 0
    different: int = 0
    answers: int = 0  # requests for the status after which one of them came
    asked_at: float = 0.0  # the latest of those
    clock: float = 0.0  # time.monotonic() of the latest
    at: datetime | None = None  # the latest different one
    data: str = ""
    body: bytes = b""


class Messages:
    def __init__(self) -> None:
        self.frames: deque[Frame] = deque(maxlen=200)  # the latest different ones
        self.forms: dict[tuple[str, int], Form] = {}  # the one that was heard last is the last
        self.records: deque[tuple[int, datetime, bytes]] = deque(maxlen=500)
        self.number = 0  # of the latest frame or record
        self._places: tuple | None = None  # where the records come from; None before anybody looked for them

    @property
    def last(self) -> int:
        """The number to go on from."""
        return self.records[-1][0] if self.records else self.frames[-1].number if self.frames else 0

    def hear(self, data: str, at: datetime, clock: float, asked_at: float) -> bool:
        """Keep a message, whatever it is. Says whether it is another one than the latest of its form."""
        if len(data) > MAX_FRAME or (body := content(data)) is None:
            return False
        key = form(body)
        # Taken out and put back, so that the form that wasn't heard for the longest time is the first to go.
        this = self.forms[key] = self.forms.pop(key, None) or Form(*key)
        if len(self.forms) > MAX_FORMS:
            del self.forms[next(iter(self.forms))]
        this.count, this.clock = this.count + 1, clock
        if asked_at and this.asked_at != asked_at and 0 <= clock - asked_at < ANSWER:
            this.answers, this.asked_at = this.answers + 1, asked_at
        if this.data == data:
            return False
        this.data, this.body, this.at, this.different = data, body, at, this.different + 1
        self.number += 1
        self.frames.append(Frame(self.number, at, data, body, this.starts))
        return True

    def keep(self, rec: bytes, at: datetime) -> None:
        if not self.records or self.records[-1][2] != rec:
            self.number += 1
            self.records.append((self.number, at, rec))

    def forget_records(self) -> None:
        """They are looked for again at the next `collect`."""
        self.records.clear()
        self._places = None

    def collect(self, layout: Layout | None, kind: str) -> datetime | None:
        """Look for the status in what was sent before, unless that was done with the same places in mind. Returns when the
        latest one was sent."""
        places = layout.record if layout else ()
        if places == self._places:
            return None
        self._places = places
        self.records.clear()
        # The latest of a form may be older than all of the frames, for a machine that reports only changes.
        kept = {(f.at, f.data) for f in self.frames} | {(f.at, f.data) for f in self.forms.values()}
        latest = None
        for at, data in sorted(kept):
            if (rec := record_for(layout, kind, data)) is not None:
                self.keep(rec, at)
                latest = at
        return latest

    def likely(self, kind: str) -> list[Form]:
        """The forms of messages, the one that looks most like the status first. The others are of another class, short, always
        the same, or rare; and only the status answers a request for it."""
        return sorted(
            self.forms.values(),
            key=lambda f: (
                CLASSES.get(f.body[0]) == kind, len(f.body) >= SMALLEST, f.different > 1, min(f.answers, 3) * 10 + min(f.different, 100), f.count,
            ),
            reverse=True,
        )
