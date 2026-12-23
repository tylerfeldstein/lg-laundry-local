"""What the iPhone's Live Activity shows, over the recorded cycles."""

from datetime import datetime, timedelta
import json
from pathlib import Path

import pytest

from lg_laundry import appliances
from lg_laundry.appliances import Library, Status
from lg_laundry.live_card import Cycle, clock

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
