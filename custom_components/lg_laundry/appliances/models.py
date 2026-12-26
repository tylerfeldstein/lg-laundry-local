"""Model files: which byte of an appliance's status record means what, one JSON file per model.

The ones in models/ come with the integration. Your own go in <config>/lg_laundry_models/ and win over them; the
decoding tool (setup-tool, docs/other-models.md) writes one for you. The format is in docs/developers/model-files.md.
"""

from __future__ import annotations

from dataclasses import dataclass, field, replace
import json
import os
from pathlib import Path
import re
import shutil
import tempfile

from .settings import ERROR, FIXED, FLAG, KINDS, NUMBER, STATES, TEXT

BUILT_IN = Path(__file__).parent / "models"
MAX_FILE = 256 * 1024
_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
_KEY = re.compile(r"[a-z][a-z0-9_]{0,39}")
_CODE = re.compile(r"0x[0-9A-Fa-f]{2}")
NUMBERS = {"number": 1, "signed": 1, "be16": 2, "le16": 2, "h:m": 2}
UNITS = ("min", "Wh")
_TOP = {
    "models", "name", "kind", "extends", "size", "source", "notes", "request", "silent_when_off", "unlisted", "state",
    "overrides", "ignore", "remaining", "total", "fields", "record", "samples",
}
MAX_SAMPLES = 2000


class ModelError(ValueError):
    """A model file that can't be used; the text says why, for the person who made it."""


@dataclass(frozen=True)
class Reading:
    code: int  # the raw value
    value: str | int | bool | None  # None: a code the model file doesn't list

    def unset(self, key: str) -> bool:
        """Nothing is set, which isn't a code to report: 0xFF where the course doesn't use the setting, course 0 where none
        is chosen."""
        return self.value is None and (self.code == 0xFF or (key == "course" and self.code == 0))


@dataclass(frozen=True)
class Field:
    """Where a value is in the record, and how to read it."""

    kind: str  # settings.TEXT...
    at: int
    how: str = "number"  # NUMBERS
    mask: int = 0xFF  # for one byte: the bits that count, moved down to the right
    values: dict[int, str | int] | None = None
    first: int | None = None  # a byte that wins when it holds one of the values (a downloaded course)
    flag_not: int | None = None  # on unless the value is this one
    inverted: bool = False
    when: tuple[tuple[int, int], ...] = ()  # (byte, value): only while all of these hold
    name: str | None = None  # for a setting that isn't in settings.KINDS
    unit: str | None = None

    def code(self, rec: bytes) -> int:
        first = rec[self.at]
        if self.first is not None and rec[self.first] and rec[self.first] in (self.values or {}):
            return rec[self.first]
        if self.how == "be16":
            return first << 8 | rec[self.at + 1]
        if self.how == "le16":
            return first | rec[self.at + 1] << 8
        if self.how == "h:m":
            return first * 60 + rec[self.at + 1]
        if self.how == "signed":
            return first - 256 if first > 127 else first
        shift = (self.mask & -self.mask).bit_length() - 1
        return (first & self.mask) >> shift

    def read(self, rec: bytes) -> Reading:
        code = self.code(rec)
        if any(rec[at] != value for at, value in self.when):
            return Reading(code, None)
        if self.kind == FLAG:
            on = code != 0 if self.flag_not is None else code != self.flag_not
            return Reading(code, on != self.inverted)
        if self.values is not None:
            return Reading(code, self.values.get(code))
        return Reading(code, code)


@dataclass(frozen=True)
class Place:
    """Where the status record is in a message that isn't one of the forms the integration knows (appliances.record)."""

    starts: tuple[tuple[int, int], ...]  # (byte, value) of the content (protocol.content)
    at: int
    size: int
    length: int | None = None  # of the whole content, to tell it from others that start alike

    def take(self, body: bytes) -> bytes | None:
        if len(body) < self.at + self.size or self.length not in (None, len(body)):
            return None
        if any(at >= len(body) or body[at] != value for at, value in self.starts):
            return None
        return body[self.at : self.at + self.size]


@dataclass(frozen=True)
class Layout:
    """How to read one model's status record."""

    id: str  # the first of its ThinQ models
    models: tuple[str, ...]
    kind: str  # washer or dryer
    name: str
    size: int  # bytes in a record, without its length
    state: Field
    remaining: Field
    total: Field | None
    fields: dict[str, Field]
    overrides: tuple[tuple[str, tuple[tuple[int, int], ...]], ...] = ()  # a state that several bytes tell together
    ignore: tuple[tuple[tuple[int, int], ...], ...] = ()  # records that say nothing: all these (byte, value) hold
    request: bytes | None = None  # what to ask for the status with, if not protocol.STATUS_REQUESTS[0]
    silent_when_off: bool = False
    unlisted: str | None = None  # "all" or "state": what to read with it for models without a file, by record size
    record: tuple[Place, ...] = ()
    own: bool = field(default=False, compare=False)  # the user's file

    def state_only(self) -> Layout:
        return replace(self, fields={})


def _need(ok: object, text: str) -> None:
    if not ok:
        raise ModelError(text)


def _byte(value: object, what: str) -> int:
    _need(isinstance(value, str) and _CODE.fullmatch(value), f"{what}: {value!r} is not a byte like 0x1F")
    return int(value, 16)


def _text(value: object, what: str, longest: int = 80) -> str:
    _need(isinstance(value, str) and value.strip() and len(value) <= longest and value.isprintable(), f"{what} must be a short text")
    return value


def _conditions(raw: object, size: int, what: str) -> tuple[tuple[int, int], ...]:
    raw = [raw] if isinstance(raw, dict) else raw
    _need(isinstance(raw, list) and raw, f"{what} must be a list of conditions like {{\"at\": 5, \"is\": \"0x12\"}}")
    out = []
    for item in raw:
        _need(isinstance(item, dict) and set(item) == {"at", "is"}, f"{what}: a condition has \"at\" and \"is\"")
        out.append((_offset(item["at"], 1, size, what), _byte(item["is"], what)))
    return tuple(out)


def _offset(at: object, width: int, size: int, what: str) -> int:
    _need(type(at) is int and 0 <= at <= size - width, f"{what}: \"at\" must be a byte of the record, 0 to {size - width}")
    return at


def _field(key: str, raw: object, size: int, kind: str | None = None, own: bool = False) -> Field:
    _need(isinstance(raw, dict), f"{key} must be an object")
    extra = set(raw) - {"at", "first", "as", "mask", "values", "bit", "not", "inverted", "when", "name", "unit"}
    _need(not extra, f"{key}: unknown {', '.join(sorted(extra))}")
    ways = {"bit", "not"} & raw.keys()
    _need(len(ways) < 2 and not (ways and raw.keys() & {"as", "mask", "values", "first", "unit"}), f"{key}: use one of bit, not, values, as")
    how = raw.get("as", "number")
    _need(isinstance(how, str) and how in NUMBERS, f"{key}: \"as\" must be one of {', '.join(NUMBERS)}")
    at = _offset(raw.get("at"), NUMBERS[how], size, key)
    values = None
    if "values" in raw:
        _need(isinstance(raw["values"], dict) and raw["values"], f"{key}: \"values\" must list codes")
        values = {}
        for code, value in raw["values"].items():
            _need(type(value) is int or isinstance(value, str), f"{key} {code}: the value must be a text or a number")
            values[_byte(code, key)] = value if type(value) is int else _text(value, f"{key} {code}")
        numbers = {type(v) is int for v in values.values()}
        _need(len(numbers) == 1, f"{key}: the values must be all texts or all numbers")
    _need("first" not in raw or values, f"{key}: \"first\" goes with \"values\"")
    mask = _byte(raw["mask"], key) if "mask" in raw else _byte(raw["bit"], key) if "bit" in raw else 0xFF
    _need(mask, f"{key}: the mask is 0")
    _need(mask == 0xFF or how == "number", f"{key}: a mask goes with one byte only")
    if kind is None:
        found = FLAG if ways else TEXT if values and isinstance(next(iter(values.values())), str) else NUMBER
        kind = KINDS.get(key)
        if kind is None:
            _need(_KEY.fullmatch(key), f"{key!r} is not a setting's name: small letters, digits and _")
            _need("name" in raw, f"{key} is not a setting this version knows, so it needs a \"name\"")
            kind = found
        else:
            fits = found == TEXT or (found == NUMBER and not values) if kind == ERROR else found == kind
            if not fits and own and "name" in raw:
                kind = found  # the user's own setting, from before the integration had one with this key
            else:
                _need(fits, f"{key} must list the error codes" if kind == ERROR else f"{key} must be a {kind}, but is described as a {found}")
    _need(type(raw.get("inverted", False)) is bool, f"{key}: \"inverted\" is true or false")
    _need(raw.get("unit", UNITS[0]) in UNITS, f"{key}: \"unit\" must be one of {', '.join(UNITS)}")
    _need("unit" not in raw or kind == NUMBER, f"{key}: \"unit\" goes with numbers")
    flag_not = raw.get("not")
    _need(flag_not is None or (type(flag_not) is int and 0 <= flag_not <= 255), f"{key}: \"not\" is a number, 0 to 255")
    return Field(
        kind, at, how, mask, values, _offset(raw["first"], 1, size, key) if "first" in raw else None, flag_not, raw.get("inverted", False),
        _conditions(raw["when"], size, key) if "when" in raw else (),
        _text(raw["name"], f"{key}: \"name\"", 40) if "name" in raw else None, raw.get("unit"),
    )


def _merge(base: dict, raw: dict) -> dict:
    out = {**base, **{k: v for k, v in raw.items() if k not in ("fields", "extends")}}
    fields = raw.get("fields", {})
    _need(isinstance(fields, dict), "\"fields\" must be an object")
    out["fields"] = {**base.get("fields", {}), **fields}  # with those that are null, which the next one up may have too
    return out


def _places(raw: object, size: int) -> tuple[Place, ...]:
    raw = [raw] if isinstance(raw, dict) else raw
    _need(isinstance(raw, list) and 0 < len(raw) <= 8, "\"record\" says where the status is: {\"starts\": \"30 0A\", \"at\": 13}")
    out = []
    for item in raw:
        _need(isinstance(item, dict) and {"starts", "at"} <= set(item) <= {"starts", "at", "size", "length"}, "\"record\" has \"starts\" and \"at\", and perhaps \"size\" and \"length\"")
        _need(item.get("size", size) == size, f"\"record\": its size must be that of the file, {size}")
        _need(type(item["at"]) is int and 0 <= item["at"] <= 4096, "\"record\": \"at\" must be a byte of the message")
        length = item.get("length")
        _need(length is None or (type(length) is int and item["at"] + size <= length <= 65535), "\"record\": the message is too short for the status")
        out.append(Place(_pattern(item["starts"], 64, "record"), item["at"], size, length))
    return tuple(out)


def _pattern(raw: object, longest: int, what: str) -> tuple[tuple[int, int], ...]:
    parts = raw.split() if isinstance(raw, str) else []
    _need(parts and len(parts) <= longest, f"\"{what}\" needs bytes in hex, with ?? for any byte")
    out = tuple((i, _byte(f"0x{p}", what)) for i, p in enumerate(parts) if p != "??")
    _need(out, f"\"{what}\" can't be only ??")
    return out


def _check_samples(raw: object, layout: Layout) -> None:
    """Records and what they say. They are only for tests and people, and have nothing but bytes and values of this file."""
    _need(isinstance(raw, list) and len(raw) <= MAX_SAMPLES, "\"samples\" must be a list")
    for number, item in enumerate(raw, 1):
        what = f"sample {number}"
        _need(isinstance(item, dict) and set(item) == {"data", "reads"}, f"{what} has \"data\" and \"reads\"")
        data, reads = item["data"], item["reads"]
        _need(
            isinstance(data, str) and re.fullmatch(r"[0-9A-Fa-f]*", data) and len(data) == 2 * layout.size,
            f"{what}: \"data\" must be a record of {layout.size} bytes in hex",
        )
        _need(isinstance(reads, dict) and reads, f"{what}: \"reads\" must say what the machine showed")
        for key, value in reads.items():
            _need(_known(layout, key, value), f"{what}: {str(key)[:40]!r} can't be {str(value)[:80]!r} with this file")


def _known(layout: Layout, key: str, value: object) -> bool:
    if key == "state":
        return isinstance(value, str) and value in STATES
    if key in ("remaining", "total"):
        return type(value) is int and 0 <= value <= 0xFFFF and (key == "remaining" or layout.total is not None)
    if (item := layout.fields.get(key)) is None:
        return False
    if item.kind == FLAG:
        return type(value) is bool
    if item.values is not None:
        return type(value) in (int, str) and value in item.values.values()
    return type(value) is int


def build(raw: object, base=None, own: bool = False, left_out: list[str] | None = None) -> Layout:
    """The layout a model file describes. `base` gives the contents of the file it extends. With `left_out`, a mistake in
    one setting, or in something the machine can be read without, doesn't stop the rest: it is left out and listed there."""
    try:
        return _build(raw, base, own, left_out)
    except (TypeError, AttributeError, KeyError, IndexError, OverflowError) as err:  # something else than what goes there
        raise ModelError(f"it isn't put together like a model file ({err})") from err


def _build(raw: object, base, own: bool, left_out: list[str] | None) -> Layout:
    def part(make, *args, default=None):
        try:
            return make(*args)
        except ModelError as err:
            if left_out is None:
                raise
            left_out.append(str(err))
            return default

    _need(isinstance(raw, dict), "the file must hold one JSON object")
    if extra := set(raw) - _TOP:
        part(_need, False, f"unknown {', '.join(sorted(map(str, extra)))}")
        raw = {key: value for key, value in raw.items() if key in _TOP}
    asks = raw.get("request") is not None
    raw = expand(raw, base)
    models = raw.get("models")
    _need(isinstance(models, list) and 0 < len(models) <= 32, "\"models\" must list the ThinQ model")
    for model in models:
        _need(isinstance(model, str) and _MODEL.fullmatch(model), f"{model!r} is not a ThinQ model")
    kind, size = raw.get("kind"), raw.get("size")
    _need(kind in ("washer", "dryer"), "\"kind\" must be washer or dryer")
    _need(type(size) is int and 8 <= size <= 512, "\"size\" must be the number of bytes in a record")
    for need in ("state", "remaining"):
        _need(need in raw, f"\"{need}\" is missing")
    state = _field("state", raw["state"], size, TEXT)
    _need(state.values, "\"state\" must list the state codes")
    for code, value in state.values.items():
        _need(value in STATES, f"state 0x{code:02X}: {value!r} is not one of {', '.join(STATES)}")
    overrides = []
    for name in ("overrides", "ignore"):
        _need(isinstance(raw.get(name, []), list), f"\"{name}\" must be a list")
    for item in raw.get("overrides", []):
        _need(isinstance(item, dict) and set(item) == {"state", "when"} and item["state"] in STATES, "\"overrides\" has a state and a when")
        overrides.append((item["state"], _conditions(item["when"], size, "overrides")))
    ignore = [_pattern(item, size, "ignore") for item in raw.get("ignore", [])]
    fields = raw.get("fields", {})
    _need(isinstance(fields, dict) and len(fields) <= 100, "\"fields\" must be an object")
    request = None
    if raw.get("request") is not None:
        _need(not (own and asks), "\"request\" is only for the files that come with the integration")
        try:
            request = bytes.fromhex(raw["request"])
        except (TypeError, ValueError) as err:
            raise ModelError("\"request\" must be hex") from err
    _need(raw.get("unlisted") in (None, "all", "state"), "\"unlisted\" is all or state")
    # Somebody may have a "Status" of their own, but the integration's files are for everyone.
    taken = [] if own else sorted({"state", "total", *FIXED["sensor"], *FIXED["binary_sensor"]} & fields.keys())
    _need(not taken, f"{', '.join(taken)}: the integration works that out itself, so a setting can't be called that")
    read = {key: part(_field, key, value, size, None, own) for key, value in fields.items() if value is not None}
    layout = Layout(
        models[0], tuple(models), kind, _text(raw.get("name", models[0]), "\"name\""), size, state,
        _field("remaining", raw["remaining"], size, NUMBER),
        part(_field, "total", raw["total"], size, NUMBER) if raw.get("total") else None,
        {key: value for key, value in read.items() if value is not None},
        tuple(overrides), tuple(ignore), request, raw.get("silent_when_off") is True, None if own else raw.get("unlisted"),
        _places(raw["record"], size) if raw.get("record") is not None else (), own,
    )
    if "samples" in raw:
        part(_check_samples, raw["samples"], layout)
    return layout


def expand(raw: dict, base) -> dict:
    """A file's contents with those of the file it extends."""
    seen = 0
    while "extends" in raw:
        seen += 1
        parent = base(raw["extends"]) if base and isinstance(raw["extends"], str) else None
        _need(parent is not None and seen < 5, f"it extends {raw['extends']!r}, which isn't one of the integration's model files")
        # The list of models, what goes with an unlisted one, and the samples aren't passed on.
        own = {**{k: None for k in ("unlisted",) if k in parent}, **raw}
        raw = {
            **_merge({k: v for k, v in parent.items() if k != "samples"}, own),
            **({"extends": parent["extends"]} if "extends" in parent else {}),
        }
    if seen:
        raw["fields"] = {k: v for k, v in raw["fields"].items() if v is not None}
    return raw


class Library:
    """Every model file, ready to use."""

    def __init__(self) -> None:
        self._raw: dict[str, dict] = {}
        self._built_in: dict[str, Layout] = {}  # by ThinQ model
        self._own: dict[str, Layout] = {}
        self._unlisted: dict[tuple[str, int], Layout] = {}
        self.broken: dict[str, str] = {}  # by ThinQ model: why the user's file for it can't be used
        self.partly: dict[str, list[str]] = {}  # by ThinQ model: what of the user's file can't be used
        for file in sorted(BUILT_IN.glob("*.json")):
            self._raw[file.stem] = json.loads(file.read_text(encoding="utf-8"))
        for raw in self._raw.values():
            layout = build(raw, self._raw.get)
            self._built_in.update(dict.fromkeys(layout.models, layout))
            if layout.unlisted:
                self._unlisted[layout.kind, layout.size] = layout if layout.unlisted == "all" else layout.state_only()
        for raw in self._raw.values():
            raw.pop("samples", None)  # checked, and not needed to read anything

    def load_own(self, folder: Path) -> list[tuple[str, str]]:
        """Read the user's files; returns those that can't be used, and why. The others count from now on, all at once."""
        problems: list[tuple[str, str]] = []
        own: dict[str, Layout] = {}
        named: set[str] = set()  # those whose file has their name
        broken: dict[str, str] = {}
        partly: dict[str, list[str]] = {}
        before = {id(layout): layout for layout in self._own.values()}.values()
        try:
            files = _files(folder)
        except OSError as err:
            files, problems = [], [(folder.name, str(err))]
        for file in files:
            raw, left_out = None, []
            try:
                _need(file.stat().st_size <= MAX_FILE, "it is too big")
                raw = _parse(file.read_text(encoding="utf-8-sig"))
                layout = build(raw, self._raw.get, own=True, left_out=left_out)
            except (OSError, ValueError) as err:
                problems.append((file.name, str(err)))
                models = raw.get("models") if isinstance(raw, dict) else None
                broken.update({m: str(err) for m in (models if isinstance(models, list) else [file.stem]) if isinstance(m, str)})
                continue
            # The same as before stays the same, so that nothing happens to the machines it isn't about.
            layout = next((old for old in before if old == layout), layout)
            for model in layout.models:
                if model not in named or file.stem == model:
                    own[model], partly[model] = layout, left_out
                if file.stem == model:
                    named.add(model)
        self._own = own
        self.broken = {model: why for model, why in broken.items() if model not in own}
        self.partly = {model: why for model, why in partly.items() if why}
        return problems

    def check(self, text: str) -> Layout:
        """The layout of a file that the user wants to use. Raises ModelError, also for what load_own would leave out."""
        return build(_parse(text), self._raw.get, own=True)

    def add_own(self, text: str) -> Layout:
        """Raises ModelError."""
        layout = self.check(text)
        self._own.update(dict.fromkeys(layout.models, layout))
        return layout

    def find(self, model: str | None) -> Layout | None:
        """The layout of a ThinQ model."""
        return next(iter(self.files(model)), None)

    def files(self, model: str | None) -> list[Layout]:
        """The user's file for a ThinQ model, then the integration's."""
        return [files[model] for files in (self._own, self._built_in) if model in files]

    def base(self, name: str) -> dict | None:
        """The contents of one of the integration's files, which another one extends."""
        return self._raw.get(name)

    def similar(self, kind: str, size: int) -> Layout | None:
        """For a model without a file: that of a model with a record of the same size, perhaps for the state only."""
        return self._unlisted.get((kind, size))


def _parse(text: str) -> object:
    try:
        return json.loads(text)
    except (ValueError, RecursionError) as err:
        raise ModelError(f"it isn't JSON: {err}") from err


def _files(folder: Path) -> list[Path]:
    """Not the ones a Mac puts next to copied files (._name.json)."""
    return sorted(file for file in folder.glob("*.json") if not file.name.startswith(".")) if folder.is_dir() else []


def own_files(folder: Path, model: str) -> list[tuple[Path, dict]]:
    """The user's files for a model, with their contents. The last one counts: the one that is named after the model, if
    there is one (as in load_own)."""
    found = []
    for file in _files(folder):
        try:
            raw = json.loads(file.read_text(encoding="utf-8-sig"))
        except (OSError, ValueError, RecursionError):
            continue
        if isinstance(raw, dict) and isinstance(raw.get("models"), list) and model in raw["models"]:
            found.append((file, raw))
    return sorted(found, key=lambda item: item[0].stem == model)


def take_out(files: list[tuple[Path, dict]], model: str) -> None:
    """Delete the files, or only the model from one that is for others too."""
    for file, raw in files:
        if models := [m for m in raw["models"] if m != model]:
            write(file, _pretty({**raw, "models": models}))
        else:
            file.unlink()


def save(folder: Path, layout: Layout, text: str, base, replace: bool = False) -> tuple[Path, Path | None]:
    """Keep a file that `check` has made the layout of. It is named after the model, which has only letters, digits, _ . and -.
    What was in a file with this name and isn't taken over goes in one next to it, which is the second that is returned.
    `replace`: the user was asked whether this may take its place, so the old one is kept whatever is in it."""
    file, aside = folder / f"{layout.id}.json", None
    new = _pretty(json.loads(text))
    _need(len(new.encode()) <= MAX_FILE, "it is too big")
    if file.is_file():
        others = _of_others(file, layout, base)
        rest = folder / f"{others['models'][0]}.json" if others else None
        if replace or others is None or (rest and rest.exists()):
            aside = _copy(file)
        if rest and not rest.exists():
            write(rest, _pretty(others))
    write(file, new)
    return file, aside


def _of_others(file: Path, layout: Layout, base) -> dict | None:
    """What a file has for other models than those of `layout`, empty if nothing. None if the setup app can't have known
    what is in it, because the file couldn't be used: it has a mistake, or is for a status of another length."""
    try:
        raw = _parse(file.read_text(encoding="utf-8-sig"))
        if build(raw, base, own=True).size != layout.size:
            return None
    except (OSError, ValueError):
        return None
    models = [model for model in raw["models"] if model not in layout.models]
    return {**raw, "models": models} if models else {}


def _copy(file: Path) -> Path:
    """<name>.json.old, or .old-2 and so on. Files that end like this aren't read."""
    names = (file.with_name(f"{file.name}.old{f'-{n}' if n > 1 else ''}") for n in range(1, 10_000))
    aside = next(name for name in names if not name.exists())
    try:
        shutil.copy2(file, aside)
    except OSError:
        aside.unlink(missing_ok=True)
        raise
    return aside


def _pretty(raw: object) -> str:
    return json.dumps(raw, indent=2, ensure_ascii=False) + "\n"


def write(file: Path, text: str) -> None:
    file.parent.mkdir(exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=file.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(text)
        os.chmod(temporary, 0o644)
        os.replace(temporary, file)
    except (OSError, ValueError):  # a disk that is full, or text that can't be written
        Path(temporary).unlink(missing_ok=True)
        raise
