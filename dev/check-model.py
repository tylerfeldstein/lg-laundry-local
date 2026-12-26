"""Check a model file that someone offers, before it is merged: docs/developers/adding-a-model.md.

    python3 dev/check-model.py RX_EXAMPLE_US.json     # one that you downloaded, or one of the integration's
    python3 dev/check-model.py                        # all of the integration's

It needs nothing but Python and doesn't change anything. With Git it also says what differs from the file in main. "Wrong" has to be corrected, and makes it end with 1. "To do" is
for you to decide or to add, such as names that the integration doesn't have yet.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
import re
import subprocess
import sys
import types
import unicodedata

ROOT = Path(__file__).resolve().parent.parent
# The parts without Home Assistant imports, without running the integration's __init__.py.
package = types.ModuleType("lg_laundry")
package.__path__ = [str(ROOT / "custom_components/lg_laundry")]
sys.modules["lg_laundry"] = package
from lg_laundry import appliances  # noqa: E402
from lg_laundry.appliances import models, protocol, settings  # noqa: E402

WORDS = json.loads((ROOT / "custom_components/lg_laundry/translations/en.json").read_text(encoding="utf-8"))["entity"]
STATE = "state"
TIMES = {"remaining": "Time remaining", "total": "Cycle time"}
# Some of the patterns below take a hundred times as long for a text that is ten times as long.
LONGEST = 4000

# What changes more than the names of codes. The setup app writes some of it, and somebody has to have thought about each.
SPECIAL = {
    "unlisted": "Machines without a file are read with it",
    "request": "It is what the machine is asked for its status with",
    "silent_when_off": "It decides whether the machine is asked while it is off",
    "ignore": "Records like these are passed over",
    "overrides": "These bytes win over the code of the state",
    "record": "It says where the status is in a message, instead of the integration finding it",
}

# As in setup-tool/src/decoding/contribute.ts, for files that were changed by hand afterwards.
PRIVATE = [
    (r"[^\s@]+@[^\s@]+\.[^\s@]+", "an e-mail address"),
    (r"[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}", "the id of a machine"),
    (r"(?<![0-9a-f])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![0-9a-f])", "the hardware address of a device"),
    (r"(?<![0-9a-f])[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}(?![0-9a-f])", "the hardware address of a device"),
    (r"(?<![0-9a-z])(?=[a-f]*\d)[0-9a-f]{12}(?![0-9a-z])", "the hardware address of a device"),
    (r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])", "the address of a device in a network"),
    (r"(?<![\w:])(?:(?:[0-9a-f]{1,4}:){3,7}|(?:[0-9a-f]{1,4}:)+:)[0-9a-f]{0,4}(?![0-9a-z])", "the address of a device in a network"),
    (r"\b[a-z]+://\S+", "a web address"),
    (r"\blocalhost\b", "the name of a server"),
    (r"(?:/Users|/home|[a-z]:\\Users)[/\\]\S+", "the name of a folder"),
    (r"\bssid\b|\bwi-?fi\b[^:=]*[:=]\s*\S|\b(?:netgear|linksys|tp-?link|fritz!?box|xfinity|spectrumsetup)\b", "the name of a Wi-Fi"),
    (r"\bpass(?:word|wort)?\b[^:=]*[:=]\s*\S", "a password"),
]
SERVER = re.compile(r"(?<![\w.-])((?:(?:[^\W_]|-)+\.)+)([^\W\d_]{2,})(?![\w-])")
# In small letters it needs one more digit, because "120minutes" isn't one.
SERIAL = re.compile(r"(?<![A-Z0-9])\d{3}[A-Z]{2}[A-Z0-9]{5,9}(?![A-Z0-9])|(?<![A-Za-z0-9])\d{3}[A-Za-z]{2}(?=[A-Za-z]*\d)[A-Za-z0-9]{5,9}(?![A-Za-z0-9])")
LINKS = re.compile(r"https://github\.com/[\w./-]+(?: \([\w./-]+\.ts\))?|\bdocs/[\w./-]+\.md\b")

# European stickers have the country after a dot: F4WV709P1E.ABWQPDG.
STICKER = re.compile(r"\b(?=[A-Z-]*\d)[A-Z0-9-]{4,}\.A[A-Z0-9]{5,6}\b")


def server(text: str) -> bool:
    """nas.lan, but not Perm.Press: with one dot, the part after it is all small or all capital letters."""
    return any(found[1].count(".") > 1 or found[2].islower() or found[2].isupper() for found in SERVER.finditer(text))


def plain(text: str) -> str:
    return re.sub(r"[^\w+]|_", "", text.lower())


def names(key: str) -> dict:
    """What a setting is called, and its values."""
    key = "status" if key == STATE else key
    return WORDS["sensor"].get(key) or WORDS["binary_sensor"].get(key) or {}


def strict(text: str) -> object:
    """JSON, in which nothing is there twice: the second would win without a word."""

    def once(pairs):
        keys = [key for key, _ in pairs]
        if twice := sorted({key for key in keys if keys.count(key) > 1}):
            raise models.ModelError(f"{', '.join(twice)} is in it twice")
        return dict(pairs)

    def no(what):
        raise models.ModelError(f"{what} isn't JSON. Python reads it, but the setup app couldn't read any model any more")

    return json.loads(text, object_pairs_hook=once, parse_constant=no)


def texts(raw: object):
    """Everything somebody may have typed. The records are bytes, in which anything could look like something else."""
    if isinstance(raw, str):
        yield raw
    elif isinstance(raw, list):
        for item in raw:
            yield from texts(item)
    elif isinstance(raw, dict):
        for key, value in raw.items():
            yield key
            if not (key == "data" and isinstance(value, str) and re.fullmatch(r"(?:[0-9A-Fa-f]{2})+", value)):
                yield from texts(value)


def private(raw: object) -> list[str]:
    known = {text for group in WORDS.values() for key, item in group.items() for text in (
        key, item.get("name"), *item.get("state", {}), *(v for v in item.get("state", {}).values()))}
    found = []
    for text in dict.fromkeys(texts(raw)):
        if text in known:
            continue
        if len(text) > LONGEST:
            found.append(f"{text[:30]!r}... goes on for {len(text)} characters. The longest text may have {LONGEST}")
            continue
        hidden = any(unicodedata.category(c).startswith("C") for c in text)
        look = "".join(c for c in unicodedata.normalize("NFKC", text) if not unicodedata.category(c).startswith("C"))
        look = STICKER.sub(" ", LINKS.sub(" ", look))
        what = next((what for pattern, what in PRIVATE if re.search(pattern, look, re.IGNORECASE)), None)
        what = what or ("a serial number" if SERIAL.search(look) else None)
        if not what and server(look):
            found.append(f"{text!r} looks like it has the name of a server in it. If it hasn't, write a space instead of the dot")
        elif what:
            found.append(f"{text!r} looks like it has {what} in it")
        elif hidden:
            found.append(f"{text!r} has characters that can't be seen")
    return found


def on_main(name: str) -> dict | None:
    """One of the integration's files as it is in main, None if main doesn't have it. Raises OSError without Git or main."""
    if name not in MAIN:
        path = (models.BUILT_IN / f"{name}.json").resolve().relative_to(ROOT).as_posix()
        git = lambda *args: subprocess.run(["git", "-C", str(ROOT), *args], capture_output=True, check=False)  # noqa: E731
        branch = next((b for b in ("main", "origin/main") if git("cat-file", "-e", f"{b}:{Path(path).parent.as_posix()}").returncode == 0), None)
        if branch is None:
            raise OSError("there is no main here")
        said = git("show", f"{branch}:{path}")
        MAIN[name] = json.loads(said.stdout.decode("utf-8")) if said.returncode == 0 else None
    return MAIN[name]


MAIN: dict[str, dict | None] = {}


class Check:
    def __init__(self, path: Path, there: dict[str, dict]) -> None:
        self.path = path
        self.others = {name: raw for name, raw in there.items() if name != path.stem}
        self.before = there.get(path.stem)
        self.in_place = path.resolve().parent == models.BUILT_IN.resolve()  # and not a file that was downloaded
        self.compared = True
        self.changed: list[str] = []
        self.wrong: list[str] = []
        self.todo: list[str] = []
        self.about: list[str] = []
        self.layout: models.Layout | None = None
        self.samples: list[dict] = []
        try:
            text = path.read_text(encoding="utf-8")
            if len(text.encode()) > models.MAX_FILE:
                raise models.ModelError("it is too big")
            self.raw = strict(text)
            self.wrong += private(self.raw)
            self.layout = models.build(self.raw, self.others.get)
        except (OSError, ValueError, RecursionError) as err:  # ModelError and mistakes in the JSON are ValueErrors
            self.wrong.append(f"It can't be used: {err}")
            return
        self.samples = self.raw.get("samples", [])
        if self.in_place:
            try:
                self.before = on_main(path.stem)
            except (OSError, ValueError) as err:
                self.before, self.compared = None, False
                self.about.append(f"It couldn't be compared with the file in main ({err}), so look yourself at what the pull request takes away")
        self.place()
        self.wrong += [text[0].upper() + text[1:] for text in appliances.misread(self.layout, self.samples)]
        self.words()
        self.bits()
        self.special()
        self.changes()
        if self.samples and not any("remaining" in sample["reads"] for sample in self.samples):
            self.todo.append("No sample shows the time remaining. Ask what the display showed, unless the notes say that it was compared")

    def place(self) -> None:
        """Its name, and what it does to models that have a file."""
        layout = self.layout
        if self.path.name != f"{layout.id}.json":
            self.wrong.append(f"It has to be called {layout.id}.json, after its first model")
        for name, raw in self.others.items():
            for model in sorted(set(layout.models) & set(raw["models"])):
                self.wrong.append(f"{model} is also in {name}.json. Take it out of \"models\" in one of them")
            if name.lower() == self.path.stem.lower():
                self.wrong.append(f"{name}.json has the same name, but for capital letters")
            try:
                other = models.build(raw, {**self.others, self.path.stem: self.raw}.get)
            except models.ModelError as err:
                self.wrong.append(f"{name}.json can't be used with it: {err}")
                continue
            if raw.get("extends") == self.path.stem:
                self.about.append(f"{name}.json extends it, so what changes here may change there")
                self.wrong += [f"{name}.json: {text}" for text in appliances.misread(other, raw.get("samples", []))]
            if layout.unlisted and other.unlisted and (other.kind, other.size) == (layout.kind, layout.size):
                self.wrong.append(f"\"unlisted\": {name}.json is already used for {layout.kind}s with {layout.size} bytes")
        if layout.request not in (None, *protocol.STATUS_REQUESTS):
            self.wrong.append("\"request\" would be sent to the machine, and it isn't one of protocol.STATUS_REQUESTS")
        table = (ROOT / "docs/other-models.md").read_text(encoding="utf-8")
        self.todo += [f"Add {model} to the list in docs/other-models.md" for model in layout.models if f"`{model}`" not in table]
        if not self.samples:
            self.about.append("It has no samples, so nothing shows that it reads a real machine")

    def words(self) -> None:
        """Every name is on the screen, so it has to be in the translations."""
        for key, field in self.layout.fields.items():
            if key not in settings.KINDS:
                title = plain(field.name or "")
                like = next((k for k in settings.KINDS if title in (plain(names(k)["name"]), plain(k))), None)
                if like:
                    self.wrong.append(f"{key} ({field.name}) is the setting {like}")
                else:
                    self.todo.append(f"New setting {key} ({field.name}), a {field.kind}: add it to settings.py and the translations")
                continue
            if field.kind != settings.TEXT:
                continue
            known = names(key).get("state", {})
            for code, value in sorted(field.values.items()):
                if value in known:
                    continue
                like = next((k for k, label in known.items() if plain(value) in (plain(k), plain(label))), None)
                if like:
                    self.wrong.append(f"{key} 0x{code:02X}: {value!r} is {like}")
                else:
                    slug = re.sub(r"[^a-z0-9]+", "_", unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode().lower().replace("'", ""))
                    slug = slug.strip("_") or "?"
                    self.todo.append(f"New name for {key} 0x{code:02X}: {value!r}. Add it to the translations, perhaps as {slug}")

    def bits(self) -> None:
        """Two settings in the same place: one of them was probably found by chance."""
        layout = self.layout
        used: dict[tuple[int, int], str] = {}
        fields = {STATE: layout.state, "remaining": layout.remaining, "total": layout.total, **layout.fields}
        clashes = set()
        for key, field in fields.items():
            if field is None or field.when:
                continue
            for at in range(field.at, field.at + models.NUMBERS[field.how]):
                for bit in range(8):
                    if field.mask >> bit & 1 and (other := used.setdefault((at, bit), key)) != key:
                        clashes.add(f"{other} and {key} are both in byte {at}")
        self.todo += sorted(clashes)

    def summary(self) -> list[str]:
        """What a record shows, and what is only written down."""
        layout = self.layout
        shown: dict[str, dict[int, set[int]]] = {}
        fields = {STATE: layout.state, **layout.fields}
        for number, sample in enumerate(self.samples, 1):
            rec = bytes.fromhex(sample["data"])
            for key in sample["reads"]:
                field = fields.get(key) or getattr(layout, key, None)
                shown.setdefault(key, {}).setdefault(field.code(rec), set()).add(number)
        out = []
        for key in TIMES:
            if getattr(layout, key):
                out.append(f"{TIMES[key]}: {'shown by a record' if key in shown else 'not shown by any record'}")
        for key, field in fields.items():
            title = field.name or names(key).get("name", key)
            seen = shown.get(key, {})
            if field.values is None:
                on = {field.read(bytes.fromhex(self.samples[n - 1]["data"])).value for all in seen.values() for n in all}
                proof = " and ".join("on" if v else "off" for v in sorted(on, reverse=True)) if field.kind == settings.FLAG else "a value"
                out.append(f"{title}: {f'{proof} shown' if seen else 'not shown by any record'}")
                continue
            label = lambda code: f"{names(key).get('state', {}).get(field.values[code], field.values[code])} 0x{code:02X}"  # noqa: E731
            yes = [label(code) for code in sorted(field.values) if code in seen]
            no = [label(code) for code in sorted(field.values) if code not in seen]
            out.append(f"{title}: {len(yes)} of {len(field.values)} codes shown")
            out += [f"    {'shown:    ' if part is yes else 'not shown:'} {', '.join(part)}" for part in (yes, no) if part]
        name = lambda state: names(STATE).get("state", {}).get(state, state)  # noqa: E731
        told = lambda pairs: " and ".join(f"byte {at} is 0x{value:02X}" for at, value in pairs)  # noqa: E731
        out += [f"{name(state)}, whatever the code of the state is, if {told(when)}" for state, when in layout.overrides]
        for when in layout.ignore:
            said = dict(when)
            out.append(f"Passed over: {' '.join(f'{said[at]:02X}' if at in said else '??' for at in range(max(said) + 1))}")
        if layout.unlisted:
            out.append(f"Every {layout.kind} with {layout.size} bytes and no file is read with it{'' if layout.unlisted == 'all' else ', but only its status and times'}")
        if layout.request:
            out.append(f"The machine is asked for its status with {layout.request.hex().upper()}")
        if layout.silent_when_off:
            out.append("The machine isn't asked for its status while it is off")
        out += [f"The status is at byte {place.at} of messages where {told(place.starts)}" for place in layout.record]
        return out

    def special(self) -> None:
        """What the names on the page don't show."""
        before = self.before or {}
        for key, what in SPECIAL.items():
            if key not in self.raw or not self.compared or self.raw[key] == before.get(key):
                continue
            if key == "unlisted" and self.raw[key] and len(self.layout.models) < 2:
                self.wrong.append("\"unlisted\" lets the machines of other people be read with it. That needs at least two models that turned out to be alike")
            else:
                self.todo.append(f"\"{key}\" is new or different: {json.dumps(self.raw[key])}. {what}. Make sure that this machine needs it")
        if type(self.raw.get("silent_when_off", False)) is not bool:
            self.wrong.append("\"silent_when_off\" is true or false")

    def changes(self) -> None:
        """What is different from the integration's file. What is gone may be something that the project got since the setup
        app was downloaded, so somebody has to decide about it."""
        if self.before is None:
            return
        try:
            old = models.build(self.before, on_main if self.in_place else self.others.get)
        except models.ModelError as err:
            self.about.append(f"The file that is there can't be used, so there is nothing to compare: {err}")
            return
        all_of = lambda m: {STATE: m.state, "remaining": m.remaining, "total": m.total, **m.fields}  # noqa: E731
        was, now = all_of(old), all_of(self.layout)
        out, gone = self.changed, []
        gone += [f"the model {model}" for model in old.models if model not in self.layout.models]
        for key in dict.fromkeys([*was, *now]):
            a, b = was.get(key), now.get(key)
            if a == b:
                continue
            if not a or not b:
                (out if b else gone).append(f"{key}: new" if b else key)
                continue
            x, y = a.values or {}, b.values or {}
            for code in sorted(x.keys() | y.keys()):
                if code not in y:
                    gone.append(f"{key} 0x{code:02X} {x[code]}")
                elif x.get(code) != y[code]:
                    out.append(f"{key} 0x{code:02X}: {x.get(code, 'nothing')} becomes {y[code]}")
            if x == y or (a.at, a.how, a.mask, a.first) != (b.at, b.how, b.mask, b.first):
                out.append(f"{key}: read in another way")
        for key in SPECIAL:
            if (a := getattr(old, key)) != (b := getattr(self.layout, key)):
                (out if b else gone).append(f"\"{key}\": new or different" if b else f"\"{key}\"")
        there = {sample["data"].lower() for sample in self.samples}
        if lost := sum(sample["data"].lower() not in there for sample in self.before.get("samples", [])):
            gone.append(f"{lost} of the samples")
        if gone:
            self.todo.append(f"It takes away what the file in the project has: {', '.join(gone)}. Put it back, unless somebody saw at the machine that it is wrong")
            out += [f"{what}: taken away" for what in gone]
        if not out:
            out.append("None in how it is read")

    def show(self) -> None:
        layout = self.layout
        print(f"{self.path.name}{f': {layout.name}, a {layout.kind} with {layout.size} bytes' if layout else ''}")
        parts = [("Wrong", self.wrong), ("To do", self.todo), ("Good to know", self.about)]
        if layout:
            if "extends" in self.raw:
                print(f"  Everything it doesn't say itself is that of {self.raw['extends']}.")
            parts += [("Changes to the file that is there", self.changed)]
            parts += [(f"What it reads, and what its {len(self.samples)} sample{' shows' if len(self.samples) == 1 else 's show'}", self.summary())]
            parts += [("Notes", [str(self.raw[key]) for key in ("source", "notes") if key in self.raw])]
        for title, lines in parts:
            if lines:
                print(f"\n  {title}:")
                for line in lines:
                    # A file from a stranger doesn't get to control the terminal.
                    line = "".join(c if c.isprintable() else "?" for c in line[: 2 * LONGEST])
                    print(f"  {line}" if line.startswith("    ") else f"  - {line}")
        print()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="*", type=Path, help="model files; all of the integration's if there is none")
    args = parser.parse_args()
    there = {}
    for file in sorted(models.BUILT_IN.glob("*.json")):
        try:
            there[file.stem] = json.loads(file.read_text(encoding="utf-8"))
        except ValueError:
            pass  # it is said when that file is checked
    checks = [Check(path, there) for path in args.files or sorted(models.BUILT_IN.glob("*.json"))]
    if args.files:
        for check in checks:
            check.show()
    else:
        for check in checks:
            print(f"{check.path.name}: {'; '.join(check.wrong + check.todo) or 'right'}")
    wrong = sum(bool(check.wrong) for check in checks)
    print(f"{wrong} of {len(checks)} can't be merged like this." if wrong else "Nothing is wrong. Run the tests too: python3 -m pytest -q tests/unit")
    return 1 if wrong else 0


if __name__ == "__main__":
    sys.exit(main())
