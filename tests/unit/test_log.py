"""Every log line has the same form and is safe to post in public."""

from __future__ import annotations

import logging
from pathlib import Path
import re

from lg_laundry import log

DID = "01234567-89ab-cdef-0123-456789abcdef"
SOURCE = Path(log.__file__).parent


def test_form(caplog):
    caplog.set_level(logging.DEBUG)
    log.know(DID, "washer")
    log.Log("hub").info("state", "The appliance's | state\nchanged", DID, state="done", total=71, own=False, model=None, note="two words")
    line = caplog.messages[0]
    assert line == "hub | washer-cdef | state | The appliance's / state changed | state=done total=71 own=no model=- note=\"two words\""
    assert log.RECENT[-1].endswith(line) and re.match(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00 INFO hub ", log.RECENT[-1])
    log.Log("hub").warning("x", "No appliance")
    assert caplog.messages[1] == "hub | - | x | No appliance | -"


def test_nothing_private():
    log.hide("mqtt.example.org", "your server")
    line = log.Log("mqtt").line(
        "x", f"{DID.upper()} from 192.168.1.23 and fe80::1:2:3:4 at 00:11:22:aa:bb:cc on mqtt.example.org:8883", DID, peer="10.1.2.3"
    )
    for private in (DID, DID.upper(), "192.168", "fe80", "00:11", "example.org", "10.1"):
        assert private not in line
    assert "from x.x.x.23" in line and "peer=x.x.x.3" in line and "<your server>:8883" in line


def test_info_is_kept_for_the_diagnostics_file_even_when_home_assistant_does_not_log_it(caplog):
    caplog.set_level(logging.WARNING)
    log.Log("hub").info("kept", "x")
    log.Log("hub").debug("not_kept", "x")
    assert not caplog.messages
    assert "| kept |" in log.RECENT[-1]


def test_every_part_uses_it():
    for file in SOURCE.rglob("*.py"):
        text = file.read_text()
        assert file.name == "log.py" or not re.search(r"\blogging\b|\bprint\(", text), file
