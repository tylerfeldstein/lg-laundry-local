"""One format for every log line, so that a pasted log can be read by anyone (docs/logs.md):

    <part> | <appliance> | <event> | <what happened> | <name>=<value> ...

Home Assistant puts the time and the level in front. The lines are safe to post: an appliance is its kind and the last four
characters of its id, addresses keep only their last number, and server names from configuration.yaml are left out.

No Home Assistant imports, so it can be tested on its own.
"""

from __future__ import annotations

from collections import deque
from datetime import datetime, timezone
import json
import logging
import re

RECENT: deque[str] = deque(maxlen=1000)  # the latest lines, for the diagnostics file

_UUID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", re.IGNORECASE)
_MAC = re.compile(r"\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b", re.IGNORECASE)
_IPV4 = re.compile(r"\b(?:\d{1,3}\.){3}(\d{1,3})\b")
_IPV6 = re.compile(r"(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])", re.IGNORECASE)
_kinds: dict[str, str] = {}  # by appliance id
_hidden: dict[str, str] = {}


def know(did: str, kind: str) -> None:
    """From now on the appliance is called `kind` in the log."""
    _kinds[did.lower()] = kind


def hide(value: str | None, name: str) -> None:
    """Write <name> wherever this value would appear."""
    if value:
        _hidden[value] = f"<{name}>"


def tag(did: str) -> str:
    return f"{_kinds.get(did.lower(), 'appliance')}-{did[-4:].lower()}"


def safe(text: object) -> str:
    out = str(text)
    for value, name in sorted(_hidden.items(), key=lambda item: -len(item[0])):
        out = out.replace(value, name)
    out = _UUID.sub(lambda m: tag(m[0]), out)
    out = _MAC.sub("<mac>", out)
    out = _IPV4.sub(r"x.x.x.\1", out)
    out = _IPV6.sub("<ipv6>", out)
    return " ".join(out.split())  # one line


def _value(value: object) -> str:
    if value is None:
        return "-"
    if isinstance(value, bool):
        return "yes" if value else "no"
    text = safe(value)
    return json.dumps(text, ensure_ascii=False) if not text or re.search(r'[\s|="]', text) else text


class Log:
    def __init__(self, part: str) -> None:
        self.part = part
        self._logger = logging.getLogger(f"{__package__}.{part}")

    def line(self, event: str, message: str, did: str | None = None, **details) -> str:
        fields = [self.part, tag(did) if did else "-", event, safe(message).replace("|", "/")]
        return " | ".join([*fields, " ".join(f"{k}={_value(v)}" for k, v in details.items()) or "-"])

    def _write(self, level: int, event: str, message: str, did: str | None, details: dict, exc_info: bool = False) -> None:
        enabled = self._logger.isEnabledFor(level)
        if level < logging.INFO and not enabled:
            return
        line = self.line(event, message, did, **details)
        RECENT.append(f"{datetime.now(timezone.utc).isoformat(timespec='seconds')} {logging.getLevelName(level)} {line}")
        if enabled:
            self._logger.log(level, "%s", line, exc_info=exc_info)

    def debug(self, event: str, message: str, did: str | None = None, **details) -> None:
        self._write(logging.DEBUG, event, message, did, details)

    def info(self, event: str, message: str, did: str | None = None, **details) -> None:
        self._write(logging.INFO, event, message, did, details)

    def warning(self, event: str, message: str, did: str | None = None, **details) -> None:
        self._write(logging.WARNING, event, message, did, details)

    def error(self, event: str, message: str, did: str | None = None, **details) -> None:
        self._write(logging.ERROR, event, message, did, details)

    def exception(self, event: str, message: str, did: str | None = None, **details) -> None:
        self._write(logging.ERROR, event, message, did, details, exc_info=True)
