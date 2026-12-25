"""What the cards on iPhones and Android phones show, over the recorded cycles."""

from datetime import datetime, timedelta
import json
from pathlib import Path

import pytest

from lg_laundry import appliances
from lg_laundry.appliances import Library, Status
from lg_laundry.live_card import CARD, STAGES, Cycle, clock

RECORDINGS = Path(__file__).resolve().parents[1] / "recordings"
MODELS = Library()
NOON = datetime(2026, 1, 2, 12, 0)


def cards(name: str) -> list[tuple[dict, dict]]:
    """Every card that phones would have been sent, on an iPhone and on Android, a cycle after the other."""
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
                out.append(both(cycle, now, kind.title()))
        elif cycle:
            out.append(both(cycle.ended(now), now, kind.title()))
            cycle = shown = None
    return out


def both(cycle: Cycle, now: datetime = NOON, name: str = "Washer") -> tuple[dict, dict]:
    return cycle.iphone(name, "US", now), cycle.android(name, "US")


def lengths(card: dict) -> list[int]:
    return [segment["length"] for segment in card["data"]["progress_segments"]]


def test_an_iphone_shows_one_bar_and_a_countdown():
    sent = [iphone for iphone, _ in cards("washer-towels-extra-rinse.jsonl")]
    assert len(sent) < 25, "iOS holds back a card that changes often"
    bar = [c["data"]["progress"] for c in sent]
    assert bar == sorted(bar) and bar[-1] == 100, "the bar never goes back"
    assert {c["title"] for c in sent} == {"Washer"} and "progress_segments" not in sent[0]["data"]
    first, last = sent[0], sent[-1]
    assert first["message"] == f"Done at {first['data']['critical_text']}" and first["data"]["chronometer"]
    assert datetime.fromtimestamp(first["data"]["when"]).strftime("%-I:%M %p") == first["data"]["critical_text"]
    assert last["message"].startswith("Finished at") and last["data"]["critical_text"] == "Done" and "chronometer" not in last["data"]


def test_android_has_each_stage_in_the_bar():
    sent = [android for _, android in cards("washer-towels-extra-rinse.jsonl")]
    assert list(dict.fromkeys(c["title"] for c in sent)) == [f"Washer: {x}" for x in ("washing", "rinsing", "spinning", "done")]
    for card in sent:
        assert sum(lengths(card)) == card["data"]["progress_max"] == 100
        assert [s["color"] for s in card["data"]["progress_segments"]] == [color for *_, color in STAGES["washer"]]
    for stage, first in (("rinsing", 1), ("spinning", 2)):
        start = next(c for c in sent if c["title"].endswith(stage))
        assert sum(lengths(start)[:first]) == start["data"]["progress"], "a stage begins where the cycle is"


def test_the_guess_is_close_and_never_behind_the_machine():
    """The bar has the stages before they start. The machine is in the stage that the bar says, all the time."""
    for name in ("washer-towels-extra-rinse.jsonl", "washer-normal-then-spin-only.jsonl", "dryer-normal.jsonl"):
        for _, card in cards(name):
            names = [stage for stage, *_ in STAGES["dryer" if name.startswith("dryer") else "washer"]]
            if (now := card["title"].split(": ")[1]) not in names or len(lengths(card)) != len(names):
                continue
            begins = sum(lengths(card)[:names.index(now)])
            assert begins <= card["data"]["progress"] < begins + lengths(card)[names.index(now)]
    assert lengths(cards("washer-towels-extra-rinse.jsonl")[1][1])[-1] == lengths(cards("washer-towels-extra-rinse.jsonl")[-1][1])[-1], "spin"


def test_a_cycle_that_only_spins_has_one_stage():
    _, last = cards("washer-normal-then-spin-only.jsonl")[-1]
    assert last["title"] == "Washer: spinning" and lengths(last) == [100]


def test_a_stage_that_is_skipped_is_not_in_the_bar():
    cycle = Cycle.start("washer", Status("washing", 0, 30, 60), NOON).follow(Status("spinning", 0, 12, 60), NOON)
    assert lengths(cycle.android("Washer", "US")) == [80, 20]


def test_colors_are_easy_to_see():
    """WCAG: 3 for parts of a picture, 4.5 for text."""
    running = [Cycle.start(kind, Status(state, 0, 40, 48), NOON) for kind, state in (("washer", "washing"), ("dryer", "drying"))]
    looks = [c.iphone("", "US", NOON)["data"] for c in (*running, running[0].ended(NOON), running[0].follow(Status("paused", 0, 40, 48), NOON))]
    assert len({d["notification_icon_color"] for d in looks}) == 4
    assert contrast("#FFFFFF", CARD) > 15 and all(contrast(d["notification_icon_color"], CARD) > 6 for d in looks)
    for *_, color in (*STAGES["washer"], *STAGES["dryer"]):  # Android's notification follows the phone, light or dark
        assert contrast(color, "#FFFFFF") > 3 and contrast(color, "#1B1B1F") > 3, color


def contrast(one: str, other: str) -> float:
    def light(color: str) -> float:
        parts = [int(color[i:i + 2], 16) / 255 for i in (1, 3, 5)]
        red, green, blue = (p / 12.92 if p <= 0.04045 else ((p + 0.055) / 1.055) ** 2.4 for p in parts)
        return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05
    return max(light(one), light(other)) / min(light(one), light(other))


def test_a_pause_keeps_the_stage_and_gives_no_time():
    cycle = Cycle.start("washer", Status("washing", 0, 40, 48), NOON).follow(Status("rinsing", 0, 20, 48), NOON)
    paused = cycle.follow(Status("paused", 0, 20, 48), NOON)
    iphone, android = both(paused)
    assert paused.moved(cycle)
    assert (iphone["title"], iphone["message"], iphone["data"]["critical_text"]) == ("Washer", "20 min left", "Paused")
    assert (android["title"], lengths(android)) == ("Washer: paused", lengths(cycle.android("Washer", "US")))
    assert not {"chronometer", "when"} & (iphone["data"].keys() | android["data"].keys())
    later = NOON + timedelta(minutes=10)
    assert not paused.follow(Status("paused", 0, 20, 48), later).moved(paused), "a long pause sends nothing"
    assert paused.follow(Status("rinsing", 0, 20, 48), later).finish == later + timedelta(minutes=20)


def test_when_it_takes_longer_than_it_said():
    cycle = Cycle.start("washer", Status("spinning", 0, 1, 48), NOON)
    late = cycle.follow(Status("spinning", 0, 1, 48), NOON + timedelta(minutes=2))
    assert late.moved(cycle) and late.finish == cycle.finish
    for card in both(late):
        assert card["message"] == "Almost done" and not {"chronometer", "critical_text"} & card["data"].keys()


def test_it_changes_in_steps():
    cycle = Cycle.start("washer", Status("washing", 0, 40, 100), NOON)
    assert not cycle.follow(Status("washing", 0, 38, 100), NOON + timedelta(minutes=2)).moved(cycle)
    assert cycle.follow(Status("washing", 0, 35, 100), NOON + timedelta(minutes=5)).moved(cycle), "5%"
    assert cycle.follow(Status("washing", 0, 43, 100), NOON).moved(cycle), "3 minutes later"


def test_after_a_restart_it_still_has_the_stages_before():
    cycle = Cycle.start("washer", Status("spinning", 0, 5, 48), NOON, first=0)
    assert len(lengths(cycle.android("Washer", "US"))) == 3


def test_without_a_time_it_shows_only_what_it_knows():
    iphone, android = both(Cycle.start("washer", Status("detecting", 0, 0, 0), NOON))
    assert iphone["message"] == android["message"] == "Working out the time"
    assert not {"critical_text", "chronometer", "progress"} & iphone["data"].keys()
    assert android["data"]["progress"] == 0 and sum(lengths(android)) == 100


def test_the_machine_that_finishes_first_is_in_front():
    soon, late = (Cycle.start("dryer", Status("drying", 0, left, 60), NOON).iphone("Dryer", "US", NOON) for left in (5, 50))
    assert soon["data"]["relevance_score"] > late["data"]["relevance_score"]


@pytest.mark.parametrize(("country", "text"), [("US", "12:05 AM"), ("DE", "00:05"), (None, "00:05")])
def test_clock(country, text):
    assert clock(datetime(2026, 1, 2, 0, 5), country) == text
