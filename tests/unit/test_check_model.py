"""dev/check-model.py, which the maintainer runs for a file that somebody offers (docs/developers/adding-a-model.md)."""

from __future__ import annotations

import json
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[2]
MODELS = "custom_components/lg_laundry/appliances/models"
NEW = {
    "models": ["RX_NEW_US"], "name": "LG example dryer", "kind": "dryer", "size": 26,
    "state": {"at": 2, "values": {"0x00": "off", "0x21": "idle"}}, "remaining": {"at": 4, "as": "h:m"},
    "fields": {"course": {"at": 9, "values": {"0x03": "normal", "0x05": "towels"}}, "child_lock": {"at": 14, "bit": "0x10"}},
    "samples": [{"data": "00002100000a00000003" + "00" * 16, "reads": {"state": "idle", "remaining": 10, "course": "normal"}}],
}


def check(file: Path, root: Path = ROOT) -> tuple[int, str]:
    done = subprocess.run([sys.executable, "-B", root / "dev/check-model.py", file], capture_output=True, text=True, timeout=30, check=False)
    assert "Traceback" not in done.stderr, done.stderr
    return done.returncode, done.stdout


@pytest.fixture
def said(tmp_path):
    def run(raw: dict | str) -> tuple[int, str]:
        file = tmp_path / "RX_NEW_US.json"
        file.write_text(raw if isinstance(raw, str) else json.dumps(raw))
        return check(file)

    return run


def test_a_good_file(said):
    code, text = said(NEW)
    assert code == 0 and "Nothing is wrong" in text and "No sample shows the time" not in text


@pytest.mark.parametrize(
    ("change", "code", "text"),
    [
        ({"unlisted": "all"}, 1, "at least two models that turned out to be alike"),
        ({"unlisted": "all", "models": ["RX_NEW_US", "RX_OTHER"]}, 0, "Every dryer with 26 bytes and no file is read with it"),
        ({"silent_when_off": "yes"}, 1, '"silent_when_off" is true or false'),
        ({"silent_when_off": True}, 0, "The machine isn't asked for its status while it is off"),
        ({"ignore": ["00 ?? 07"]}, 0, "Passed over: 00 ?? 07"),
        ({"ignore": ["00 ?? 07"]}, 0, '"ignore" is new or different'),
        ({"overrides": [{"state": "done", "when": [{"at": 0, "is": "0x07"}]}]}, 0, "Done, whatever the code of the state is, if byte 0 is 0x07"),
        ({"record": {"starts": "30 0A", "at": 13}}, 0, "at byte 13 of messages where byte 0 is 0x30 and byte 1 is 0x0A"),
        ({"fields": {"status": {"at": 9, "name": "Status"}}}, 1, "the integration works that out itself"),
        ({"notes": "a" * 200_000}, 1, "goes on for 200000 characters"),
        ({"source": "wifi " * 40_000}, 1, "The longest text may have 4000"),
        ({"samples": [{**NEW["samples"][0], "reads": {"course": "normal"}}]}, 0, "No sample shows the time remaining"),
        ({"notes": "Ask at nas.mueller.de"}, 1, "a space instead of the dot"),
        ({"notes": "Ask at NAS.LAN"}, 1, "the name of a server"),
        ({"name": "LG dlex4200b 412kwab1c234 dryer"}, 1, "a serial number"),
    ],
)
def test_what_changes_more_than_names(said, change, code, text):
    done = said({**NEW, **change})
    assert text in done[1] and done[0] == code, done[1]


@pytest.mark.parametrize("name", ["Perm.Press", "T.Shirt", "Baby.Care", "F4WV709P1E.ABWQPDG", "F4J6VY2W.ABWPDG", "100percent wool", "120minutes"])
def test_ordinary_names_are_fine(said, name):
    assert said({**NEW, "notes": name})[0] == 0, name


@pytest.mark.parametrize("number", ["NaN", "Infinity", "-Infinity"])
def test_what_only_python_reads(said, number):
    code, text = said(json.dumps(NEW)[:-1] + f', "notes": {number}}}')
    assert code == 1 and "the setup app couldn't read any model" in text


@pytest.fixture
def project(tmp_path):
    """A copy with a main branch that has the new model already."""
    root = tmp_path / "project"
    for part in ("dev", "custom_components/lg_laundry/appliances", "custom_components/lg_laundry/translations"):
        shutil.copytree(ROOT / part, root / part, ignore=shutil.ignore_patterns("__pycache__"))
    (root / "docs").mkdir()
    shutil.copy(ROOT / "docs/other-models.md", root / "docs")
    (root / MODELS / "RX_NEW_US.json").write_text(json.dumps(NEW))
    return root


def git(root: Path, *args: str) -> None:
    who = ("-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null")
    subprocess.run(["git", "-C", root, *who, *args], check=True, capture_output=True)


@pytest.mark.skipif(shutil.which("git") is None, reason="needs Git")
def test_what_an_older_copy_of_the_app_takes_away(project):
    """Somebody pasted their file over the one that is there. Theirs is from before the project got the rest."""
    file = project / MODELS / "RX_NEW_US.json"
    git(project, "init", "-b", "main")
    git(project, "add", ".")
    git(project, "commit", "-m", "Everything")
    git(project, "switch", "-c", "model-12")
    assert "None in how it is read" in check(file, project)[1]
    course = {"at": 9, "values": {"0x03": "normal", "0x0C": "Nonna's Quilt"}}
    file.write_text(json.dumps({**NEW, "fields": {"course": course}, "samples": []}))
    git(project, "commit", "-am", "From the page on GitHub")
    code, said = check(file, project)
    todo = said.partition("To do:")[2].partition("Good to know:")[0]
    assert code == 0 and "It takes away what the file in the project has: course 0x05 towels, child_lock, 1 of the samples" in todo, said
    assert "course 0x0C: nothing becomes Nonna's Quilt" in said and "child_lock: taken away" in said
    # What main has already was thought about there.
    alone = project / MODELS / "BDH_D30007_US.json"
    assert '"unlisted"' in alone.read_text() and "To do:" not in check(alone, project)[1]


def test_without_git_it_says_that_nothing_was_compared(project):
    code, said = check(project / MODELS / "RX_NEW_US.json", project)
    assert code == 0 and "It couldn't be compared with the file in main" in said
