"""What the iPhone's Live Activity shows for a running washer or dryer. No Home Assistant imports, so it is easy to test.

    [icon]  Washer done at        6:49 PM
            ●━━━◉╌╌╌╌╌○
            Wash  Rinse  Spin
    ################-------------

Home Assistant's app draws the card: a title, a value at the right (also in the Dynamic Island), two lines of text in one
color, one bar, and the color behind it all. The stages are checkpoints on a track: solid up to where the machine is, dashed
from there on. With its running countdown (`chronometer`) it hides the text, so the card gives the time of day instead: that also
stays right between updates.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from datetime import datetime, timedelta

from .appliances import Status, protocol

STAGES = {
    protocol.WASHER: (
        ("Wash", {"detecting", "filling", "detergent", "pre_wash", "washing"}),
        ("Rinse", {"rinsing", "rinse_hold"}),
        ("Spin", {"spinning"}),
    ),
    protocol.DRYER: (("Dry", {"drying"}), ("Cool", {"cooling"})),
}
PAUSED = {"paused", "door_open_pause"}
DONE = {"done", "wrinkle_care"}
ICON = {protocol.WASHER: "mdi:washing-machine", protocol.DRYER: "mdi:tumble-dryer"}
# The icon and the bar, and the card behind them. The app writes in white on a dark card, so it reads well on any wallpaper.
COLOR = {protocol.WASHER: ("#5AC8FA", "#0C2D48"), protocol.DRYER: ("#FFB25B", "#432408")}
GREEN = ("#4ADE80", "#0F3A24")
TWELVE_HOURS = {"AU", "BD", "CA", "CO", "EG", "IN", "MY", "NZ", "PH", "PK", "SA", "US"}

# Widths in the iPhone's body font (17 pt), to put each name under its dot. They grow together with a larger text size.
_NAME = {"Wash": 42.2, "Rinse": 41.7, "Spin": 33.6, "Dry": 26.8, "Cool": 34.8}
_DOT, _LINE, _DASH = 15.3, 17.0, 10.5
_TRACK = 6 * _LINE  # from the first checkpoint to the last; a longer one doesn't fit on a small iPhone
_SPACES = (("\u2003", 16.5), ("\u2002", 8.0), ("\u00a0", 4.3), ("\u2009", 1.9), ("\u200a", 0.7))


def clock(when: datetime, country: str | None) -> str:
    return f"{when.hour % 12 or 12}:{when:%M} {'AM' if when.hour < 12 else 'PM'}" if country in TWELVE_HOURS else f"{when:%H:%M}"


def _space(width: float) -> str:
    out = ""
    for char, size in _SPACES:
        while width >= size - 0.3:
            out += char
            width -= size
    return out


def stage_line(names: list[str], now: int) -> str:
    """A checkpoint for each stage on a track, over its name. `now` is the current one; len(names) when all are done."""
    dots = ["●" if i < now else "◉" if i == now else "○" for i in range(len(names))]
    if len(names) == 1:
        return f"{dots[0]} {names[0]}"
    way = _TRACK / (len(names) - 1)  # between two of them
    solid, dashed = "━" * round(way / _LINE), "╌" * round(way / _DASH)
    line = dots[0] + "".join((solid if i < now else dashed) + dot for i, dot in enumerate(dots[1:]))
    # The first name starts with the track and the last one ends with it, so that nothing is wider; the others are centered.
    labels, end = names[0], _NAME[names[0]]
    for i, name in enumerate(names[1:], 1):
        at = sum(len(solid) * _LINE if j < now else len(dashed) * _DASH for j in range(i)) + i * _DOT
        at += (_DOT - _NAME[name]) / (1 if i == len(names) - 1 else 2)
        labels += _space(at - end) + name
        end = max(at, end) + _NAME[name]
    return f"{line}\n{labels}"


@dataclass(frozen=True)
class Cycle:
    """One cycle as the card follows it, from its start to its end."""

    kind: str  # washer or dryer
    first: int  # the stage it started with: a cycle that only spins has no Wash and Rinse
    stage: int
    state: str
    remaining: int | None = None
    finish: datetime | None = None
    progress: int | None = None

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
            if status.remaining != self.remaining:
                finish = now.replace(second=0, microsecond=0) + timedelta(minutes=status.remaining) if status.remaining else None
                new = replace(new, remaining=status.remaining, finish=finish)
            if status.total and status.remaining:
                share = round(100 * (status.total - status.remaining) / status.total)
                new = replace(new, progress=max(self.progress or 0, min(99, max(0, share))))
        return new

    def ended(self, now: datetime) -> Cycle:
        return replace(self, state="done", finish=now, progress=100)

    def moved(self, shown: Cycle | None) -> bool:
        """Whether the card should change. iOS slows down cards that change often: so at each stage, and in steps."""
        if shown is None or (self.stage, self.first, self.held) != (shown.stage, shown.first, shown.held):
            return True
        if (self.finish is None) != (shown.finish is None) or (self.progress is None) != (shown.progress is None):
            return True
        return bool(
            (self.finish and abs(self.finish - shown.finish) >= timedelta(minutes=3))
            or (self.progress is not None and self.progress - shown.progress >= 5)
        )

    @property
    def held(self) -> str | None:
        """Why there is no finish time to give."""
        return "Paused" if self.state in PAUSED else "Error" if self.state == "error" else None

    def content(self, name: str, country: str | None, now: datetime) -> dict:
        """Title, message and data of the notification."""
        names = [stage for stage, _ in STAGES[self.kind]][self.first:]
        done = self.state in DONE
        value = self.held or (clock(self.finish, country) if self.finish else None)
        title = name
        if done:
            title = f"{name} done"
        elif value and not self.held and len(name) <= 10:  # a longer name needs the room
            title = f"{name} done at"
        # With both machines running, the one that finishes first gets the Dynamic Island.
        left = (self.finish - now).total_seconds() / 60 if self.finish and not self.held else 240
        color, background = GREEN if done else COLOR[self.kind]
        data = {
            "notification_icon": ICON[self.kind],
            "notification_icon_color": color,
            "background_color": background,
            "relevance_score": round(1 - min(240, max(0, left)) / 300, 2),
        }
        if value:
            data["critical_text"] = value
        if self.progress is not None:
            data |= {"progress": self.progress, "progress_max": 100}
        return {"title": title, "message": stage_line(names, len(names) if done else self.stage - self.first), "data": data}


def _stage(kind: str, state: str | None) -> int | None:
    return next((i for i, (_, states) in enumerate(STAGES[kind]) if state in states), None)
