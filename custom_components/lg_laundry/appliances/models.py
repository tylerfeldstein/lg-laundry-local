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
import tempfile

from .settings import ERROR, FLAG, KINDS, NUMBER, STATES, TEXT

BUILT_IN = Path(__file__).parent / "models"
MAX_FILE = 256 * 1024
_MODEL = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,63}")
_KEY = re.compile(r"[a-z][a-z0-9_]{0,39}")
_CODE = re.compile(r"0x[0-9A-Fa-f]{2}")
NUMBERS = {"number": 1, "signed": 1, "be16": 2, "le16": 2, "h:m": 2}
UNITS = ("min", "Wh")
_TOP = {
    "models", "name", "kind", "extends", "size", "source", "notes", "request", "silent_when_off", "unlisted", "state",
    "overrides", "ignore", "remaining", "total", "fields",
}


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


def _field(key: str, raw: object, size: int, kind: str | None = None) -> Field:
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
        elif kind == ERROR:
            _need(found == TEXT or (found == NUMBER and not values), f"{key} must list the error codes")
        else:
            _need(found == kind, f"{key} must be a {kind}, but is described as a {found}")
    _need(type(raw.get("inverted", False)) is bool, f"{key}: \"inverted\" is true or false")
    _need("unit" not in raw or raw["unit"] in UNITS, f"{key}: \"unit\" must be one of {', '.join(UNITS)}")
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
    out["fields"] = {k: v for k, v in {**base.get("fields", {}), **fields}.items() if v is not None}
    return out


def build(raw: object, base=None, own: bool = False) -> Layout:
    """The layout a model file describes. `base` gives the contents of the file it extends."""
    _need(isinstance(raw, dict), "the file must hold one JSON object")
    extra = set(raw) - _TOP
    _need(not extra, f"unknown {', '.join(sorted(map(str, extra)))}")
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
    for item in raw.get("overrides", []):
        _need(isinstance(item, dict) and set(item) == {"state", "when"} and item["state"] in STATES, "\"overrides\" has a state and a when")
        overrides.append((item["state"], _conditions(item["when"], size, "overrides")))
    ignore = []
    for item in raw.get("ignore", []):
        parts = item.split() if isinstance(item, str) else []
        _need(parts and len(parts) <= size, "\"ignore\" lists records in hex, with ?? for any byte")
        ignore.append(tuple((i, _byte(f"0x{p}", "ignore")) for i, p in enumerate(parts) if p != "??"))
    _need(all(ignore), "\"ignore\" can't be only ??")
    fields = raw.get("fields", {})
    _need(isinstance(fields, dict) and len(fields) <= 100, "\"fields\" must be an object")
    request = None
    if raw.get("request") is not None:
        _need(not (own and asks), "\"request\" is only for the files that come with the integration")
        request = bytes.fromhex(raw["request"])
    _need(raw.get("unlisted") in (None, "all", "state"), "\"unlisted\" is all or state")
    return Layout(
        models[0], tuple(models), kind, _text(raw.get("name", models[0]), "\"name\""), size, state,
        _field("remaining", raw["remaining"], size, NUMBER),
        _field("total", raw["total"], size, NUMBER) if raw.get("total") else None,
        {key: _field(key, value, size) for key, value in fields.items()},
        tuple(overrides), tuple(ignore), request, raw.get("silent_when_off") is True, None if own else raw.get("unlisted"), own,
    )


def expand(raw: dict, base) -> dict:
    """A file's contents with those of the file it extends."""
    seen = 0
    while "extends" in raw:
        seen += 1
        parent = base(raw["extends"]) if base and isinstance(raw["extends"], str) else None
        _need(parent is not None and seen < 5, f"it extends {raw['extends']!r}, which isn't one of the integration's model files")
        # The list of models and what goes with an unlisted one aren't passed on.
        own = {**{k: None for k in ("unlisted",) if k in parent}, **raw}
        raw = {**_merge(parent, own), **({"extends": parent["extends"]} if "extends" in parent else {})}
    return raw


class Library:
    """Every model file, ready to use."""

    def __init__(self) -> None:
        self._raw: dict[str, dict] = {}
        self._built_in: dict[str, Layout] = {}  # by ThinQ model
        self._own: dict[str, Layout] = {}
        self._unlisted: dict[tuple[str, int], Layout] = {}
        for file in sorted(BUILT_IN.glob("*.json")):
            self._raw[file.stem] = json.loads(file.read_text(encoding="utf-8"))
        for raw in self._raw.values():
            layout = build(raw, self._raw.get)
            self._built_in.update(dict.fromkeys(layout.models, layout))
            if layout.unlisted:
                self._unlisted[layout.kind, layout.size] = layout if layout.unlisted == "all" else layout.state_only()

    def load_own(self, folder: Path) -> list[tuple[str, str]]:
        """Read the user's files; returns those that can't be used, and why."""
        problems = []
        self._own.clear()
        for file in sorted(folder.glob("*.json")) if folder.is_dir() else []:
            try:
                _need(file.stat().st_size <= MAX_FILE, "it is too big")
                self.add_own(file.read_text(encoding="utf-8"))
            except (OSError, ValueError) as err:
                problems.append((file.name, str(err)))
        return problems

    def add_own(self, text: str) -> Layout:
        """Raises ModelError."""
        try:
            raw = json.loads(text)
        except (ValueError, RecursionError) as err:
            raise ModelError(f"it isn't JSON: {err}") from err
        layout = build(raw, self._raw.get, own=True)
        self._own.update(dict.fromkeys(layout.models, layout))
        return layout

    def forget_own(self, model: str) -> None:
        self._own.pop(model, None)

    def find(self, model: str | None) -> Layout | None:
        """The layout of a ThinQ model."""
        return self._own.get(model or "") or self._built_in.get(model or "")

    def similar(self, kind: str, size: int) -> Layout | None:
        """For a model without a file: that of a model with a record of the same size, perhaps for the state only."""
        return self._unlisted.get((kind, size))


def own_files(folder: Path, model: str) -> list[tuple[Path, dict]]:
    """The user's files for a model, with their contents."""
    found = []
    for file in sorted(folder.glob("*.json")) if folder.is_dir() else []:
        try:
            raw = json.loads(file.read_text(encoding="utf-8"))
        except (OSError, ValueError, RecursionError):
            continue
        if isinstance(raw, dict) and isinstance(raw.get("models"), list) and model in raw["models"]:
            found.append((file, raw))
    return found


def take_out(files: list[tuple[Path, dict]], model: str) -> None:
    """Delete the files, or only the model from one that is for others too."""
    for file, raw in files:
        if models := [m for m in raw["models"] if m != model]:
            write(file, json.dumps({**raw, "models": models}, indent=2, ensure_ascii=False) + "\n")
        else:
            file.unlink()


def write(file: Path, text: str) -> None:
    file.parent.mkdir(exist_ok=True)
    handle, temporary = tempfile.mkstemp(dir=file.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8") as out:
            out.write(text)
        os.chmod(temporary, 0o644)
        os.replace(temporary, file)
    except OSError:
        Path(temporary).unlink(missing_ok=True)
        raise
