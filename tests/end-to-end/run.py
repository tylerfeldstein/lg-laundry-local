"""lg_laundry in a real Home Assistant (Docker), with simulated appliances (tests/simulator). Needs Docker and
`pip install cryptography`:

    python3 tests/end-to-end/run.py                          the built-in server
    python3 tests/end-to-end/run.py changes                  machines are added, renamed and removed, and stay connected
    python3 tests/end-to-end/run.py proxy nginx              the built-in MQTT server behind your own proxy
    python3 tests/end-to-end/run.py broker 2                 your own Mosquitto (that version), HTTPS from the integration
    python3 tests/end-to-end/run.py broker 2.0 nginx         your own Mosquitto and proxy (nginx, caddy or traefik)

HA_IMAGE picks another Home Assistant.
"""

from __future__ import annotations

import asyncio
import concurrent.futures
import contextlib
import json
import os
from pathlib import Path
import random
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tests/simulator"))
from appliance import Appliance  # noqa: E402

IMAGE = os.environ.get("HA_IMAGE", "ghcr.io/home-assistant/home-assistant:stable")
WASHER, DRYER, SMALL, NEW, ODD, FORM = (f"00000000-0000-4000-8000-00000000000{n}" for n in range(1, 7))
WM4000_WASHING = (
    "aa6020ec002b00040d0f0f2e000000000000000038003800000000032469000000023b0400000000200000100040010000002b00040d0f0f2e00000000"
    "00000000280028000000000b0369030000023b040000000020000010004001000001bb"
)
RC90_DRYING = "AA3C30EC0019020224030007000401020000000000050000AD0100000071000019020224030007000401030000000000050000AE010000007100A5BB"
NODE = os.environ.get("NODE_IMAGE", "node:26-trixie-slim")
ALIAS = {"common": "common.lgthinq.com", "mqtt": "lg-mqtt.home.arpa"}
APPLIANCES = f"""
  appliances:
    - {{id: {WASHER}, name: Washer, type: washer}}
    - {{id: {DRYER}, name: Dryer, type: dryer}}
    - {{id: {SMALL}, name: Small dryer, type: dryer}}
    - {{id: {ODD}, name: Odd dryer, type: dryer}}
    - {{id: {FORM}, name: Form dryer, type: dryer}}
"""


def aabb(body: str) -> str:
    raw = bytes.fromhex(body)
    head = bytes([0xAA, len(raw) + 4]) + raw
    return (head + bytes([(sum(head) & 0xFF) ^ 0x55, 0xBB])).hex()


def odd_form(record: str, counter: int) -> str:
    """A long message that isn't in one of the forms the integration knows."""
    length = len(record) // 2 + 14
    return f"aaff300a{length:04x}{counter:02x}0001007701{record}00bb"


def fixture(name: str) -> str:
    for line in (ROOT / "tests/recordings" / name).read_text().splitlines():
        if len(data := json.loads(line).get("data", "")) > 60 and (name.startswith("dryer") or "200A0042" in data.upper()):
            return data
    raise LookupError(name)


def docker(*args: str, check: bool = True) -> str:
    result = subprocess.run(["docker", *args], capture_output=True, text=True, errors="replace")
    if check and result.returncode:
        raise RuntimeError(f"docker {args[0]}: {result.stderr[-1500:]}")
    return result.stdout + (result.stderr if args[0] == "logs" else "")


class Home:
    """One Home Assistant and whatever stands next to it, on a network of their own."""

    def __init__(self, config: str, http: str = "", installed: bool = True):
        self.id = f"lg-e2e-{os.getpid()}-{int(time.time()) % 10000}"
        self.dir = Path(tempfile.mkdtemp(prefix="lg-e2e-"))
        self.containers: list[str] = []
        self.ports: dict[int, int] = {}
        self.token = None
        docker("network", "create", self.id)
        (self.dir / "ha/custom_components").mkdir(parents=True)
        if installed:
            shutil.copytree(ROOT / "custom_components/lg_laundry", self.dir / "ha/custom_components/lg_laundry")
        (self.dir / "ha/configuration.yaml").write_text(
            f"http:\n{http}frontend:\napi:\nconfig:\ndiagnostics:\nlogger:\n  default: warning\n  logs:\n    custom_components.lg_laundry: debug\n{config}"
        )

    def setup_tool_check(self) -> None:
        """The setup tool's --check on Linux, on the same network, where Docker's DNS gives out the names below."""
        said = subprocess.run(
            ["docker", "run", "--rm", "--network", self.id, "-v", f"{ROOT}/setup-tool:/tool:ro", "-e", "THINQ_CAPTURES_DIR=/tmp/c"]
            + ["-e", "THINQ_PKI_DIR=/tmp/p", NODE, "node", "/tool/src/setup.ts", "--check"],
            capture_output=True, text=True, timeout=60,
        )
        assert said.returncode == 0, said.stdout + said.stderr
        print("ok  the setup tool's check on Linux:\n" + "\n".join("      " + x for x in said.stdout.splitlines() if x.startswith("ok")))

    def run(self, name: str, image: str, *args: str, command: tuple[str, ...] = (), network: str | None = None) -> str:
        container = f"{self.id}-{name}"
        self.containers.append(container)
        docker("run", "-d", "--name", container, "--network", network or self.id, "--network-alias", name, *args, image, *command)
        return container

    def publish(self, *ports: int) -> list[str]:
        """Docker options for `ports`. The port on this machine is chosen here, so that it stays after a restart."""
        # Below the ports that systems give to outgoing connections, and all held until the last one is chosen: a port that
        # is let go too early can be taken before Docker gets to it.
        with contextlib.ExitStack() as held:
            for port in ports:
                probe = held.enter_context(socket.socket())
                while True:
                    try:
                        probe.bind(("127.0.0.1", number := random.randint(20000, 32000)))
                        break
                    except OSError:
                        continue
                self.ports[port] = number
        return [a for p in ports for a in ("-p", f"127.0.0.1:{self.ports[p]}:{p}")]

    def start(self, *ports: int, args: tuple[str, ...] = (), network: str | None = None) -> None:
        self.run("ha", IMAGE, *args, "-v", f"{self.dir}/ha:/config", *self.publish(8123, *ports), network=network)
        self.url = f"http://127.0.0.1:{self.ports[8123]}"
        self.wait_for_ha()

    def restart(self) -> None:
        docker("restart", "-t", "20", f"{self.id}-ha")
        self.wait_for_ha()

    def wait_for_ha(self) -> None:
        # Home Assistant drops the first address once it is set up, and the second needs the token.
        path = "/api/config" if self.token else "/api/onboarding"
        until(lambda: self.api("GET", path) is not None, 90, "Home Assistant to start")
        if self.token is None:
            user = {"name": "t", "username": "t", "password": "e2e-only", "language": "en", "client_id": self.url}
            code = self.api("POST", "/api/onboarding/users", user)["auth_code"]
            form = f"grant_type=authorization_code&code={code}&client_id={self.url}".encode()
            with urllib.request.urlopen(f"{self.url}/auth/token", form, timeout=10) as reply:
                self.token = json.load(reply)["access_token"]
            # The rest of the welcome screens; until then every page leads there.
            for step in ("core_config", "analytics"):
                self.api("POST", f"/api/onboarding/{step}", {})
            self.api("POST", "/api/onboarding/integration", {"client_id": self.url, "redirect_uri": self.url})
        until(lambda: (self.api("GET", "/api/config") or {}).get("state") == "RUNNING", 60, "Home Assistant to run")

    def api(self, method: str, path: str, body=None):
        request = urllib.request.Request(self.url + path, method=method, data=json.dumps(body).encode() if body is not None else None)
        request.add_header("Content-Type", "application/json")
        if self.token:
            request.add_header("Authorization", f"Bearer {self.token}")
        try:
            with urllib.request.urlopen(request, timeout=10) as reply:
                return json.load(reply)
        except urllib.error.HTTPError as err:
            return None if err.code in (401, 404, 502) else (_ for _ in ()).throw(RuntimeError(f"{path}: {err} {err.read()[:300]}"))
        except (OSError, ValueError):
            return None

    def state(self, entity: str) -> str | None:
        return (self.api("GET", f"/api/states/{entity}") or {}).get("state")

    def logs(self) -> str:
        return docker("logs", f"{self.id}-ha", check=False)

    def close(self) -> None:
        for container in self.containers:
            docker("rm", "-f", "-v", container, check=False)
        docker("network", "rm", self.id, check=False)
        docker("run", "--rm", "-v", f"{self.dir}:/d", "--entrypoint", "sh", IMAGE, "-c", "rm -rf /d/*", check=False)
        shutil.rmtree(self.dir, ignore_errors=True)


def until(condition, seconds: float, what: str) -> None:
    end = time.monotonic() + seconds
    while not condition():
        if time.monotonic() > end:
            raise AssertionError(f"gave up waiting for {what}")
        time.sleep(0.5)


def expect(home: Home, entity: str, value: str, seconds: float = 30) -> None:
    until(lambda: home.state(entity) == value, seconds, f"{entity} to be {value} (it is {home.state(entity)})")
    print(f"ok  {entity} = {value}")


def appliances() -> list[Appliance]:
    return [
        Appliance("washer", WASHER, "F3P2CYUBE__", [WM4000_WASHING]),
        Appliance("dryer", DRYER, frames=[fixture("dryer-normal.jsonl")], needs_reconnect=True),
        Appliance("dryer", SMALL, "RC90V9_WW", [RC90_DRYING]),
        Appliance("dryer", ODD, "ODD_MODEL", [aabb("30eb0030" + "01" * 48)]),
        Appliance("dryer", NEW, "RV13_NEW", []),
        Appliance("dryer", FORM, "FORM_MODEL", [aabb("307200c90102"), odd_form("0101050405" + "00" * 25, 1)]),
    ]


async def check(home: Home, https: int, mqtt: int) -> None:
    """The same for both ways: every appliance sets itself up and the right things appear in Home Assistant."""
    machines = appliances()
    before = len(home.logs())

    async def live(machine: Appliance) -> None:
        # The MQTT port inside the container is another one on this machine.
        server = await machine.enroll(("127.0.0.1", https))
        machine.server = server
        while True:
            try:
                await _mqtt(machine, server, mqtt)
            except OSError:
                pass  # Home Assistant is restarting
            await asyncio.sleep(1)

    tasks = [asyncio.create_task(live(m)) for m in machines]
    run = asyncio.to_thread
    try:
        await run(expect, home, "sensor.washer_status", "washing")
        await run(expect, home, "sensor.washer_course", "normal")
        await run(expect, home, "sensor.dryer_status", "drying")
        await run(expect, home, "sensor.small_dryer_status", "drying")
        await run(expect, home, "sensor.small_dryer_time_remaining", "156")
        await run(expect, home, "sensor.odd_dryer_status", "unknown")
        await run(expect, home, "sensor.small_dryer_dry_level", "extra")
        assert home.state("sensor.odd_dryer_course") is None, "no settings before it is known how to read them"
        await run(until, lambda: "| unknown_layout |" in home.logs(), 40, "the warning about the unknown layout")
        await run(until, lambda: "| new_appliance |" in home.logs(), 40, "the message about the new appliance")
        await asyncio.wait_for(machines[4].deployed.wait(), 40)  # its Wi-Fi light stops blinking before it is configured
        print("ok  warnings for the unknown layout and the appliance that isn't configured")
        with urllib.request.urlopen(home.url, timeout=10) as page:
            card = page.read().decode().partition('/lg_laundry/laundry-machine-card.js')[2].partition('"')[0]
        assert card.startswith("?v="), f"{page.url} doesn't load the card"
        for file in (f"laundry-machine-card.js{card}", f"laundry-machine-3d.js{card}", "washer.png", "dryer.png", "washer.svg", "dryer.svg"):
            with urllib.request.urlopen(f"{home.url}/lg_laundry/{file}", timeout=10) as reply:
                assert reply.status == 200
        print("ok  the card is loaded and served")
        entry = next(e for e in home.api("GET", "/api/config/config_entries/entry") if e["domain"] == "lg_laundry")
        report = json.dumps(home.api("GET", f"/api/diagnostics/config_entry/{entry['entry_id']}")["data"])
        assert "ODD_MODEL" in report and "30eb0030" in report and "RV13_NEW" in report, report[:500]
        assert "| registered |" in report, "the log lines are in the diagnostics file"
        assert "secret-ssid" not in report and "00000000-0000" not in report, report[:2000]
        await run(model_file, home)
        await run(unknown_form, home, machines[5])
        await run(changing_settings, home)
        # As after an update that no longer has the file it extends.
        broken = {"models": ["RC90V9_WW"], "extends": "NOT_THERE_ANY_MORE", "fields": {}}
        (home.dir / "ha/lg_laundry_models/RC90V9_WW.json").write_text(json.dumps(broken))
        print("ok  diagnostics have the frames, without uuids or the Wi-Fi's name")
        for machine in machines:
            machine.deployed.clear()
        await run(home.restart)
        await asyncio.wait_for(asyncio.gather(*(m.deployed.wait() for m in machines if m is not machines[4])), 40)
        await run(expect, home, "sensor.dryer_status", "drying")
        await run(expect, home, "sensor.odd_dryer_course", "Cotton + Extra")
        await run(expect, home, "sensor.form_dryer_status", "drying")
        await run(expect, home, "sensor.small_dryer_dry_level", "extra")
        await run(until, lambda: "| model_file_skipped |" in home.logs(), 10, "the warning about a model file that can't be used")
        about = {a["name"]: a for a in home.api("GET", "/api/lg_laundry/appliances")["appliances"]}
        assert "NOT_THERE_ANY_MORE" in about["Small dryer"]["file_problem"] and about["Form dryer"]["file_problem"] is None, about
        left = await run(settings_of, home)
        assert left == {"sensor.form_dryer_course": "Cotton + Extra", "sensor.form_dryer_status_2": "5"}, left
        print("ok  a model file that can't be used any more leaves the machine readable, and settings that are gone stay gone")
        print("ok  all appliances are back after a restart of Home Assistant, with the CA they were set up with")
        assert not [t for t in tasks if t.done()], [t.exception() for t in tasks if t.done()]
        errors = [x for x in home.logs()[before:].splitlines() if (" ERROR " in x and "| file=RC90V9_WW.json reason=" not in x) or "Traceback" in x]
        assert not errors, "\n".join(errors)
        check_log(home.logs())
    finally:
        for task in tasks:
            task.cancel()


def model_file(home: Home) -> None:
    """What the decoding tool does at the end: the file is used at once, and still there after a restart."""
    about = {a["name"]: a for a in home.api("GET", "/api/lg_laundry/appliances")["appliances"]}
    assert about["Small dryer"]["listed"] and about["Odd dryer"]["model_file"] is None, about
    said = home.api("GET", f"/api/lg_laundry/appliances/{ODD}/records")
    assert said["records"][-1]["data"] == "01" * 48, said
    # It only answers. When something was entered in the setup, it is asked at once instead of every two seconds.
    assert said["pushes"] is False, said
    for _ in range(3):
        home.api("GET", f"/api/lg_laundry/appliances/{ODD}/records?fresh")
        until(lambda: home.api("GET", f"/api/lg_laundry/appliances/{ODD}/records?after={said['last']}")["age"] < 0.5, 5, "its answer")
    file = {
        "models": ["ODD_MODEL"], "kind": "dryer", "size": 48, "state": {"at": 0, "values": {"0x00": "off", "0x01": "drying"}},
        "remaining": {"at": 1, "as": "h:m"},
        "fields": {"course": {"at": 3, "values": {"0x01": "Cotton + Extra"}}, "water_level": {"at": 5, "name": "Water level"}},
    }
    # One for a status of another length says so, and isn't in the log as the file the machine is read with.
    home.api("POST", "/api/lg_laundry/model", {**file, "size": 47})
    until(lambda: "| model_file_unfit |" in home.logs(), 40, "the warning about a model file that doesn't fit")
    assert not [x for x in home.logs().splitlines() if "| layout |" in x and "file=ODD_MODEL" in x]
    assert home.state("sensor.odd_dryer_status") == "unknown"
    saved = home.api("POST", "/api/lg_laundry/model", file)
    # That one couldn't be used, so it could be something the user wrote, and is kept.
    assert saved == {"file": "lg_laundry_models/ODD_MODEL.json", "old": "lg_laundry_models/ODD_MODEL.json.old"}, saved
    assert json.loads((home.dir / "ha/lg_laundry_models/ODD_MODEL.json.old").read_text())["size"] == 47
    saved = home.api("POST", "/api/lg_laundry/model", file)
    assert saved == {"file": "lg_laundry_models/ODD_MODEL.json"}, saved
    expect(home, "sensor.odd_dryer_status", "drying")
    expect(home, "sensor.odd_dryer_time_remaining", "61")
    expect(home, "sensor.odd_dryer_course", "Cotton + Extra")
    expect(home, "sensor.odd_dryer_water_level", "1")
    try:
        home.api("POST", "/api/lg_laundry/model", {**file, "models": ["../../x"]})
        raise AssertionError("a bad model file was taken")
    except RuntimeError as err:
        assert "400" in str(err), err
    token, home.token = home.token, None
    assert home.api("GET", "/api/lg_laundry/appliances") is None, "only with a token"
    home.token = token
    print("ok  a model file adds the settings of an unknown model at once")


FORM_FILE = {
    "models": ["FORM_MODEL"], "kind": "dryer", "state": {"at": 6, "values": {"0x00": "off", "0x01": "drying"}}, "remaining": {"at": 7, "as": "h:m"},
}


def unknown_form(home: Home, machine: Appliance) -> None:
    """A machine whose messages have a form that nobody has seen: the setup app gets them, and says where the status is."""
    path = f"/api/lg_laundry/appliances/{FORM}/records"
    said = home.api("GET", path)
    assert said["records"] == [] and len(said["frames"]) == 2 and said["age"] is None, said
    likely = said["messages"][0]
    assert likely["starts"] == "30 0A 00 2C" and likely["body"].endswith("0101050405" + "00" * 25), said["messages"]
    # Something changes on the machine, and only that comes the next time.
    machine.frames = [machine.frames[0], odd_form("0101050406" + "00" * 25, 2)]
    until(lambda: home.api("GET", f"{path}?after={said['last']}")["frames"], 20, "the next message")
    more = home.api("GET", f"{path}?after={said['last']}")
    assert [f["starts"] for f in more["frames"]] == ["30 0A 00 2C"] and more["messages"][0]["answers"], more
    FORM_FILE.update(record=likely["record"], size=likely["record"]["size"])
    sample = {"data": more["frames"][0]["body"][2 * likely["record"]["at"] :], "reads": {"state": "drying", "remaining": 65}}
    home.api("POST", "/api/lg_laundry/model", {**FORM_FILE, "samples": [sample]})
    expect(home, "sensor.form_dryer_status", "drying")
    expect(home, "sensor.form_dryer_time_remaining", "65")
    now = home.api("GET", f"{path}?after={more['last']}")
    assert len(now["records"]) == 2 and "frames" not in now, f"what it sent before is read too: {now}"
    print("ok  a status in a message of an unknown form")


def settings_of(home: Home) -> dict[str, str]:
    every = ("status", "running", "time_remaining", "cycle_time", "progress", "finishes_at")
    return {
        s["entity_id"]: s["state"] for s in home.api("GET", "/api/states")
        if ".form_dryer_" in s["entity_id"] and s["entity_id"].partition("form_dryer_")[2] not in every
    }


def changing_settings(home: Home) -> None:
    """Someone names things, changes their mind, and takes them back, faster than Home Assistant makes the entities."""
    level = {"name": "Level", "at": 10}

    def save(fields: dict) -> None:
        home.api("POST", "/api/lg_laundry/model", {**FORM_FILE, "fields": fields})

    def there(wanted: dict[str, str]) -> None:
        until(lambda: settings_of(home) == wanted, 20, f"{wanted} (it is {settings_of(home)})")

    save({"level": {**level, "values": {"0x06": "Half full", "0x05": "Low"}}})
    there({"sensor.form_dryer_level": "Half full"})
    save({"level": {**level, "values": {"0x05": "Low"}}})  # a code without a name
    there({"sensor.form_dryer_level": "unknown"})
    save({"level": level})
    there({"sensor.form_dryer_level": "6"})
    save({"level": {**level, "name": "Water level", "unit": "min"}})  # another name, and the entity keeps its id
    there({"sensor.form_dryer_level": "6"})
    about = home.api("GET", "/api/states/sensor.form_dryer_level")["attributes"]
    assert about["friendly_name"] == "Form dryer Water level" and about["unit_of_measurement"] == "min", about
    save({"level": {"name": "Level", "at": 10, "bit": "0x02"}})  # on or off, so it is another kind of entity
    there({"binary_sensor.form_dryer_level": "on"})
    save({"child_lock": {"at": 10, "bit": "0x01"}, "steam": {"at": 10, "values": {"0x06": "Much"}, "name": "Steam"}})
    there({"binary_sensor.form_dryer_child_lock": "off", "sensor.form_dryer_steam": "Much"})
    # Called like something that every machine has.
    last = {"course": {"at": 9, "values": {"0x04": "Cotton + Extra"}}, "status": {"name": "Status", "at": 8}}
    turns = [{"level": level}, {"level": {**level, "values": {"0x06": "Six"}}}, {}, {"level": {**level, "bit": "0x02"}}, last]
    with concurrent.futures.ThreadPoolExecutor(8) as pool:
        list(pool.map(save, turns * 6))
    save(last)
    there({"sensor.form_dryer_course": "Cotton + Extra", "sensor.form_dryer_status_2": "5"})
    home.api("DELETE", "/api/lg_laundry/model?model=FORM_MODEL")
    there({})
    expect(home, "sensor.form_dryer_status", "unknown")
    assert home.api("GET", f"/api/lg_laundry/appliances/{FORM}/records")["frames"], "it can be looked at again"
    save(last)
    there({"sensor.form_dryer_course": "Cotton + Extra", "sensor.form_dryer_status_2": "5"})
    expect(home, "sensor.form_dryer_status", "drying")
    print("ok  settings follow a model file that changes, and nothing of the old ones is left")


def check_log(text: str) -> None:
    """Every line of ours has the same form and nothing private."""
    lines = [x.split("] ", 1)[1] for x in text.splitlines() if "[custom_components.lg_laundry" in x]
    assert len(lines) > 20
    for line in lines:
        assert len(line.split(" | ")) == 5, line
    for private in ("00000000-0000", "secret-ssid", "lg-mqtt.home.arpa"):
        assert not [x for x in lines if private in x], private
    print(f"ok  {len(lines)} log lines, all in one form, without ids, addresses or names")


async def _mqtt(machine: Appliance, server: str, port: int) -> None:
    host = server.removeprefix("ssl://").rpartition(":")[0]
    await machine.run_mqtt(f"ssl://{host}:{port}", "127.0.0.1")


def built_in() -> None:
    home = Home(f"lg_laundry:{APPLIANCES}")
    try:
        home.start(443, 8886, args=("--network-alias", ALIAS["common"]))
        home.setup_tool_check()
        assert "Made a new CA" in home.logs()
        asyncio.run(check(home, home.ports[443], home.ports[8886]))
        print("PASSED: built-in server")
    except BaseException:
        print(home.logs()[-6000:])
        raise
    finally:
        home.close()


async def changes(home: Home) -> None:
    """What the setup changes while machines are connected cuts none of them off."""
    washing = fixture("washer-towels-extra-rinse.jsonl")
    machines = [Appliance("washer", WASHER, "FATIU21019", [washing]), Appliance("dryer", DRYER, frames=[fixture("dryer-normal.jsonl")])]
    times: dict[str, int] = {}

    async def live(machine: Appliance) -> None:
        server = await machine.enroll(("127.0.0.1", home.ports[443]))
        while True:
            times[machine.did] = times.get(machine.did, 0) + 1
            with contextlib.suppress(OSError):
                await _mqtt(machine, server, home.ports[8886])
            await asyncio.sleep(0.2)

    async def call(method: str, path: str, body: dict | None = None) -> dict:
        return await asyncio.to_thread(home.api, method, f"/api/lg_laundry/{path}", body)

    async def seen() -> dict[str, dict]:
        return {a["id"]: a for a in (await call("GET", "appliances"))["appliances"]}

    tasks = [asyncio.create_task(live(m)) for m in machines]
    run = asyncio.to_thread
    try:
        await asyncio.wait_for(asyncio.gather(*(m.deployed.wait() for m in machines)), 40)
        await asyncio.sleep(3)
        before = dict(times)
        await call("PUT", f"appliances/{WASHER}", {"name": "Washer", "type": "washer"})
        # This model reports only a change, so what it said before counts.
        await run(expect, home, "sensor.washer_status", (await seen())[WASHER]["state"], 5)
        assert (await seen())[WASHER]["state"] not in (None, "off"), await seen()
        await call("PUT", f"appliances/{DRYER}", {"name": "Dryer", "type": "dryer"})
        await run(expect, home, "sensor.dryer_status", "drying", 10)
        assert all(a["connected"] for a in (await seen()).values()), await seen()
        await call("PUT", f"appliances/{WASHER}", {"name": "Laundry room", "type": "washer"})
        assert (await seen())[WASHER]["name"] == "Laundry room" and (await seen())[WASHER]["connected"]
        await call("PUT", "live_activity", {"open": "/"})
        await call("PUT", "live_activity", {"open": None})
        await call("DELETE", f"appliances/{DRYER}")
        there = await call("GET", "appliances")
        assert [a["id"] for a in there["appliances"]] == [WASHER] and [a["id"] for a in there["new"]] == [DRYER], there
        await run(until, lambda: home.state("sensor.dryer_status") is None, 5, "its entities to go")
        await call("PUT", f"appliances/{DRYER}", {"name": "Dryer", "type": "dryer"})
        await run(expect, home, "sensor.dryer_status", "drying", 10)
        await run(expect, home, "sensor.washer_course", home.state("sensor.washer_course"), 5)
        assert times == before, f"they had to connect again: {before} {times}"
        print("ok  added, renamed, removed and added again, and nobody had to connect again")
        await run(home.restart)
        await run(until, lambda: all(times[m.did] > before[m.did] for m in machines), 40, "them to come back after a restart")
        await run(expect, home, "sensor.dryer_status", "drying")
        entry = next(e for e in home.api("GET", "/api/config/config_entries/entry") if e["domain"] == "lg_laundry")
        lines = home.api("GET", f"/api/diagnostics/config_entry/{entry['entry_id']}")["data"]["log"]
        starts = [i for i, x in enumerate(lines) if "| running |" in x]
        signed = [i for i, x in enumerate(lines) if "| setup_certificate |" in x]
        assert signed and signed[0] < starts[-1], "the log from before the restart is kept, in its order"
        assert any("| removed |" in x for x in lines) and any("| added |" in x for x in lines)
        print("ok  the log is still there after a restart")
        errors = [x for x in home.logs().splitlines() if " ERROR " in x or "Traceback" in x]
        assert not errors, "\n".join(errors)
        assert not [t for t in tasks if t.done()], [t.exception() for t in tasks if t.done()]
    finally:
        for task in tasks:
            task.cancel()


def without_yaml() -> None:
    home = Home("")
    try:
        home.start(443, 8886, args=("--network-alias", ALIAS["common"]))
        flow = home.api("POST", "/api/config/config_entries/flow", {"handler": "lg_laundry"})
        home.api("POST", f"/api/config/config_entries/flow/{flow['flow_id']}", {})
        until(lambda: home.api("GET", "/api/lg_laundry/appliances") is not None, 30, "the integration")
        asyncio.run(changes(home))
        print("PASSED: changes")
    except BaseException:
        print(home.logs()[-6000:])
        raise
    finally:
        home.close()


MOSQUITTO = {
    # docs/server-setup.md, with a password file for Home Assistant on 1883.
    "2.0": "per_listener_settings true\nlistener 1883\nallow_anonymous false\npassword_file /m/passwords\nacl_file /m/acl\n"
    "listener 8883\nallow_anonymous true\nacl_file /m/acl\n",
    "2": "password_file /m/passwords\nacl_file /m/acl\nlistener 1883\nlistener_allow_anonymous false\n"
    "listener 8883\nlistener_allow_anonymous true\n",
}

PROXIES = {  # image, the file in examples/own-servers/, where the image wants it, its command
    "nginx": ("nginx:alpine", "nginx.conf", "/etc/nginx/conf.d/default.conf", ()),
    "caddy": ("caddy:2", "Caddyfile", "/etc/caddy/Caddyfile", ()),
    "traefik": (
        "traefik:v3", "traefik.yaml", "/etc/traefik/dynamic.yaml",
        ("--entryPoints.websecure.address=:443", "--providers.file.filename=/etc/traefik/dynamic.yaml"),
    ),
}


# Traefik always adds X-Forwarded-For.
TRUST = "  use_x_forwarded_for: true\n  trusted_proxies: [10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16]\n"


def start_proxy(home: Home, proxy: str, servers: Path) -> None:
    """`servers` holds the certificate from ca_dir."""
    image, example, inside, args = PROXIES[proxy]
    site = (ROOT / "examples/own-servers" / example).read_text()
    assert "192.168.1.20:8123" in site
    (servers / example).write_text(site.replace("192.168.1.20:8123", "ha:8123").replace("/ssl/lgthinq/", "/m/"))
    home.run("proxy", image, "--network-alias", ALIAS["common"], "-v", f"{servers}:/m",
             "-v", f"{servers}/{example}:{inside}", *home.publish(443), command=args)
    until(lambda: _speaks_tls(home.ports[443]), 30, f"{proxy} to start")


def _speaks_tls(port: int) -> bool:
    context = ssl.create_default_context()
    context.check_hostname, context.verify_mode = False, ssl.CERT_NONE
    try:
        with socket.create_connection(("127.0.0.1", port), 3) as raw, context.wrap_socket(raw, server_hostname="common.lgthinq.com"):
            return True
    except OSError:
        return False


def certificate(home: Home, servers: Path) -> None:
    """The two files as the setup's page offers them, and nobody else gets them."""
    path, token = "/api/lg_laundry/certificate", home.token
    files = home.api("GET", path)
    assert set(files) == {"certificate", "key"} and "BEGIN CERTIFICATE" in files["certificate"], list(files)
    for wrong in (None, "guessed"):
        home.token = wrong
        assert home.api("GET", path) is None, "the key without a login"
    home.token = token
    (servers / "server.crt").write_text(files["certificate"])
    (servers / "server.key").write_text(files["key"])
    print("ok  the certificate and its key, for an administrator only")


def own_proxy(proxy: str) -> None:
    """The built-in MQTT server, and a proxy on another machine than Home Assistant."""
    trust = TRUST if proxy == "traefik" else ""
    home = Home(f"lg_laundry:\n  https_port: 0\n  mqtt_host: lg-mqtt.home.arpa{APPLIANCES}", http=trust)
    try:
        home.start(8886, args=("--network-alias", ALIAS["mqtt"]))
        servers = home.dir / "servers"
        servers.mkdir()
        certificate(home, servers)
        start_proxy(home, proxy, servers)
        home.setup_tool_check()
        asyncio.run(check(home, home.ports[443], home.ports[8886]))
        print(f"PASSED: built-in MQTT server, {proxy} on another machine")
    except BaseException:
        print(home.logs()[-6000:], docker("logs", f"{home.id}-proxy", check=False)[-2500:])
        raise
    finally:
        home.close()


def own_broker(version: str, proxy: str | None) -> None:
    https = "" if proxy else "\n  https_port: 443"
    # Traefik adds X-Forwarded-For, so Home Assistant has to trust it.
    trust = TRUST if proxy == "traefik" else ""
    home = Home(f"lg_laundry:\n  mqtt_server: ssl://lg-mqtt.home.arpa:8883{https}{APPLIANCES}", trust)
    try:
        home.start(*([] if proxy else [443]), args=() if proxy else ("--network-alias", ALIAS["common"]))
        # lg_laundry has made the certificate for both servers at its first start.
        servers = home.dir / "servers"
        servers.mkdir()
        (servers / "acl").write_text((ROOT / "examples/own-servers/mosquitto/acl").read_text())
        (servers / "mosquitto.conf").write_text(MOSQUITTO[version] + "certfile /m/server.crt\nkeyfile /m/server.key\n")
        broker = f"eclipse-mosquitto:{version}"
        copy = "cp /ha/lg_laundry_ca/server.* /m/ && mosquitto_passwd -b -c /m/passwords homeassistant e2e && chmod 644 /m/*"
        docker("run", "--rm", "-v", f"{home.dir}/ha:/ha", "-v", f"{servers}:/m", "--entrypoint", "sh", broker, "-c", copy)
        home.run("mosquitto", broker, "--network-alias", ALIAS["mqtt"], "-v", f"{servers}/mosquitto.conf:/mosquitto/config/mosquitto.conf",
                 "-v", f"{servers}:/m", *home.publish(8883))
        if proxy:
            start_proxy(home, proxy, servers)
        flow = home.api("POST", "/api/config/config_entries/flow", {"handler": "mqtt"})
        login = {"broker": "mosquitto", "port": 1883, "username": "homeassistant", "password": "e2e", "other_settings": {"set_client_cert": False, "set_ca_cert": "off"}}
        for _ in range(10):  # the broker may still be starting
            done = home.api("POST", f"/api/config/config_entries/flow/{flow['flow_id']}", login)
            if done and done["type"] == "create_entry":
                break
            time.sleep(1)
        assert done and done["type"] == "create_entry", done
        home.restart()
        home.setup_tool_check()
        asyncio.run(check(home, home.ports[443], home.ports[8883]))
        print(f"PASSED: own Mosquitto {version}, {proxy or 'no proxy'}")
    except BaseException:
        print(home.logs()[-6000:])
        for name in ("mosquitto", "proxy"):
            print(docker("logs", f"{home.id}-{name}", check=False)[-2500:])
        raise
    finally:
        home.close()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))  # so that the containers are removed
    if sys.argv[1:2] == ["broker"]:
        own_broker(*sys.argv[2:3], (sys.argv[3:] or [None])[0])
    elif sys.argv[1:2] == ["changes"]:
        without_yaml()
    elif sys.argv[1:2] == ["proxy"]:
        own_proxy(sys.argv[2])
    else:
        built_in()
