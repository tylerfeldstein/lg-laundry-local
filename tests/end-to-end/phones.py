"""The cards on iPhones and Android phones in a real Home Assistant (Docker), with simulated appliances, phones and push server:

    python3 tests/end-to-end/phones.py cycle    a wash, swiped away on one phone, with a restart in the middle
    python3 tests/end-to-end/phones.py after    a late phone, a restart after the end, the next wash, a cancelled cycle
    python3 tests/end-to-end/phones.py preview  the action that plays a cycle on one phone
    python3 tests/end-to-end/phones.py steps    the same from the setup, one step at a time

They can run at the same time. HA_IMAGE picks another Home Assistant.
"""

from __future__ import annotations

import asyncio
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import re
import sys
import threading
import time
import urllib.request

import run
from run import ALIAS, DRYER, ROOT, WASHER, Appliance, Home

CARD, DRYER_CARD, DONE = "lg-laundry-washer-", "lg-laundry-dryer-", "laundry-washer-done"  # how the tags start
pushes: list[dict] = []


class PushServer(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers["content-length"])))
        assert "webhook_id" in body["registration_info"]
        pushes.append(body)
        data = body.get("data") or {}
        print(f"      {body['push_token']}: {data.get('event', 'notification')} {data.get('tag')} | {body.get('title')} | {data.get('critical_text')} | {data.get('progress')}", flush=True)
        reply = b'{"rateLimits": {"successful": 1, "maximum": 500, "errors": 0, "resetsAt": "2099-01-01T00:00:00Z"}}'
        self.send_response(201)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(reply)))
        self.end_headers()
        self.wfile.write(reply)

    def log_message(self, *args) -> None:
        pass


class Phones:
    def __init__(self, home: Home, port: int) -> None:
        self.home, self.port, self.webhooks = home, port, {}

    def add(self, name: str, iphone: bool = True) -> None:
        app = {"push_token": name, "push_url": f"http://host.docker.internal:{self.port}/push"}
        said = self.home.api("POST", "/api/mobile_app/registrations", {
            "app_id": "app", "app_name": "Home Assistant", "app_version": "2026.12.0", "device_name": name, "device_id": name,
            "manufacturer": "Apple" if iphone else "Google", "model": "phone", "os_name": "iOS" if iphone else "Android",
            "os_version": "27", "supports_encryption": False, "app_data": {**app, **({"start_live_activity_token": "s"} if iphone else {})},
        })
        self.webhooks[name] = said["webhook_id"]

    def tell(self, name: str, kind: str, **data) -> None:
        self.home.api("POST", f"/api/webhook/{self.webhooks[name]}", {"type": kind, "data": data})

    def has_card(self, name: str, tag: str) -> None:
        self.tell(name, "live_activity_token", tag=tag, push_token="t", expires_at=time.time() + 8 * 3600)


def started(kind: str = CARD) -> str:
    """The tag of the latest card."""
    return next(p["data"]["tag"] for p in reversed(pushes) if p["data"].get("event") == "start" and p["data"]["tag"].startswith(kind))


def event(push: dict) -> str:
    """What was sent: start, update or end to an iPhone, android for the card there, or a notification."""
    return push["data"].get("event") or ("android" if push["data"].get("tag", "").startswith("lg-laundry-") else "notification")


def events(since: int = 0, phone: str | None = None, tag: str | None = None) -> list[str]:
    return [
        event(p) for p in pushes[since:]
        if phone in (None, p["push_token"]) and (tag is None or p["data"].get("tag", "").startswith(tag))
    ]


def ok(condition: object, text: str) -> None:
    assert condition, text
    print(f"ok  {text}", flush=True)


async def connect(home: Home, kind: str, did: str, model: str | None = None) -> Appliance:
    machine = Appliance(kind, did, model, [])
    server = await machine.enroll(("127.0.0.1", home.ports[443]))
    machine.task = asyncio.create_task(run._mqtt(machine, server, home.ports[8886]))
    await asyncio.wait_for(machine.deployed.wait(), 30)
    return machine


async def play(machine: Appliance, frames: list[str], gap: float) -> None:
    for frame in frames:
        machine.frames = [frame]
        machine.report()
        await asyncio.sleep(gap)


def recording(name: str) -> list[str]:
    lines = [json.loads(x).get("data", "") for x in (ROOT / "tests/recordings" / name).read_text().splitlines()]
    return [x for x in lines if len(x) > 60 and (name.startswith("dryer") or "200A0042" in x.upper())]


async def cycle(home: Home, phones: Phones, wash: list[str]) -> None:
    for name in ("Holder", "Swiper"):
        phones.add(name)
    phones.add("Droid", iphone=False)
    washer = await connect(home, "washer", WASHER, "FATIU21019")
    half = len(wash) // 2
    playing = asyncio.create_task(play(washer, wash[:half], 0.25))
    await asyncio.to_thread(run.until, lambda: "start" in events(phone="Holder"), 20, "the card to start")
    first = next(p for p in pushes if event(p) == "start")["data"]
    ok(first["critical_text"] in first["alert"]["body"] and first["url"] == "/lovelace/laundry", "it starts with the finish time")
    ok(first["chronometer"] and first["when"] > time.time() and "progress_segments" not in first, "an iPhone gets a countdown and one bar")
    await asyncio.to_thread(run.until, lambda: events(phone="Droid"), 10, "the card on Android")
    droid = next(p for p in pushes if event(p) == "android")
    ok(len(droid["data"]["progress_segments"]) == 3 and droid["data"]["live_update"] and droid["data"]["alert_once"], "Android gets the stages in the bar")
    await asyncio.sleep(4)
    ok("update" not in events(), "no change before a phone has told of its card")
    phones.has_card("Holder", started())
    phones.has_card("Swiper", started())
    await asyncio.to_thread(run.until, lambda: "update" in events(phone="Swiper"), 20, "a change")
    phones.tell("Swiper", "live_activity_dismissed", tag=started())
    await asyncio.sleep(0.5)
    swiped = len(pushes)
    await playing
    await asyncio.sleep(4)
    ok("update" in events(swiped, "Holder") and not events(swiped, "Swiper"), "swiped away, it stays away")
    ok("android" in events(swiped, "Droid"), "it goes on on Android")

    before = len(pushes)
    washer.task.cancel()
    await asyncio.to_thread(home.restart)
    washer = await connect(home, "washer", WASHER, "FATIU21019")
    await play(washer, wash[half:-14], 0.2)
    await asyncio.sleep(4)
    ok(set(events(before)) == {"update", "android"}, "after a restart it goes on")
    droid = next(p for p in pushes[before:] if event(p) == "android")
    ok(len(droid["data"]["progress_segments"]) == 3, "with all its stages")
    # What the Android app says about a notification that was swiped away.
    phones.tell("Droid", "fire_event", event_type="mobile_app_notification_cleared", event_data={"tag": started(), "webhook_id": phones.webhooks["Droid"]})
    await asyncio.sleep(0.5)
    swiped = len(pushes)

    dryer = await connect(home, "dryer", DRYER)
    await play(dryer, recording("dryer-normal.jsonl")[:2], 1)
    await play(washer, wash[-14:], 0.4)
    await asyncio.sleep(5)
    ok(events(phone="Holder", tag=DRYER_CARD) == ["start"], "the dryer has a card of its own")
    end = next(p for p in pushes[before:] if p["data"].get("event") == "end")
    ok(end["data"]["critical_text"] == "Done" and end["data"]["progress"] == 100 and end["data"]["alert"] == {"title": ""}, "it ends as done, silently")
    ok(not events(swiped, "Droid", CARD) and "android" in events(swiped, "Droid", DRYER_CARD), "swiped away on Android, only that one stays away")
    ok(sorted(p["push_token"] for p in pushes if event(p) == "notification") == ["Droid", "Holder", "Swiper"], "one notification for each phone")
    ok(all(p["data"]["silent"] is True for p in pushes if p["data"].get("event") == "update"), "every change was silent")
    ok([events(phone=x, tag=CARD).count("start") for x in ("Holder", "Swiper", "Droid")] == [1, 1, 0], "one start for each iPhone")
    washer.task.cancel()
    dryer.task.cancel()


async def after(home: Home, phones: Phones, wash: list[str]) -> None:
    phones.add("Holder")
    washer = await connect(home, "washer", WASHER, "FATIU21019")
    await play(washer, [wash[60], wash[-3]], 4)
    said = len(pushes)
    await play(washer, wash[-2:-1], 5)
    ok([e for e in events(said, tag=DONE)] == ["notification"], "done is said once, also without a card")

    said = len(pushes)
    first = started()
    phones.has_card("Holder", first)  # only now does the phone tell of the card of the wash that is over
    await asyncio.to_thread(run.until, lambda: events(said) == ["end"], 65, "the late card to go")
    ok(pushes[-1]["data"]["tag"] == first and pushes[-1]["data"]["dismissal_date"] <= time.time(), "a card reported late goes away")

    said = len(pushes)
    washer.task.cancel()
    await asyncio.to_thread(home.restart)
    washer = await connect(home, "washer", WASHER, "FATIU21019")
    await play(washer, wash[-2:], 1)
    await asyncio.sleep(4)
    ok(not events(said), "a restart after the end says nothing again")

    await play(washer, [wash[0], wash[8], wash[9]], 1)
    await asyncio.sleep(4)
    ok(events(said) == ["start"] and started() != first, "the next wash has a card of its own")

    phones.has_card("Holder", started())
    said = len(pushes)
    await play(washer, [wash[0]], 5)
    ok(events(said) == ["end"] and pushes[-1]["data"]["dismissal_date"] <= time.time(), "cancelled, the card goes, and nothing says it is done")
    washer.task.cancel()


async def preview(home: Home, phones: Phones, wash: list[str]) -> None:
    phones.add("Holder")
    phones.add("Other")
    device = post(home, "/api/template", {"template": "{{ device_id('Holder') }}"})
    playing = asyncio.create_task(asyncio.to_thread(post, home, "/api/services/lg_laundry/preview_live_activity", {"device_id": device, "appliance": "dryer"}))
    await asyncio.to_thread(run.until, lambda: events(tag=DRYER_CARD), 20, "the preview")
    phones.has_card("Holder", started(DRYER_CARD))
    await playing
    ok(events(tag=DRYER_CARD) == ["start", "update", "update", "update", "end"], "the preview plays a cycle")
    ok(not events(phone="Other"), "only on the phone that was chosen")


async def steps(home: Home, phones: Phones, wash: list[str]) -> None:
    phones.add("Holder")
    phones.add("Droid", iphone=False)
    phones.home.api("POST", "/api/mobile_app/registrations", {
        "app_id": "app", "app_name": "Home Assistant", "app_version": "1", "device_name": "Mute", "device_id": "Mute", "manufacturer": "Google",
        "model": "phone", "os_name": "Android", "os_version": "36", "supports_encryption": False, "app_data": {},
    })
    path, there = "/api/lg_laundry/preview", {"appliance": "washer"}

    async def call(method: str, body: dict | None = None) -> dict:
        return await asyncio.to_thread(home.api, method, path, body)

    assert await call("GET") is None, "no sample yet"
    droid, mute = (post(home, "/api/template", {"template": f"{{{{ device_id('{name}') }}}}"}) for name in ("Droid", "Mute"))
    for device in ("nothing", mute):
        try:
            await call("POST", {**there, "device_id": device})
        except RuntimeError as err:
            assert "show running cycles" in str(err), err
        else:
            raise AssertionError("a device that can't show cards was accepted")
    device = post(home, "/api/template", {"template": "{{ device_id('Holder') }}"})
    said = await call("POST", {**there, "device_id": device})
    ok(events() == ["start"] and not said["reported"] and len(said["steps"]) == 6, "the setup starts a sample, and is answered at once")
    phones.has_card("Holder", started())
    ok((await call("GET"))["reported"], "it knows when the phone has the card")
    await call("PUT", {"step": 1})
    await call("PUT", {"step": 1})
    ok(events() == ["start", "update"], "one step at a time, also when it is asked twice")
    said = await call("PUT", {"step": 6})
    end = pushes[-1]
    ok(said["over"] and events()[-1] == "end" and end["data"]["critical_text"] == "Done", "it is finished when the user says so")

    first, said = started(), len(pushes)
    await asyncio.sleep(1.1)  # the tag has the second in it
    await call("POST", {**there, "device_id": device})
    phones.has_card("Holder", started())
    await call("POST", {"appliance": "dryer", "device_id": device})
    ok(started() != first and events(said) == ["start", "end", "start"], "another sample takes the place of the one before")

    said = len(pushes)
    ok((await call("POST", {**there, "device_id": droid}))["reported"], "an Android phone can go on at once")
    await call("PUT", {"step": 2})
    await call("PUT", {"step": 6})
    cards = [p for p in pushes[said:] if p["push_token"] == "Droid"]
    ok([p["title"] for p in cards] == ["Washer: washing", "Washer: rinsing", "Washer: done"], "it plays there too")
    ok(not cards[-1]["data"]["live_update"] and cards[-1]["data"]["timeout"] == 900, "at the end it can be swiped away, and goes by itself")
    await call("POST", {**there, "device_id": droid})
    said = len(pushes)
    await call("POST", {"appliance": "dryer", "device_id": droid})
    ok([p["message"] == "clear_notification" for p in pushes[said:]] == [True, False], "stopped, the card there goes away")


def post(home: Home, path: str, body: dict) -> str:
    request = urllib.request.Request(home.url + path, json.dumps(body).encode())
    request.add_header("Content-Type", "application/json")
    request.add_header("Authorization", f"Bearer {home.token}")
    with urllib.request.urlopen(request, timeout=150) as reply:
        return reply.read().decode()


def main() -> None:
    part = {"cycle": cycle, "after": after, "preview": preview, "steps": steps}[sys.argv[1]]
    server = ThreadingHTTPServer(("0.0.0.0", 0), PushServer)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    finished = (ROOT / "examples/home-assistant/laundry-finished.yaml").read_text()
    home = Home(
        "mobile_app:\nautomation:\n" + "".join(f"  {x}\n" for x in finished.splitlines()) + "homeassistant:\n  country: US\n"
        "lg_laundry:\n  live_activity:\n    open: /lovelace/laundry\n  appliances:\n"
        f"    - {{id: {WASHER}, name: Washer, type: washer}}\n    - {{id: {DRYER}, name: Dryer, type: dryer}}\n"
    )
    try:
        home.start(443, 8886, args=("--network-alias", ALIAS["common"], "--add-host", "host.docker.internal:host-gateway"))
        asyncio.run(part(home, Phones(home, server.server_port), recording("washer-towels-extra-rinse.jsonl")))
        problems = [x for x in home.logs().splitlines() if re.search(r"ERROR|Traceback|blocking call|Detected that custom integration|\| push_failed \|", x)]
        ok(not problems, "no errors in the log" + "".join(f"\n{x}" for x in problems[-10:]))
        print(f"PASSED: phones, {sys.argv[1]}")
    except BaseException:
        print(home.logs()[-4000:])
        raise
    finally:
        home.close()


if __name__ == "__main__":
    main()
