"""The decoding tool (setup-tool/src/decode.ts) with a real Home Assistant and a simulated dryer of an unknown model.

    python3 tests/end-to-end/decode.py

This script is the person at the machine: it reads the tool's questions, turns the simulated dial, and types the answers.
At the end Home Assistant has to show every setting right. Needs Docker, Node 22.18 or later and `pip install cryptography`.
"""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import re
import signal
import sys
import tempfile

from run import ALIAS, ROOT, Appliance, Home, _mqtt, aabb, check_log, expect

DID = "00000000-0000-4000-8000-000000000009"
OFF, IDLE, PAUSED, DRYING, COOLING, DONE = 0x00, 0x21, 0x22, 0x31, 0x32, 0x40
STATE, LEFT, TOTAL, COURSE, LEVEL, HEAT, FLAGS, BEFORE, COUNTER = 2, 4, 6, 9, 11, 12, 14, 20, 22
COURSES = [("Normal", 3, 65), ("Heavy Duty", 5, 80), ("Towels", 6, 95), ("Nonna's Quilt", 9, 130)]
LEVELS = [("Damp", 1), ("Normal", 2), ("Very", 4)]
HEATS = [("Low", 2), ("Medium", 3), ("High", 5)]
WRINKLE, LIGHT_OFF = 0x10, 0x02


class Dryer:
    def __init__(self) -> None:
        self.rec = bytearray(26)
        self.rec[:2] = b"\x7a\x11"
        self.rec[FLAGS] = 0x44 | LIGHT_OFF
        self.appliance = Appliance("dryer", DID, "RX_UNKNOWN_1", log=lambda *_: None)
        self.lists = {"course": list(COURSES), "level": list(LEVELS), "heat": list(HEATS)}
        self.options = ["Wrinkle Care", "Drum light"]
        self.phases: asyncio.Task | None = None
        self.state(IDLE)
        self.course("Normal")

    def send(self) -> None:
        self.rec[COUNTER] = (self.rec[COUNTER] + 1) & 0xFF
        self.appliance.frames = [aabb(f"30eb{len(self.rec):04x}{self.rec.hex()}")]
        if self.appliance.deployed.is_set():
            self.appliance.report()

    def state(self, code: int) -> None:
        self.rec[BEFORE], self.rec[STATE] = self.rec[STATE], code
        self.send()

    def time(self, at: int, value: int) -> None:
        self.rec[at], self.rec[at + 1] = divmod(value, 60)

    def course(self, name: str) -> int:
        _, code, minutes = next(c for c in COURSES if c[0] == name)
        self.rec[COURSE], self.rec[LEVEL], self.rec[HEAT] = code, 2, 3
        self.time(LEFT, minutes)
        self.time(TOTAL, minutes)
        self.send()
        return minutes

    async def cycle(self) -> None:
        for code, left in ((DRYING, 40), (DRYING, 33), (COOLING, 9), (COOLING, 4), (DONE, 0)):
            await asyncio.sleep(2.5)
            self.time(LEFT, left)
            if self.rec[STATE] != code:
                self.state(code)
            self.send()

    def answer(self, question: str) -> str:
        """What someone does and types at this question. The last line of the output is the question."""
        q = question.lower()
        if "the first course" in q:
            self.course("Normal")
        elif "the first one" in q:
            self.rec[LEVEL if "damp" in q else HEAT] = 1 if "damp" in q else 2
            self.send()
        elif q.startswith("course "):
            if self.lists["course"]:
                name = self.lists["course"].pop(0)[0]
                self.course(name)
                return name
        elif q.startswith("  time on the display"):
            return f"{self.rec[LEFT]}:{self.rec[LEFT + 1]:02d}"
        elif q.startswith("dry level ") or q.startswith("temperature "):
            kind, at = ("level", LEVEL) if q.startswith("dry") else ("heat", HEAT)
            if self.lists[kind]:
                name, self.rec[at] = self.lists[kind].pop(0)
                self.send()
                return name
        elif q.startswith("name of an option"):
            return self.options.pop(0) if self.options else ""
        elif "make sure" in q or "switch " in q:
            on = " on, and" in q
            bit = WRINKLE if "wrinkle" in q else LIGHT_OFF
            if on == (bit == WRINKLE):
                self.rec[FLAGS] |= bit
            else:
                self.rec[FLAGS] &= ~bit
            self.send()
        elif "press start on" in q:
            self.time(LEFT, 41)
            self.time(TOTAL, 41)
            self.state(DRYING)
        elif "press pause" in q:
            self.state(PAUSED)
        elif "press start again" in q:
            self.state(DRYING)
            self.phases = asyncio.create_task(self.cycle())
        elif q.startswith("number"):
            return {DRYING: "drying", COOLING: "Cooling", DONE: "done"}[self.rec[STATE]]
        elif "turn the appliance off" in q:
            self.state(OFF)
        elif not re.match(r"time dry|its name|delay |press enter when it is ready|\n?use it in home assistant", q):
            raise AssertionError(f"the tool asked something unexpected: {question!r}")
        return ""


async def talk(home: Home, dryer: Dryer, captures: str) -> str:
    tool = await asyncio.create_subprocess_exec(
        "node", str(ROOT / "setup-tool/src/decode.ts"), "--url", home.url,
        stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
        env={**os.environ, "HA_TOKEN": home.token, "THINQ_CAPTURES_DIR": captures},
    )
    said = ""
    seen = 0
    try:
        while True:
            try:
                part = await asyncio.wait_for(tool.stdout.read(4096), 0.2)
                if not part:
                    break
                said += part.decode()
            except TimeoutError:
                question = said[seen:].rpartition("\n")[2]
                if question.strip():
                    seen = len(said)
                    answer = dryer.answer(question)
                    said += f"{answer}\n"
                    seen = len(said)
                    tool.stdin.write(f"{answer}\n".encode())
        assert await tool.wait() == 0, said[-3000:]
        return said
    except BaseException:
        print(said[-4000:])
        raise
    finally:
        if tool.returncode is None:
            tool.kill()


async def main(home: Home) -> None:
    dryer = Dryer()

    async def live() -> None:
        server = await dryer.appliance.enroll(("127.0.0.1", home.ports[443]))
        await _mqtt(dryer.appliance, server, home.ports[8886])

    task = asyncio.create_task(live())
    try:
        await asyncio.wait_for(dryer.appliance.deployed.wait(), 40)
        with tempfile.TemporaryDirectory() as captures:
            said = await asyncio.wait_for(talk(home, dryer, captures), 240)
            print(said[said.index("Done. Found") :])
            file = json.loads((Path(captures) / "RX_UNKNOWN_1.json").read_text())
            log = next(Path(captures).glob("decode-*.log")).read_text()
        fields = file["fields"]
        assert (file["state"]["at"], file["remaining"], file["total"]) == (STATE, {"at": LEFT, "as": "h:m"}, {"at": TOTAL, "as": "h:m"}), file
        assert {k: f["at"] for k, f in fields.items()} == {
            "course": COURSE, "dry_level": LEVEL, "temperature_setting": HEAT, "wrinkle_care": FLAGS, "drum_light": FLAGS,
        }, fields
        assert fields["course"]["values"]["0x09"] == "Nonna's Quilt" and fields["drum_light"]["inverted"], fields
        assert "Not found" not in said and "Not certain" not in said, said[-1500:]
        for text in log.splitlines():
            assert len(text.split(" | ")) == 5, text
        for private in (home.token, "00000000-0000", "127.0.0.1", "Test dryer"):
            assert private not in log, private
        assert "Paste it here" not in said and home.token not in said
        print("ok  the model file has every setting in its place, and the tool's log nothing private")

        # Something it wasn't shown in this combination.
        dryer.state(IDLE)
        dryer.course("Towels")
        dryer.rec[HEAT] = 5
        dryer.rec[FLAGS] = 0x44 | WRINKLE
        dryer.send()
        run = asyncio.to_thread
        for entity, value in (
            ("sensor.test_dryer_status", "idle"), ("sensor.test_dryer_course", "towels"), ("sensor.test_dryer_temperature", "high"),
            ("sensor.test_dryer_dry_level", "normal"), ("binary_sensor.test_dryer_wrinkle_care", "on"), ("binary_sensor.test_dryer_drum_light", "on"),
        ):
            await run(expect, home, entity, value)
        dryer.course("Nonna's Quilt")
        await run(expect, home, "sensor.test_dryer_course", "Nonna's Quilt")
        dryer.state(COOLING)
        await run(expect, home, "sensor.test_dryer_status", "cooling")
        check_log(home.logs())
    finally:
        task.cancel()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))
    house = Home(f"lg_laundry:\n  appliances:\n    - {{id: {DID}, name: Test dryer, type: dryer}}\n")
    try:
        house.start(443, 8886, args=("--network-alias", ALIAS["common"]))
        asyncio.run(main(house))
        print("PASSED: the decoding tool")
    except BaseException:
        print(house.logs()[-3000:])
        raise
    finally:
        house.close()
