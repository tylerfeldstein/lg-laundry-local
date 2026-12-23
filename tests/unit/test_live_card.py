"""What the iPhone's Live Activity shows, over the recorded cycles."""

from datetime import datetime, timedelta
import json
from pathlib import Path

import pytest

from lg_laundry import appliances
from lg_laundry.appliances import Library, Status
from lg_laundry.live_card import Cycle, clock, stage_line

RECORDINGS = Path(__file__).resolve().parents[1] / "recordings"
MODELS = Library()
NOON = datetime(2026, 1, 2, 12, 0)


def cards(name: str) -> list[dict]:
    """Every card a phone would have been sent, a cycle after the other."""
    out, cycle, shown = [], None, None
    for line in (RECORDINGS / name).read_text().splitlines():
        entry = json.loads(line)
        if (found := appliances.record(entry.get("data", ""))) is None:
            continue
        kind, rec = found
        status = appliances.decode(appliances.layout_for(MODELS, kind, None, rec), rec)
        if status is None:
            continue
        now = NOON + timedelta(seconds=entry["t"])
        if status.running:
            cycle = cycle.follow(status, now) if cycle else Cycle.start(kind, status, now)
            if cycle.moved(shown):
                shown = cycle
                out.append(cycle.content(kind.title(), "US", now))
        elif cycle:
            out.append(cycle.ended(now).content(kind.title(), "US", now))
            cycle = shown = None
    return out


def dots(card: dict) -> str:
    return "".join(c for c in card["message"] if c in "●◉○")


def test_a_wash_goes_through_its_stages():
    sent = cards("washer-towels-extra-rinse.jsonl")
    assert list(dict.fromkeys(dots(c) for c in sent)) == ["◉○○", "●◉○", "●●◉", "●●●"]
    assert len(sent) < 25, "iOS holds back a card that changes often"
    bar = [c["data"]["progress"] for c in sent]
    assert bar == sorted(bar) and bar[-1] == 100, "the bar never goes back"
    assert sent[0]["title"] == "Washer done at" and sent[0]["data"]["critical_text"].endswith("PM")
    assert sent[-1]["title"] == "Washer done"


def test_a_cycle_that_only_spins_has_one_stage():
    sent = cards("washer-normal-then-spin-only.jsonl")
    assert sent[-1]["message"] == "◉ Spin"
    assert dots(sent[0]) == "◉○○"


def test_dryer():
    assert {dots(c) for c in cards("dryer-normal.jsonl")} == {"◉○"}
    assert cards("dryer-normal.jsonl")[0]["message"].split("\n")[1].split() == ["Dry", "Cool"]


def test_the_track_fits_a_small_phone():
    """Solid up to the current stage and dashed from there on. A line that is too wide would lose the names."""
    for names, solid in ((["Wash", "Rinse", "Spin"], 3), (["Dry", "Cool"], 6)):
        for now in range(len(names) + 1):
            line, labels = stage_line(names, now).split("\n")
            assert line.count("━") == solid * min(now, len(names) - 1)
            assert ("╌" in line) == (now < len(names) - 1)
            assert sum({"━": 17, "╌": 10.5}.get(c, 15.3) for c in line) <= 152
            assert labels.split() == names and labels.startswith(names[0]) and not line.startswith(" ")


def test_each_machine_has_its_color_and_done_is_green():
    data = [Cycle.start(kind, Status(state, 0, 40, 48), NOON).content(kind, "US", NOON)["data"] for kind, state in (("washer", "washing"), ("dryer", "drying"))]
    done = Cycle.start("washer", Status("spinning", 0, 4, 48), NOON).ended(NOON).content("Washer", "US", NOON)["data"]
    assert len({d["background_color"] for d in (*data, done)}) == 3
    for d in (*data, done):  # white text on it, and the bar, are easy to read (WCAG)
        assert contrast("#FFFFFF", d["background_color"]) > 10 and contrast(d["notification_icon_color"], d["background_color"]) > 6


def contrast(one: str, other: str) -> float:
    def light(color: str) -> float:
        parts = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        red, green, blue = (p / 12.92 if p <= 0.04045 else ((p + 0.055) / 1.055) ** 2.4 for p in parts)
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05
    return max(light(one), light(other)) / min(light(one), light(other))


def test_a_pause_keeps_the_stage_and_gives_no_time():
    cycle = Cycle.start("washer", Status("washing", 0, 40, 48), NOON).follow(Status("rinsing", 0, 20, 48), NOON)
    paused = cycle.follow(Status("paused", 0, 20, 48), NOON)
    card = paused.content("Washer", "US", NOON)
    assert paused.moved(cycle) and dots(card) == "●◉○"
    assert (card["title"], card["data"]["critical_text"]) == ("Washer", "Paused")


def test_it_changes_in_steps():
    cycle = Cycle.start("washer", Status("washing", 0, 40, 100), NOON)
    assert not cycle.follow(Status("washing", 0, 38, 100), NOON + timedelta(minutes=2)).moved(cycle)
    assert cycle.follow(Status("washing", 0, 35, 100), NOON + timedelta(minutes=5)).moved(cycle), "5%"
    assert cycle.follow(Status("washing", 0, 43, 100), NOON).moved(cycle), "3 minutes later"


def test_after_a_restart_it_still_has_the_stages_before():
    cycle = Cycle.start("washer", Status("spinning", 0, 5, 48), NOON, first=0)
    assert dots(cycle.content("Washer", "US", NOON)) == "●●◉"


def test_without_a_time_it_shows_only_what_it_knows():
    card = Cycle.start("washer", Status("detecting", 0, 0, 0), NOON).content("Washer", None, NOON)
    assert card["title"] == "Washer" and not {"critical_text", "progress"} & card["data"].keys()


def test_the_machine_that_finishes_first_is_in_front():
    soon, late = (Cycle.start("dryer", Status("drying", 0, left, 60), NOON).content("Dryer", "US", NOON) for left in (5, 50))
    assert soon["data"]["relevance_score"] > late["data"]["relevance_score"]


@pytest.mark.parametrize(("country", "text"), [("US", "12:05 AM"), ("DE", "00:05"), (None, "00:05")])
def test_clock(country, text):
    assert clock(datetime(2026, 1, 2, 0, 5), country) == text
