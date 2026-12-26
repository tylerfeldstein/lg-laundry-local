"""Decode recorded cycles (tests/recordings) with appliances/ and check them against what the panel showed.

`pip install pytest cryptography aiohttp && pytest`; Home Assistant isn't needed (conftest.py).
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from lg_laundry import appliances
from lg_laundry.appliances import protocol, settings
from lg_laundry.appliances.models import BUILT_IN, ModelError, Reading, build, own_files, take_out

RECORDINGS = Path(__file__).resolve().parents[1] / "recordings"
LIBRARY = appliances.Library()
OURS = {protocol.WASHER: "FATIU21019", protocol.DRYER: "UDV_TI4441_US"}


def read(kind: str, data: str, model: str | None = None, library: appliances.Library = LIBRARY) -> appliances.Status | None:
    """What the hub does with a frame."""
    found = appliances.record(data)
    if found is None or found[0] != kind:
        return None
    layout = appliances.layout_for(library, kind, model, found[1])
    return appliances.decode(layout, found[1]) if layout else None


def statuses(name: str, kind: str) -> list[appliances.Status]:
    rows = [json.loads(line) for line in (RECORDINGS / name).read_text().splitlines()]
    return [s for row in rows if (s := read(kind, row["data"], OURS[kind])) is not None]


def phases(items: list) -> list[str]:
    """The states in order, each run of repeats collapsed to one."""
    seen: list[str] = []
    for s in items:
        if not seen or seen[-1] != s.state:
            seen.append(s.state)
    return seen


def test_washer_normal_then_spin_only():
    items = statuses("washer-normal-then-spin-only.jsonl", protocol.WASHER)
    assert phases(items) == ["washing", "rinsing", "spinning", "done", "off", "spinning"]
    first = items[0]
    assert first.value("course") == "normal"
    assert first.value("wash_temperature") == "warm"
    assert first.value("turbo_wash") is True  # Normal turns TurboWash on by itself
    assert first.value("extra_rinse") == 0 and first.value("rinses_left") == 1
    assert items[-1].value("course") == "spin_only"
    assert all(s.state is not None for s in items), "every state code is known"


def test_washer_towels_with_extra_rinse():
    items = statuses("washer-towels-extra-rinse.jsonl", protocol.WASHER)
    # The blank record right after power-on is left out ("ignore" in the model file).
    assert phases(items) == ["idle", "detecting", "washing", "rinsing", "spinning", "done", "off"]
    start = next(s for s in items if s.state == "detecting")
    assert start.total == 71
    expected = {"course": "towels", "wash_temperature": "warm", "spin": "extra_high", "soil": "normal", "extra_rinse": 1}
    assert {k: start.value(k) for k in expected} == expected
    assert start.value("turbo_wash") is False and start.value("remote_start") is True
    # Rinses left counts down 4 (Towels' 3 + the extra one) to 0, one per rinse.
    left = []
    for s in items:
        if s.running and (not left or left[-1] != s.value("rinses_left")):
            left.append(s.value("rinses_left"))
    assert left == [4, 3, 2, 1, 0]


def test_dryer_drying():
    items = statuses("dryer-normal.jsonl", protocol.DRYER)
    assert items and all(s.state == "drying" for s in items)
    assert items[0].value("course") == "normal"
    assert items[0].value("time_dry") is None  # only on Time Dry
    assert all(s.remaining <= s.total for s in items)


OTHER_MODELS = json.loads((RECORDINGS / "other-models.json").read_text())


@pytest.mark.parametrize("model", OTHER_MODELS)
def test_other_models(model):
    """Real frames from anszom/rethink's tests (GPL v2), with the values its own decoder for the model reads from them."""
    layout = LIBRARY.find(model)
    for frame, state, remaining, total, values in OTHER_MODELS[model]:
        status = read(layout.kind, frame, model)
        assert (status.state, status.remaining, status.total) == (state, remaining, total)
        assert {key: reading.value for key, reading in status.settings.items()} == values


def test_model_files():
    """Every file is valid, and everything in it has a name on the screen."""
    names = json.loads((BUILT_IN.parents[1] / "translations/en.json").read_text())["entity"]
    assert set(names["sensor"]["status"]["state"]) == set(settings.STATES)
    for key, kind in settings.KINDS.items():
        assert names["sensor" if kind in (settings.TEXT, settings.NUMBER) else "binary_sensor"][key]["name"]
    seen: set[str] = set()
    for file in BUILT_IN.glob("*.json"):
        layout = LIBRARY.find(file.stem)
        assert layout.id == file.stem, "a file is named after its first model"
        assert not seen & set(layout.models)
        seen.update(layout.models)
        assert layout.request in (None, *protocol.STATUS_REQUESTS)
        for key, field in layout.fields.items():
            assert key in settings.KINDS
            if field.kind == settings.TEXT:
                assert set(field.values.values()) <= set(names["sensor"][key]["state"]), (file.name, key)


@pytest.mark.parametrize("kind", [protocol.WASHER, protocol.DRYER])
def test_rejects_garbage(kind):
    assert read(kind, "not hex") is None
    assert read(kind, "AA05BB") is None


def test_short_frame_checksum():
    frame = protocol.aabb(protocol.STATUS_REQUEST)
    assert frame.upper() == "AA0EF0ED1121010000001800B5BB"
    broken = frame[:-4] + "00BB"
    assert protocol.frame(broken) is None


# From anszom/rethink too.
WM4000HWA_RUNNING = (
    "aa6020ec002b00040d0f0f2e000000000000000038003800000000032469000000023b0400000000200000100040010000002b00040d0f0f2e00000000"
    "00000000280028000000000b0369030000023b040000000020000010004001000001bb"
)
WM4000HWA_OFF = "aa3320eb002b0000000e0000000000000000000001000000000000000169000000003b04000000000000000000000000009ebb"
RC90U2_OFF = "aa3C30EC001901021E00000700030102000000000804000000000000006B00001900000000000000000000000000000804000000010000006B0004BB"
RC90U2_READY = "aa2130eb001901021e00000700030102000000000804000000000000006b00f1bb"
RC90V9_DRYING = "AA3C30EC0019020224030007000401020000000000050000AD0100000071000019020224030007000401030000000000050000AE010000007100A5BB"
RC90V9_COOLING = "AA3C30EC00190200030300070004010400000000000500043F010000007100001902000203000700040105000000002005000444010000007100A8BB"


def test_model_without_a_file_is_read_like_a_similar_one():
    status = read(protocol.WASHER, WM4000HWA_RUNNING, "NOT_IN_A_FILE")
    assert (status.state, status.remaining, status.total) == ("washing", 40, 40)
    assert status.value("course") == "normal" and status.value("tub_clean_count") == 59
    assert read(protocol.WASHER, WM4000HWA_OFF, "NOT_IN_A_FILE").state == "off"


@pytest.mark.parametrize(
    ("frame", "expected"),
    [
        (RC90U2_OFF, ("off", 0, 0)),
        (RC90U2_READY, ("idle", 150, 0)),
        (RC90V9_DRYING, ("drying", 156, 180)),
        (RC90V9_COOLING, ("cooling", 2, 180)),
    ],
)
def test_24_inch_dryer(frame, expected):
    status = read(protocol.DRYER, frame, "NOT_IN_A_FILE")
    assert (status.state, status.remaining, status.total) == expected
    assert not status.settings, "only the state and times: other models of this size may have other codes"
    assert read(protocol.DRYER, frame, "RC90V9_WW").value("course") is not None


def test_american_24_inch_dryer():
    """Its record is that of the other 24-inch dryers, with the courses and dry levels of its own panel."""
    status = read(protocol.DRYER, RC90V9_DRYING, "RC90V9_USA")
    assert (status.state, status.remaining, status.total) == ("drying", 156, 180)
    assert status.value("course") == "normal"
    assert status.value("dry_level") is None and status.settings["dry_level"].code == 4, "its Very isn't known yet"
    assert read(protocol.DRYER, RC90V9_COOLING, "RC90V9_USA").state == "cooling"
    # Settings that nobody has seen on this model aren't shown.
    assert set(status.settings) == {"course", "dry_level", "error"}


def test_american_front_loader():
    """A made-up record: the order of the other front-loaders, two bytes later."""
    layout = LIBRARY.find("F_V7_Y___W.A__EEUS")
    rec = bytearray(layout.size)
    rec[2:8] = bytes([0x06, 0, 48, 1, 5, 0x05])
    status = appliances.decode(layout, bytes(rec))
    assert (status.state, status.remaining, status.total, status.value("course")) == ("washing", 48, 65, "bulky_large")
    for code in (0x12, 0x20):  # not named, because it isn't certain what they are
        rec[7] = code
        assert appliances.decode(layout, bytes(rec)).value("course") is None
    assert LIBRARY.similar(protocol.WASHER, 39) is None, "nothing says that others of this size are alike"


def test_other_frames_are_not_a_status():
    """The machines send many other frames all the time; only status records may lead to a message about the layout."""
    for name, kind in (
        ("washer-normal-then-spin-only.jsonl", protocol.WASHER),
        ("washer-towels-extra-rinse.jsonl", protocol.WASHER),
        ("dryer-normal.jsonl", protocol.DRYER),
    ):
        rows = [json.loads(line) for line in (RECORDINGS / name).read_text().splitlines()]
        found = [r for row in rows if "data" in row and (r := appliances.record(row["data"]))]
        assert found and {(k, len(rec)) for k, rec in found} == {(kind, LIBRARY.find(OURS[kind]).size)}


def test_unknown_record_is_found():
    rec = bytes(range(1, 31))
    assert appliances.record(protocol.aabb(bytes([0x30, 0xEB, 0, 30]) + rec)) == (protocol.DRYER, rec)
    assert appliances.record(protocol.aabb(bytes([0x30, 0xEC, 0, 30]) + bytes(30) + bytes([0, 30]) + rec)) == (protocol.DRYER, rec)
    assert read(protocol.DRYER, protocol.aabb(bytes([0x30, 0xEB, 0, 30]) + rec), "NEW") is None


OWN = {
    "models": ["NEW_DRYER"], "kind": "dryer", "size": 30, "state": {"at": 0, "values": {"0x00": "off", "0x01": "drying"}},
    "remaining": {"at": 1, "as": "h:m"},
    "fields": {
        "course": {"at": 3, "values": {"0x04": "Cotton + Extra"}},
        "water_level": {"at": 5, "name": "Water level"},
        "wrinkle_care": {"at": 6, "bit": "0x07", "inverted": True},
    },
}


def test_own_model_file(tmp_path):
    library = appliances.Library()
    (tmp_path / "a.json").write_text(json.dumps(OWN))
    (tmp_path / "b.json").write_text("{")
    (tmp_path / "c.json").write_text(json.dumps({"models": ["RV13D5JSD_D_US"], "extends": "RV13D5JSD_D_US", "fields": {"course": None}}))
    problems = library.load_own(tmp_path)
    assert [name for name, _ in problems] == ["b.json"]
    rec = bytes([1, 1, 5, 4, 0, 9, 7]) + bytes(23)
    status = read(protocol.DRYER, protocol.aabb(bytes([0x30, 0xEB, 0, 30]) + rec), "NEW_DRYER", library)
    assert (status.state, status.remaining, status.total) == ("drying", 65, 0)
    assert {k: r.value for k, r in status.settings.items()} == {"course": "Cotton + Extra", "water_level": 9, "wrinkle_care": False}
    own = library.find("RV13D5JSD_D_US")  # the user's file wins, and keeps what it doesn't change
    assert own.own and "course" not in own.fields and "dry_level" in own.fields


def test_own_file_keeps_how_to_ask_for_the_status():
    library = appliances.Library()
    built_in = library.find("BDH_D30007_US")
    assert built_in.request
    course = {"at": 5, "values": {"0x7B": "Wool"}}
    own = library.add_own(json.dumps({"models": ["BDH_D30007_US"], "extends": "BDH_D30007_US", "fields": {"course": course}}))
    assert own.own and own.request == built_in.request and library.find("BDH_D30007_US") is own
    library.forget_own("BDH_D30007_US")
    assert library.find("BDH_D30007_US") is built_in


def test_names_are_taken_back(tmp_path):
    assert own_files(tmp_path / "nothing", "A") == []
    for name, models in {"one": ["A"], "two": ["A", "B"], "other": ["C"]}.items():
        (tmp_path / f"{name}.json").write_text(json.dumps({**OWN, "models": models}))
    (tmp_path / "broken.json").write_text("{")
    (tmp_path / "list.json").write_text("[]")
    found = own_files(tmp_path, "A")
    assert [file.name for file, _ in found] == ["one.json", "two.json"]
    take_out(found, "A")
    assert sorted(f.name for f in tmp_path.iterdir()) == ["broken.json", "list.json", "other.json", "two.json"]
    assert json.loads((tmp_path / "two.json").read_text()) == {**OWN, "models": ["B"]}  # for another model too, so it stays


@pytest.mark.parametrize(
    ("change", "reason"),
    [
        ({"models": ["../../secrets"]}, "not a ThinQ model"),
        ({"models": []}, "ThinQ model"),
        ({"kind": "oven"}, "washer or dryer"),
        ({"size": 100000}, "size"),
        ({"size": 2.5}, "size"),
        ({"request": "F024"}, "come with the integration"),
        ({"state": {"at": 40, "values": {"0x00": "off"}}}, "0 to 29"),
        ({"state": {"at": True, "values": {"0x00": "off"}}}, "0 to 29"),
        ({"state": {"at": 0, "values": {"0x00": "flying"}}}, "not one of"),
        ({"remaining": {"at": 29, "as": "h:m"}}, "0 to 28"),
        ({"fields": {"water_level": {"at": 5}}}, "needs a \"name\""),
        ({"fields": {"course": {"at": 5, "bit": "0x01"}}}, "must be a text"),
        ({"fields": {"steam": {"at": 5, "bit": "0x00"}}}, "mask is 0"),
        ({"fields": {"error": {"at": 5, "bit": "0x01"}}}, "error codes"),
        ({"extends": "NOTHING"}, "extends"),
        ({"surprise": 1}, "unknown surprise"),
    ],
)
def test_bad_model_files_say_why(change, reason):
    with pytest.raises(ModelError, match=reason):
        build({**OWN, **change}, {}.get, own=True)


def test_identity():
    msg = {"kind": "RC90V9_USA", "data": {"appInfo": {"DeviceType": 202}}}
    assert protocol.identity(msg)[:2] == ("RC90V9_USA", "202")
    assert protocol.identity({"data": None}) == (None, None, {})


def test_every_value_in_the_recordings_is_known_or_unset():
    library = appliances.Library()
    recorded = json.loads((RECORDINGS / "other-models.json").read_text())
    odd = set()
    for model, rows in recorded.items():
        kind = library.find(model).kind
        for data, *_ in rows:
            _, rec = appliances.record(data)
            layout = appliances.layout_for(library, kind, model, rec)
            for key, reading in appliances.decode(layout, rec).settings.items():
                field = layout.fields[key]
                if reading.value is None and field.kind == settings.TEXT and not reading.unset(key):
                    odd.add((model, key, reading.code))
    assert not odd


def test_unset_is_not_an_unknown_value():
    assert Reading(0xFF, None).unset("spin")
    assert Reading(0, None).unset("course")
    assert not Reading(0, None).unset("spin")
    assert not Reading(0, "drum_care").unset("course")
    assert not Reading(0x7E, None).unset("course")
