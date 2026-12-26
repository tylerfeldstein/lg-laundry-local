"""Decode recorded cycles (tests/recordings) with appliances/ and check them against what the panel showed.

`pip install pytest cryptography aiohttp && pytest`; Home Assistant isn't needed (conftest.py).
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import json
from pathlib import Path

import pytest

from lg_laundry import appliances
from lg_laundry.appliances import protocol, settings
from lg_laundry.appliances.messages import MAX_FORMS, MAX_FRAME, Messages
from lg_laundry.appliances.models import BUILT_IN, ModelError, Reading, build, own_files, save, take_out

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


def test_own_file_keeps_how_to_ask_for_the_status(tmp_path):
    library = appliances.Library()
    built_in = library.find("BDH_D30007_US")
    assert built_in.request
    course = {"at": 5, "values": {"0x7B": "Wool"}}
    own = library.add_own(json.dumps({"models": ["BDH_D30007_US"], "extends": "BDH_D30007_US", "fields": {"course": course}}))
    assert own.own and own.request == built_in.request and library.find("BDH_D30007_US") is own
    library.load_own(tmp_path)  # where it isn't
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
        ({"fields": {"spin": {"at": 5, "values": {"0x01": "High"}, "unit": "min"}}}, "goes with numbers"),
        ({"overrides": 5}, "must be a list"),
        ({"ignore": "00"}, "must be a list"),
        ({"overrides": [{"state": [], "when": {"at": 0, "is": "0x00"}}]}, "has a state"),
        ({"record": {"at": 2}}, "starts"),
        ({"record": {"starts": "30 7", "at": 2}}, "not a byte"),
        ({"record": {"starts": "?? ??", "at": 2}}, "only"),
        ({"record": {"starts": "30 72", "at": 2, "size": 29}}, "that of the file, 30"),
        ({"record": {"starts": "30 72", "at": 2, "length": 31}}, "too short"),
        ({"samples": {}}, "must be a list"),
        ({"samples": [{"data": "01" * 29, "reads": {"state": "drying"}}]}, "30 bytes"),
        ({"samples": [{"data": "My name is not hex" + "0" * 42, "reads": {"state": "drying"}}]}, "in hex"),
        ({"samples": [{"data": "01" * 30, "reads": {}}]}, "what the machine showed"),
        ({"samples": [{"data": "01" * 30, "reads": {"state": "Drying at home"}}]}, "can't be 'Drying at home'"),
        ({"samples": [{"data": "01" * 30, "reads": {"course": "Something private"}}]}, "can't be 'Something private'"),
        ({"samples": [{"data": "01" * 30, "reads": {"owner": "x"}}]}, "'owner'"),
        ({"samples": [{"data": "01" * 30, "reads": {"wrinkle_care": 1}}]}, "'wrinkle_care'"),
        ({"samples": [{"data": "01" * 30, "reads": {"total": 5}}]}, "'total'"),
        ({"samples": [{"data": "01" * 30, "reads": {"state": "drying"}, "note": "x"}]}, "has \"data\" and \"reads\""),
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


def test_samples_of_every_file_read_back():
    """What someone saw on the machine's display when it sent a record. A file that was sent in has them, and this is its test."""
    raw = {file.name: json.loads(file.read_text()) for file in BUILT_IN.glob("*.json")}
    wrong = {name: said for name, file in raw.items() if (said := appliances.misread(LIBRARY.find(file["models"][0]), file.get("samples", [])))}
    assert not wrong


SAMPLES = [
    {"data": "010105040009" + "07" + "00" * 23, "reads": {"state": "drying", "remaining": 65, "course": "Cotton + Extra", "wrinkle_care": False}},
    {"data": "00" * 30, "reads": {"state": "off", "water_level": 0, "wrinkle_care": True}},
]


def test_samples_are_only_for_tests(tmp_path):
    layout = build({**OWN, "samples": SAMPLES}, {}.get)
    assert layout == build(OWN, {}.get), "they change nothing"
    assert appliances.misread(layout, SAMPLES) == []
    other = [{"data": SAMPLES[0]["data"], "reads": {"state": "off", "remaining": 65}}]
    assert appliances.misread(layout, other) == ["sample 1: state is 'off', but is read as 'drying'"]
    ignoring = build({**OWN, "ignore": ["01"]}, {}.get)
    assert "ignores" in appliances.misread(ignoring, SAMPLES)[0]
    # A file that extends one with samples doesn't have to fit them.
    build({"models": ["B"], "extends": "A", "fields": {"course": None}}, {"A": {**OWN, "samples": SAMPLES}}.get)
    assert not [name for name, raw in LIBRARY._raw.items() if "samples" in raw], "not kept in memory"


# A long frame that is neither of the forms that are known: no EB or EC.
def odd_form(rec: bytes, counter: int = 1) -> str:
    body = bytes([0x30, 0x0A, 0, len(rec) + 14, counter, 0, 1, 0, 0x77, 0x01]) + rec
    return (b"\xaa\xff" + body + b"\x00\xbb").hex()


def test_record_in_a_message_of_another_form():
    rec = bytes([1, 1, 5, 4, 0, 9, 7]) + bytes(23)
    data = odd_form(rec)
    assert appliances.record(data) is None
    layout = build({**OWN, "record": {"starts": "30 0A 00 2C ?? 00 01", "at": 10, "size": 30}}, {}.get, own=True)
    assert appliances.record_for(layout, protocol.DRYER, data) == rec
    assert appliances.record_for(layout, protocol.WASHER, data) is None
    assert appliances.record_for(layout, protocol.DRYER, odd_form(rec + b"\0")) is None, "another length in its first bytes"
    assert appliances.record_for(layout, protocol.DRYER, "not hex") is None
    # The usual form still counts, but not with a record of another size, which would be something else.
    usual = protocol.aabb(bytes([0x30, 0xEB, 0, 30]) + rec)
    assert appliances.record_for(layout, protocol.DRYER, usual) == appliances.record_for(None, protocol.DRYER, usual) == rec
    longer = protocol.aabb(bytes([0x30, 0xEB, 0, 31]) + rec + b"\0")
    assert appliances.record_for(layout, protocol.DRYER, longer) is None and appliances.record_for(None, protocol.DRYER, longer)
    # Several forms, and one that isn't an AABB frame at all.
    several = build({**OWN, "record": [{"starts": "99", "at": 0}, {"starts": "02 01", "at": 2, "length": 32}]}, {}.get)
    assert appliances.record_for(several, protocol.DRYER, "0201" + rec.hex()) == rec
    assert appliances.record_for(several, protocol.DRYER, "0201" + rec.hex() + "00") is None


NOW = datetime(2026, 1, 1, tzinfo=timezone.utc)


@pytest.mark.parametrize(
    ("name", "kind", "starts"),
    [
        ("washer-normal-then-spin-only.jsonl", protocol.WASHER, "20 0A 00 42"),
        ("washer-towels-extra-rinse.jsonl", protocol.WASHER, "20 0A 00 42"),
        ("dryer-normal.jsonl", protocol.DRYER, "30 EC"),
    ],
)
def test_the_status_is_found_among_the_other_messages(name, kind, starts):
    """These machines' forms are known, so it can be told whether the likeliest one is right."""
    heard = Messages()
    for line in (RECORDINGS / name).read_text().splitlines():
        if data := (row := json.loads(line)).get("data"):
            heard.hear(data, NOW + timedelta(seconds=row["t"]), row["t"], 0)
    assert heard.likely(kind)[0].starts == starts
    place = protocol.place(heard.likely(kind)[0].body)
    layout = build({**OWN, "size": place["size"], "record": place}, {}.get)
    assert layout.record[0].take(heard.likely(kind)[0].body), "what is proposed can be used as it is"


def test_an_answer_is_likelier_than_chatter():
    heard = Messages()
    for second in range(20):
        heard.hear(odd_form(bytes([second]) * 40), NOW, 100 + second, 0)  # changes every second, and isn't an answer
        if second % 5 == 0:
            heard.hear(protocol.aabb(b"\x30\x72" + bytes([second]) + bytes(30)), NOW, 100.5 + second, 100 + second)
    first, second = heard.likely(protocol.DRYER)
    assert (first.starts, first.answers, first.different) == ("30 72", 4, 4)
    assert (second.answers, second.different) == (0, 20)


def test_messages_are_kept_without_bounds_being_passed():
    heard = Messages()
    assert not heard.hear("x" * 10, NOW, 1, 0) and not heard.hear("", NOW, 1, 0) and not heard.hear("00" * MAX_FRAME, NOW, 1, 0)
    assert heard.last == 0
    for length in range(2, 2 + 2 * MAX_FORMS):
        heard.hear("30" * length, NOW, length, 0)
    assert len(heard.forms) == MAX_FORMS and len(heard.frames) == 2 * MAX_FORMS
    assert not heard.hear("30" * 101, NOW, 200, 0), "the same again"
    assert heard.last == 2 * MAX_FORMS


def test_records_are_found_in_what_was_sent_before():
    """The model file that says where the status is comes after the messages. Some machines say nothing until something changes."""
    heard, recs = Messages(), [bytes([1, 0, n]) + bytes(27) for n in range(3)]
    for n, rec in enumerate(recs):
        heard.hear(odd_form(rec, n), NOW + timedelta(seconds=n), n, 0)
    for n in range(300):  # more than are kept, and nothing of it is the status
        heard.hear(protocol.aabb(bytes([0x30, 0x72, n >> 8, n & 0xFF])), NOW + timedelta(seconds=10), 10, 0)
    assert heard.collect(None, protocol.DRYER) is None and not heard.records
    seen = heard.last
    layout = build({**OWN, "record": {"starts": "30 0A", "at": 10}}, {}.get, own=True)
    assert heard.collect(layout, protocol.DRYER) == NOW + timedelta(seconds=2)
    assert [rec for _, _, rec in heard.records] == recs[-1:]
    assert heard.last > seen, "the numbers go on, so that whoever asks for what came after gets them"
    assert heard.collect(layout, protocol.DRYER) is None, "nothing to do again"
    assert heard.collect(None, protocol.DRYER) is None and not heard.records, "the file is gone"


def test_own_file_that_no_longer_works(tmp_path):
    """After an update, or changed by hand. The machine is read with the rest of the file, or with the integration's."""
    model = "RV13D5JSD_D_US"
    files = {
        "gone": {"models": [model], "extends": "A_FILE_THAT_WAS_RENAMED", "fields": {}},
        "newer": {**OWN, "models": ["B"], "from_the_future": {}, "fields": {**OWN["fields"], "spin": {"at": 7, "bit": "0x01"}}, "samples": [1]},
        "types": {"models": ["C", 5], "kind": "dryer", "size": 30, "state": 5, "remaining": None},
    }
    for name, raw in files.items():
        (tmp_path / f"{name}.json").write_text(json.dumps(raw))
    (tmp_path / "D.json").write_text("{")
    (tmp_path / "windows.json").write_text("\ufeff" + json.dumps({**OWN, "models": ["E"]}), encoding="utf-8")
    (tmp_path / "._windows.json").write_bytes(b"\0\5\x16\7")
    (tmp_path / "latin.json").write_bytes(json.dumps({**OWN, "name": "Wäsche"}, ensure_ascii=False).encode("latin-1"))
    library = appliances.Library()
    problems = dict(library.load_own(tmp_path))
    assert set(problems) == {"gone.json", "types.json", "D.json", "latin.json"}
    assert library.find(model) is not None and not library.find(model).own and "extends" in library.broken[model]
    assert set(library.broken) == {model, "C", "D", "latin"}
    kept = library.find("B")
    assert set(kept.fields) == set(OWN["fields"]) and kept.own
    assert len(library.partly["B"]) == 3 and "from_the_future" in library.partly["B"][0], library.partly
    assert library.find("E").own
    with pytest.raises(ModelError, match="from_the_future"):  # the person who sends it can still correct it
        library.check(json.dumps(files["newer"]))
    (tmp_path / "gone.json").unlink()
    library.load_own(tmp_path)
    assert model not in library.broken and library.find("B") is kept, "nothing happens to the others"


def test_own_file_of_another_length_leaves_the_integrations_own():
    library = appliances.Library()
    library.add_own(json.dumps({**OWN, "models": ["UDV_TI4441_US"]}))
    rows = [json.loads(line) for line in (RECORDINGS / "dryer-normal.jsonl").read_text().splitlines()]
    status = read(protocol.DRYER, rows[0]["data"], "UDV_TI4441_US", library)
    assert status.state == "drying" and not status.layout.own


def test_own_setting_that_the_integration_has_a_name_for_since():
    """Someone made "Steam" a list of levels when the integration had no such setting. Now it is on or off there."""
    raw = {**OWN, "fields": {"steam": {"at": 5, "name": "Steam", "values": {"0x01": "Low", "0x02": "High"}}}}
    assert build(raw, {}.get, own=True).fields["steam"].kind == settings.TEXT
    with pytest.raises(ModelError, match="must be a flag"):
        build(raw, {}.get)


def test_saving_keeps_what_is_for_other_models(tmp_path):
    library = appliances.Library()

    def saved(raw: dict) -> dict:
        text = json.dumps(raw)
        save(tmp_path, library.check(text), text, library.base)
        assert library.load_own(tmp_path) == []
        return {f.name: json.loads(f.read_text())["models"] for f in tmp_path.iterdir()}

    assert saved({**OWN, "models": ["A", "B"], "name": "Both"}) == {"A.json": ["A", "B"]}
    assert saved({**OWN, "models": ["A"], "name": "Only A"}) == {"A.json": ["A"], "B.json": ["B"]}
    assert library.find("A").name == "Only A" and library.find("B").name == "Both"
    # One that was made by hand, and comes later in the alphabet, doesn't win at the next start.
    (tmp_path / "by-hand.json").write_text(json.dumps({**OWN, "models": ["A"], "name": "By hand"}))
    library.load_own(tmp_path)
    assert library.find("A").name == own_files(tmp_path, "A")[-1][1]["name"] == "Only A"
    with pytest.raises(ModelError, match="too big"):  # it would be refused at the next start
        saved({**OWN, "samples": SAMPLES[:1] * 1500})
    with pytest.raises(ValueError):
        saved({**OWN, "models": ["A"], "notes": "\ud800"})
    assert library.find("A").name == "Only A" and not [f for f in tmp_path.iterdir() if f.suffix != ".json"]


def test_saving_keeps_a_file_that_could_not_be_used(tmp_path):
    """The setup app can't have what is in it, so it must not be lost: a comma too many, or a status of another length."""
    library = appliances.Library()
    file, text = tmp_path / "NEW_DRYER.json", json.dumps(OWN)

    def saved(text: str) -> str | None:
        _, aside = save(tmp_path, library.check(text), text, library.base)
        assert library.load_own(tmp_path) == [] and library.find("NEW_DRYER").own, "what is kept isn't read"
        return aside and aside.name

    assert saved(text) is None and saved(json.dumps({**OWN, "name": "Another"})) is None, "one that can be used is taken over"
    by_hand = json.dumps({**OWN, "name": "Written by hand"})
    odd = [
        by_hand[:-1] + ",}",
        json.dumps({**OWN, "size": 31}),
        json.dumps({**OWN, "extends": "A_FILE_THAT_IS_GONE"}),
        json.dumps({**OWN, "fields": {"spin": {"at": 999}}}),  # the rest of it is used, and this would be gone
        json.dumps({**OWN, "name": "Wäsche"}, ensure_ascii=False).encode("latin-1"),
    ]
    for number, old in enumerate(odd, 1):
        old = old if isinstance(old, bytes) else old.encode()
        file.write_bytes(old)
        name = f"NEW_DRYER.json.old{f'-{number}' if number > 1 else ''}"
        assert saved(text) == name and (tmp_path / name).read_bytes() == old
    # A file for another model that has this one's name.
    file.write_text(json.dumps({**OWN, "models": ["B"]}))
    assert saved(text) is None and json.loads((tmp_path / "B.json").read_text())["models"] == ["B"]
    file.write_text(json.dumps({**OWN, "models": ["B", "C"]}))
    assert saved(text) == "NEW_DRYER.json.old-6", "B has a file, and C would have none"


def test_a_file_for_several_models_leaves_the_one_that_was_saved(tmp_path):
    """The setup app sends only the model it is about, and by its name that file counts, whatever the others are called."""
    library = appliances.Library()
    by_hand = json.dumps({**OWN, "models": ["DRYER_W", "NEW_DRYER"], "name": "By hand"})
    (tmp_path / "my-dryers.json").write_text(by_hand)
    text = json.dumps({**OWN, "name": "From the page"})
    assert save(tmp_path, library.check(text), text, library.base) == (tmp_path / "NEW_DRYER.json", None)
    library.load_own(tmp_path)
    assert (library.find("NEW_DRYER").name, library.find("DRYER_W").name) == ("From the page", "By hand")
    assert (tmp_path / "my-dryers.json").read_text() == by_hand


def test_what_the_user_lets_go_is_kept_next_to_it(tmp_path):
    """They were asked whether the page's file may replace theirs. It may have been corrected since, so it is kept in any case."""
    library = appliances.Library()
    theirs = json.dumps({**OWN, "name": "By hand"})
    (tmp_path / "NEW_DRYER.json").write_text(theirs)
    text = json.dumps({**OWN, "name": "From the page"})
    _, aside = save(tmp_path, library.check(text), text, library.base, True)
    assert aside == tmp_path / "NEW_DRYER.json.old" and aside.read_text() == theirs


def test_names_of_the_integrations_own_entities():
    """A file for everyone can't have them. Somebody's own setting that is called "Status" goes on working."""
    for key in ("status", "running", "progress", "total"):
        raw = {**OWN, "fields": {key: {"at": 5, "name": "Mine"}}}
        assert key in build(raw, {}.get, own=True).fields
        with pytest.raises(ModelError, match=f"{key}: the integration works that out itself"):
            build(raw, {}.get)


def test_the_setup_app_can_read_every_file():
    """Python takes NaN, and JSON.parse doesn't. One file with it would leave the setup app without any model."""

    def no(what: str):
        raise AssertionError(what)

    for file in BUILT_IN.glob("*.json"):
        json.loads(file.read_text(encoding="utf-8"), parse_constant=no)


def test_no_model_file_can_break_the_reading():
    """Anything at all in any place of a file is refused with a sentence, and never ends in another error."""
    junk = [None, True, 0, -1, 1e9, "", "0x00", "x", [], [None], {}, {"at": 0}, {"at": [], "is": {}}, [{"at": 1}], [[]]]
    whole = {
        **OWN, "total": {"at": 3}, "overrides": [{"state": "off", "when": {"at": 1, "is": "0x01"}}], "ignore": ["00"], "notes": "", "samples": SAMPLES,
        "record": {"starts": "30", "at": 1}, "extends": "RC90V9_WW", "unlisted": "all", "silent_when_off": True, "request": "00",
    }

    def places(value, path=()):
        yield path
        for key, inner in value.items() if isinstance(value, dict) else enumerate(value) if isinstance(value, list) else ():
            yield from places(inner, (*path, key))

    for path in places(whole):
        for thing in junk:
            raw = json.loads(json.dumps(whole))
            if path:
                at = raw
                for key in path[:-1]:
                    at = at[key]
                at[path[-1]] = thing
            for own in (True, False):
                for left_out in (None, []):
                    try:
                        layout = build(raw if path else thing, LIBRARY._raw.get, own, left_out)
                    except ModelError as err:
                        assert str(err)
                    else:
                        appliances.decode(layout, bytes(layout.size))


def test_unknown_phase_does_not_end_the_cycle():
    layout = build({**OWN, "state": {"at": 0, "values": {"0x00": "off", "0x01": "drying"}}}, {}.get)
    drying, unknown, over = (appliances.decode(layout, bytes([state, 0, left]) + bytes(27)) for state, left in ((1, 40), (7, 30), (7, 0)))
    assert drying.running and not unknown.running
    during = unknown.after(drying)
    assert during.running and during.state is None and during.code == 7 and unknown.after(during).running
    assert not unknown.after(None).running and not over.after(drying).running
    off = appliances.decode(layout, bytes(30))
    assert not off.after(during).running


def test_what_is_null_stays_away_through_every_file_that_is_extended():
    """A file that extends one that extends another: what it takes away doesn't come back from the last one."""
    field = {"at": 4, "values": {"0x01": "a"}}
    files = {
        "FIRST": {**OWN, "fields": {"course": field, "spin": {**field, "at": 5}}},
        "SECOND": {"models": ["B"], "extends": "FIRST", "fields": {"rinse": {**field, "at": 6}}},
    }
    layout = build({"models": ["C"], "extends": "SECOND", "fields": {"course": None, "rinse": None}}, files.get)
    assert set(layout.fields) == {"spin"}
    library = appliances.Library()
    for name, raw in library._raw.items():
        if "extends" in raw:
            fields = dict.fromkeys(build(raw, library._raw.get).fields)
            assert not build({"models": ["MINE"], "extends": name, "fields": fields}, library._raw.get).fields, name
