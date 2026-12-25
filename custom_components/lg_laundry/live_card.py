"""What a phone shows for a running washer or dryer. No Home Assistant imports, so it is easy to test.

An iPhone's Live Activity has one bar for the whole cycle:

    [icon]  Washer                6:42 PM
            41:58
    ################-----------------

Android's Live Update has the stages in the bar, each in its own color, with the machine's icon where the cycle is now:

    Washer: rinsing
    Done at 6:42 PM
    ========= =====(o)------- -----  (v)

The countdown runs on the phone, so it moves between updates. The Home Assistant app draws both cards, and it can't divide the bar
on iOS.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from itertools import pairwise

from .appliances import Status, protocol

# The stages, what the title says in each, and their colors in Android's bar: easy to see on a light and on a dark notification.
STAGES = {
    protocol.WASHER: (
        ("washing", {"detecting", "filling", "detergent", "pre_wash", "washing"}, "#2F80ED"),
        ("rinsing", {"rinsing", "rinse_hold"}, "#0E938A"),
        ("spinning", {"spinning"}, "#8E5CF0"),
    ),
    protocol.DRYER: (("drying", {"drying"}, "#DB6A00"), ("cooling", {"cooling"}, "#2F80ED")),
}
# The machines say how long the cycle takes, but not its stages. Until a stage starts, the bar has it where it usually starts:
# the last one that many minutes before the end, and rinsing after this share of the cycle.
LAST_STAGE = {protocol.WASHER: 12, protocol.DRYER: 6}
RINSE_AT = 40
SMALLEST = 4  # percent, so that a stage can be seen

PAUSED = {"paused", "door_open_pause"}
DONE = {"done", "wrinkle_care"}
ICON = {protocol.WASHER: "mdi:washing-machine", protocol.DRYER: "mdi:tumble-dryer"}
# On the iPhone: the icon and the bar, on a card that is dark on any wallpaper.
COLOR = {protocol.WASHER: "#64D2FF", protocol.DRYER: "#FF9F0A"}
GREEN, GREY, CARD = "#30D158", "#98A2AE", "#101418"
DONE_GREEN = "#1E8E3E"  # on Android, where the notification may also be light
TWELVE_HOURS = {"AU", "BD", "CA", "CO", "EG", "IN", "MY", "NZ", "PH", "PK", "SA", "US"}


def clock(when: datetime, country: str | None) -> str:
    return f"{when.hour % 12 or 12}:{when:%M} {'AM' if when.hour < 12 else 'PM'}" if country in TWELVE_HOURS else f"{when:%H:%M}"


@dataclass(frozen=True)
class Cycle:
    """One cycle as the card follows it, from its start to its end."""

    kind: str  # washer or dryer
    first: int  # the stage it started with: a cycle that only spins doesn't wash and rinse
    stage: int
    state: str
    remaining: int | None = None
    total: int | None = None
    finish: datetime | None = None
    late: bool = False  # it takes longer than it said
    progress: int | None = None
    began: tuple[tuple[int, int], ...] = ()  # the stages that started while it was followed, and how far along the cycle was

    @classmethod
    def start(cls, kind: str, status: Status, now: datetime, first: int | None = None) -> Cycle:
        stage = _stage(kind, status.state)
        stage = (first or 0) if stage is None else stage
        return cls(kind, stage if first is None else first, stage, status.state).follow(status, now)

    def follow(self, status: Status, now: datetime) -> Cycle:
        """The cycle after a report. Paused, it stays at its stage; the bar never goes back when the machine adds time."""
        stage = _stage(self.kind, status.state)
        new = replace(self, state=status.state, stage=self.stage if stage is None else stage)
        new = replace(new, first=min(new.first, new.stage))
        if status.running:
            if status.remaining != self.remaining or self.held:
                finish = now.replace(second=0, microsecond=0) + timedelta(minutes=status.remaining) if status.remaining else None
                new = replace(new, remaining=status.remaining, finish=finish)
            new = replace(new, late=new.finish is not None and new.finish <= now)
            if status.total and status.remaining:
                share = round(100 * (status.total - status.remaining) / status.total)
                new = replace(new, total=status.total, progress=max(self.progress or 0, min(99, max(0, share))))
        if new.stage > self.stage:
            new = replace(new, began=(*self.began, *((i, new.progress or 0) for i in range(self.stage + 1, new.stage + 1))))
        return new

    def ended(self, now: datetime) -> Cycle:
        return replace(self, state="done", finish=now, late=False, progress=100)

    def moved(self, shown: Cycle | None) -> bool:
        """Whether the card should change. iOS slows down cards that change often: so at each stage, and in steps."""
        if shown is None or (self.stage, self.first, self.held, self.late) != (shown.stage, shown.first, shown.held, shown.late):
            return True
        if (self.finish is None) != (shown.finish is None) or (self.progress is None) != (shown.progress is None):
            return True
        return bool(
            (self.finish and not self.held and abs(self.finish - shown.finish) >= timedelta(minutes=3))
            or (self.progress is not None and self.progress - shown.progress >= 5)
        )

    @property
    def held(self) -> str | None:
        """Why there is no finish time to give."""
        return "Paused" if self.state in PAUSED else "Error" if self.state == "error" else None

    def _message(self, country: str | None) -> str:
        if self.state in DONE:
            return f"Finished at {clock(self.finish, country)}"
        if self.held == "Error":
            return "Check the machine"
        if self.held:
            return f"{self.remaining} min left" if self.remaining else "It continues when you start it again"
        if self.late:
            return "Almost done"
        return f"Done at {clock(self.finish, country)}" if self.finish else "Working out the time"

    def _time(self, country: str | None) -> dict:
        """The countdown and the time of day it ends, or why there is none."""
        if self.state in DONE or self.held or self.late or not self.finish:
            return {"critical_text": self.held} if self.held else {}
        return {"chronometer": True, "when": int(self.finish.timestamp()), "critical_text": clock(self.finish, country)}

    def iphone(self, name: str, country: str | None, now: datetime) -> dict:
        """Title, message and data of the Live Activity. With a countdown, the message is only in the open Dynamic Island."""
        done = self.state in DONE
        # With both machines running, the one that finishes first gets the Dynamic Island.
        left = (self.finish - now).total_seconds() / 60 if self.finish and not self.held else 240
        data = {
            "notification_icon": ICON[self.kind],
            "notification_icon_color": GREEN if done else GREY if self.held else COLOR[self.kind],
            "background_color": CARD,
            "relevance_score": round(1 - min(240, max(0, left)) / 300, 2),
            **({"critical_text": "Done"} if done else self._time(country)),
        }
        if self.progress is not None:
            data |= {"progress": self.progress, "progress_max": 100}
        return {"title": name, "message": self._message(country), "data": data}

    def android(self, name: str, country: str | None) -> dict:
        """Title, message and data of the Live Update. Before Android 16 it is a notification with a plain bar."""
        done = self.state in DONE
        stage, _, color = STAGES[self.kind][self.stage]
        what = "done" if done else (self.held or stage).lower()
        data = {
            "notification_icon": ICON[self.kind],
            "notification_icon_color": DONE_GREEN if done else color,
            "progress": self.progress or 0,
            "progress_max": 100,
            "progress_segments": self.segments(),
            "progress_tracker_icon": ICON[self.kind],
            "progress_tracker_color": "#FFFFFF",
            "progress_end_icon": "mdi:check-circle",
            "progress_end_color": DONE_GREEN,
            **self._time(country),
        }
        return {"title": f"{name}: {what}", "message": self._message(country), "data": data}

    def segments(self) -> list[dict]:
        """The stages of this cycle in Android's bar, which is 100 long."""
        stages = STAGES[self.kind]
        starts = [0, *(self._begins(i) for i in range(self.first + 1, len(stages))), 100]
        for i in range(1, len(starts)):  # one after the other, whatever was estimated
            starts[i] = max(starts[i], starts[i - 1])
        return [
            {"length": end - start, "color": color}
            for (_, _, color), (start, end) in zip(stages[self.first:], pairwise(starts), strict=True) if end > start
        ]

    def _begins(self, stage: int) -> int:
        """Where in the bar a stage begins: where it did, or where it probably will."""
        if (known := dict(self.began).get(stage)) is not None:
            return known
        last = len(STAGES[self.kind]) - 1
        end = 100 - round(100 * LAST_STAGE[self.kind] / self.total) if self.total else 80
        end = min(100 - SMALLEST, max(50, end))
        usual = end if stage == last else min(RINSE_AT, end - SMALLEST)
        progress = self.progress or 0
        if stage <= self.stage:  # it began before Home Assistant was restarted
            return min(usual, progress)
        return min(100 - SMALLEST * (last - stage + 1), max(usual, progress + SMALLEST * (stage - self.stage)))


def _stage(kind: str, state: str | None) -> int | None:
    return next((i for i, (_, states, _) in enumerate(STAGES[kind]) if state in states), None)
