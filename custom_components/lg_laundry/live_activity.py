"""A card on the phones while a machine runs: iPhones' Live Activities and Android's Live Updates. See live_card.py.

A card starts with the cycle, which iOS announces once. After that every change is silent. At the end it stays a while as
finished; the notification that the load is done is an automation's.

Each cycle's card has a tag of its own. The iOS app handles the end of a card by its tag, perhaps only when the next card wakes
it, so with one tag for all of a machine's cycles that could end the next one's.

The phones, and the tokens for the iPhones' cards, are Home Assistant's own (mobile_app). For iPhones its notify action isn't
used: when a phone has no card (swiped away, or not reported yet), that action starts a new one, and so alerts again in mid-cycle.
On Android the card is a notification, so there it is used, but not for a phone that says its card was swiped away.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from datetime import timedelta

import aiohttp
import voluptuous as vol

from homeassistant.components.mobile_app.const import (
    ATTR_APP_DATA,
    ATTR_APP_ID,
    ATTR_APP_VERSION,
    ATTR_LIVE_ACTIVITY_EVENT,
    ATTR_OS_NAME,
    ATTR_OS_VERSION,
    ATTR_PUSH_TOKEN,
    ATTR_PUSH_URL,
    ATTR_START_LIVE_ACTIVITY_TOKEN,
    ATTR_WEBHOOK_ID,
    DATA_CONFIG_ENTRIES,
    DATA_LIVE_ACTIVITY_TOKENS,
    DOMAIN as MOBILE_APP,
)
from homeassistant.components.mobile_app.live_activity import LiveActivityEvent, prepare_live_activity_remote_push
from homeassistant.components.mobile_app.util import get_notify_service, supports_push
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import ATTR_DEVICE_ID
from homeassistant.core import Event, HomeAssistant, ServiceCall, callback
from homeassistant.exceptions import HomeAssistantError, ServiceValidationError
from homeassistant.helpers import config_validation as cv, device_registry as dr
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.event import async_call_later, async_track_time_interval
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util, slugify

from .appliances import Status, protocol
from .const import CONF_OPEN, DOMAIN, signal
from .hub import Appliance, Hub
from .live_card import DONE, PAUSED, Cycle
from .log import Log

log = Log("live_activity")

START, UPDATE, END = LiveActivityEvent.START, LiveActivityEvent.UPDATE, LiveActivityEvent.END
SETTLE = 3  # seconds for a machine's first reports: they don't have the time yet
KEEP = timedelta(minutes=15)  # how long a finished card stays
LOST = timedelta(minutes=30)  # past its finish without a report, a card says nothing true any more
UNSURE = timedelta(hours=8)  # as long as iOS keeps one
PREFIX = "lg-laundry-"
CHANNEL = "Laundry"  # Android's name for these cards in its settings, where they can be turned off
CLEARED = "mobile_app_notification_cleared"  # what the Android app says when a notification is swiped away
CURRENT = f"{DOMAIN}_live_activity_tags"  # in hass.data: the tags of the cards that are running


class Card:
    """One machine's card on every phone."""

    def __init__(self, hass: HomeAssistant, name: str, open_page: str | None, only: str | None = None) -> None:
        self.hass, self.name, self.open_page, self.only = hass, name, open_page, only
        self.tag = ""
        self.shown: dict[str, Cycle] = {}  # by phone, what it was last sent
        self.away: set[str] = set()  # the Android phones it was swiped away on

    def iphones(self) -> list[ConfigEntry]:
        """iPhones that can show a card; the app gives a token for that."""
        return [
            e for e in self._registered()
            if e.data[ATTR_APP_DATA].get(ATTR_START_LIVE_ACTIVITY_TOKEN) and ATTR_PUSH_URL in e.data[ATTR_APP_DATA]
        ]

    def androids(self) -> list[ConfigEntry]:
        return [e for e in self._registered() if e.data.get(ATTR_OS_NAME) == "Android" and supports_push(self.hass, e.data[ATTR_WEBHOOK_ID])]

    def _registered(self) -> list[ConfigEntry]:
        entries = self.hass.data.get(MOBILE_APP, {}).get(DATA_CONFIG_ENTRIES, {})
        return [e for e in entries.values() if self.only in (None, e.entry_id)]

    async def start(self, cycle: Cycle, save: Callable[[], None] = lambda: None) -> None:
        self.use(f"{PREFIX}{slugify(self.name)[:30]}-{int(dt_util.utcnow().timestamp())}")
        self.shown.clear()
        self.away.clear()
        save()  # with the tag, before the push
        content = self._content(cycle)
        done_at = content["data"].get("critical_text") if cycle.finish and not cycle.held else None
        content["data"]["alert"] = {"title": f"{self.name} started", "body": f"Done at {done_at}" if done_at else ""}
        await asyncio.gather(self._send(START, content, cycle), self._notify(cycle))

    def use(self, tag: str) -> None:
        self.tag = tag
        self.hass.data.setdefault(CURRENT, set()).add(tag)

    async def update(self, cycle: Cycle) -> None:
        await asyncio.gather(self._send(UPDATE, self._content(cycle), cycle), self._notify(cycle))

    async def end(self, cycle: Cycle | None) -> None:
        """End it: as finished, or, without a cycle, away at once."""
        now = dt_util.utcnow()
        content = self._content(cycle) if cycle else {"title": self.name, "data": {}}
        content["data"] |= {
            "content_state": {"message": content.get("message", "")},  # the message itself is the command to end
            "dismissal_date": int((now + KEEP if cycle else now).timestamp()),
            "alert": {"title": ""},  # or iOS would announce the end too
        }
        self.hass.data.setdefault(CURRENT, set()).discard(self.tag)
        await asyncio.gather(self._send(END, {**content, "message": "clear_notification"}, cycle), self._notify(cycle, over=True))

    def _content(self, cycle: Cycle) -> dict:
        return cycle.iphone(self.name, self.hass.config.country, dt_util.now())

    async def _send(self, event: LiveActivityEvent, content: dict, cycle: Cycle | None) -> None:
        data = {"tag": self.tag, "live_update": event is not END, "silent": event is UPDATE, **content["data"]}
        if self.open_page:
            data["url"] = self.open_page
        content = {**content, "data": data}

        async def send(phone: ConfigEntry) -> None:
            webhook_id = phone.data[ATTR_WEBHOOK_ID]
            if event is UPDATE and not cycle.moved(self.shown.get(webhook_id)):
                return
            push, on_sent = prepare_live_activity_remote_push(self.hass, phone.data, content)
            if push["data"].get(ATTR_LIVE_ACTIVITY_EVENT) != event:
                return  # no card there, or not reported yet: never start a second one
            if (problem := await self._push(phone, push)) is not None:
                log.warning("push_failed", "A Live Activity could not be sent", change=str(event), reason=problem)
                return
            if on_sent:
                on_sent()
            if cycle:
                self.shown[webhook_id] = cycle

        await asyncio.gather(*(send(phone) for phone in self.iphones()))

    async def _notify(self, cycle: Cycle | None, over: bool = False) -> None:
        """The same on Android: a notification that each change replaces."""
        if cycle:
            content = cycle.android(self.name, self.hass.config.country)
            content["data"] |= {
                "tag": self.tag,
                "group": self.tag,  # or Android puts the washer's and the dryer's together, without their bars
                "channel": CHANNEL,
                "importance": "low",  # no sound
                "alert_once": True,
                "live_update": not over,
                "persistent": not over,
                "sticky": True,  # a tap opens the page, and the card stays
                "priority": "high",  # or Android holds it back while the phone isn't in use
                "ttl": 900_000,  # for a phone that is offline: later than these 15 minutes (in ms) it says nothing true any more
                "timeout": int((KEEP if over else self._lasts(cycle)).total_seconds()),
            }
            if self.open_page:
                content["data"]["clickAction"] = self.open_page
        else:
            content = {"message": "clear_notification", "data": {"tag": self.tag, "priority": "high"}}

        async def notify(phone: ConfigEntry) -> None:
            webhook_id = phone.data[ATTR_WEBHOOK_ID]
            if webhook_id in self.away or (cycle and not over and not cycle.moved(self.shown.get(webhook_id))):
                return
            if (service := get_notify_service(self.hass, webhook_id)) is None:
                return
            try:
                await self.hass.services.async_call("notify", service, content, blocking=True)
            except HomeAssistantError as err:
                log.warning("push_failed", "A Live Update could not be sent", change="end" if over else "update", reason=type(err).__name__)
                return
            if cycle:
                self.shown[webhook_id] = cycle

        await asyncio.gather(*(notify(phone) for phone in self.androids()))

    @staticmethod
    def _lasts(cycle: Cycle) -> timedelta:
        """After this long without a change, an Android phone removes the card itself: Home Assistant may be off."""
        if cycle.finish is None or cycle.held:
            return UNSURE
        return max(cycle.finish - dt_util.now(), timedelta()) + LOST

    async def _push(self, phone: ConfigEntry, push: dict) -> str | None:
        """Send it as mobile_app does, to the push server the app gave. Returns what went wrong."""
        app = phone.data[ATTR_APP_DATA]
        info = {key: phone.data[key] for key in (ATTR_APP_ID, ATTR_APP_VERSION, ATTR_WEBHOOK_ID, ATTR_OS_VERSION) if key in phone.data}
        body = {**push, ATTR_PUSH_TOKEN: app[ATTR_PUSH_TOKEN], "registration_info": info}
        try:
            async with asyncio.timeout(10), async_get_clientsession(self.hass).post(app[ATTR_PUSH_URL], json=body) as reply:
                return None if reply.status < 300 else f"the push server answered {reply.status}"
        except (TimeoutError, aiohttp.ClientError) as err:
            return f"the push server can't be reached ({type(err).__name__})"

    def reported(self) -> bool:
        """Whether it can be changed: an iPhone has to tell Home Assistant about its card first."""
        probe = {"message": "", "data": {"tag": self.tag, "live_update": True}}
        return bool(self.androids()) or any(
            prepare_live_activity_remote_push(self.hass, p.data, probe)[0]["data"].get(ATTR_LIVE_ACTIVITY_EVENT) == UPDATE
            for p in self.iphones()
        )


async def clear_left(hass: HomeAssistant) -> None:
    """End cards that belong to no cycle any more: a phone may report its card only after the cycle has ended."""
    tokens = hass.data.get(MOBILE_APP, {}).get(DATA_LIVE_ACTIVITY_TOKENS, {})
    for phone in Card(hass, "Laundry", None).iphones():
        for tag in tuple(tokens.get(phone.data[ATTR_WEBHOOK_ID], {})):
            if tag.startswith(PREFIX) and tag not in hass.data.get(CURRENT, ()):
                card = Card(hass, "Laundry", None, phone.entry_id)
                card.tag = tag
                await card.end(None)


class Follower:
    """Follows one machine and keeps its card right."""

    def __init__(self, hass: HomeAssistant, appliance: Appliance, card: Card, known: dict | None, save: Callable[[], None]) -> None:
        self.hass, self.appliance, self.card, self.save = hass, appliance, card, save
        # The stage the cycle started with; None while no card was started for it, now or before a restart.
        self.first: int | None = None
        if known:
            self.first = known["first"]
            card.use(known["tag"])
            card.away.update(known.get("away", ()))
        self.cycle: Cycle | None = None
        self.finished = False  # it said done; some switch off right after
        self._lock = asyncio.Lock()
        self._timer: Callable[[], None] | None = None

    @property
    def announced(self) -> bool:
        return self.first is not None

    @callback
    def changed(self) -> None:
        self.finished |= self.appliance.status is not None and self.appliance.status.state in DONE
        if self._timer is None:
            self._timer = async_call_later(self.hass, SETTLE, self._settled)

    async def _settled(self, _now) -> None:
        self._timer = None
        await self.check()

    @callback
    def stop(self) -> None:
        if self._timer:
            self._timer()
            self._timer = None

    async def check(self, _now=None) -> None:
        async with self._lock:
            if (status := self.appliance.status) is None or status.state is None:
                return
            now = dt_util.now()
            if status.running or (status.state == "error" and self.announced):
                self.cycle = self.cycle.follow(status, now) if self.cycle else Cycle.start(self.appliance.type, status, now, self.first)
                self.finished = False
                if not self.announced:
                    self.first = self.cycle.first  # before the push: a failed one must not become a second alert
                    await self.card.start(self.cycle, self.save)
                elif self._lost(status, now):
                    await self.card.end(None)
                else:
                    await self.card.update(self.cycle)
            elif self.announced:
                self.first = None
                self.save()
                await self.card.end(self.cycle.ended(now) if self.finished and self.cycle else None)
                self.cycle, self.finished = None, False

    def _lost(self, status: Status, now) -> bool:
        return bool(self.cycle.finish and status.state not in PAUSED and now > self.cycle.finish + LOST)


async def async_follow(hass: HomeAssistant, hub: Hub, conf: dict) -> Callable[[], None]:
    """Give each configured machine a card. Returns what ends that."""
    register_preview(hass, conf)
    store: Store[dict[str, dict]] = Store(hass, 1, f"{DOMAIN}.live_activity")
    known = await store.async_load() or {}
    followers: list[Follower] = []
    ends: list[Callable[[], None]] = []

    @callback
    def save() -> None:
        store.async_delay_save(lambda: {f.appliance.did: {"first": f.first, "tag": f.card.tag, "away": sorted(f.card.away)} for f in followers if f.announced}, 0)

    for appliance in hub.appliances.values():
        card = Card(hass, appliance.name, conf.get(CONF_OPEN))
        follower = Follower(hass, appliance, card, known.get(appliance.did), save)
        followers.append(follower)
        ends += [async_dispatcher_connect(hass, signal(appliance.did), follower.changed), follower.stop]
        if appliance.status is not None:  # turned on while the machine runs
            follower.changed()

    async def each_minute(now) -> None:
        # A phone may report its card late, and a machine may go quiet.
        await asyncio.gather(*(f.check() for f in followers if f.announced and f.cycle))
        await clear_left(hass)

    @callback
    def cleared(event: Event) -> None:
        """Swiped away on an Android phone, it stays away until the next cycle."""
        for f in followers:
            if f.announced and event.data.get("tag") == f.card.tag and (webhook_id := event.data.get("webhook_id")):
                f.card.away.add(webhook_id)
                save()

    ends.append(hass.bus.async_listen(CLEARED, cleared))
    ends.append(async_track_time_interval(hass, each_minute, timedelta(minutes=1)))

    @callback
    def end() -> None:
        for each in ends:
            each()

    return end


SAMPLE = {
    protocol.WASHER: (("washing", 42), ("washing", 30), ("rinsing", 22), ("paused", 18), ("rinsing", 17), ("spinning", 9)),
    protocol.DRYER: (("drying", 42), ("drying", 25), ("drying", 12), ("cooling", 5)),
}
LEFT_ALONE = timedelta(minutes=15)  # a sample nobody finishes goes away


class Preview:
    """A made-up cycle on one phone, for the action and for the setup."""

    def __init__(self, hass: HomeAssistant, conf: dict, device_id: str, kind: str) -> None:
        device = dr.async_get(hass).async_get(device_id)
        entries = hass.data.get(MOBILE_APP, {}).get(DATA_CONFIG_ENTRIES, {}).values()
        phone = next((e for e in entries if device and (MOBILE_APP, e.data[ATTR_DEVICE_ID]) in device.identifiers), None)
        self.hass, self.kind, self.steps = hass, kind, SAMPLE[kind]
        self.card = Card(hass, kind.title(), conf.get(CONF_OPEN), phone.entry_id if phone else "")
        if not self.card.iphones() and not self.card.androids():
            raise ServiceValidationError(
                "This device can't show running cycles, or its app hasn't told Home Assistant yet. Open the app on it once"
            )
        self.at = 0
        self.cycle: Cycle | None = None
        self.over = False
        self._lock = asyncio.Lock()
        self._timer: Callable[[], None] | None = None

    def state(self) -> dict:
        steps = [{"state": state, "left": left} for state, left in self.steps]
        return {"appliance": self.kind, "steps": steps, "step": self.at, "reported": self.over or self.card.reported(), "over": self.over}

    async def start(self) -> None:
        self.cycle = Cycle.start(self.kind, self._status(), dt_util.now())
        self._timer = async_call_later(self.hass, LEFT_ALONE, self._forgotten)
        await self.card.start(self.cycle)

    def _status(self) -> Status:
        state, left = self.steps[self.at]
        return Status(state, 0, left, 48)

    async def go(self, step: int) -> None:
        """On to a later step. After the last one the cycle is done."""
        async with self._lock:
            if self.over or step <= self.at:
                return
            if step >= len(self.steps):
                await self._end(self.cycle.ended(dt_util.now()))
                return
            self.at = step
            self.cycle = self.cycle.follow(self._status(), dt_util.now())
            await self.card.update(self.cycle)

    async def stop(self) -> None:
        """Away at once."""
        async with self._lock:
            if not self.over:
                await self._end(None)

    async def _forgotten(self, _now) -> None:
        self._timer = None
        await self.stop()

    async def _end(self, cycle: Cycle | None) -> None:
        self.over = True
        if self._timer:
            self._timer()
            self._timer = None
        await self.card.end(cycle)


def register_preview(hass: HomeAssistant, conf: dict) -> None:
    """The action lg_laundry.preview_live_activity: a whole cycle in two minutes, on one phone."""

    async def preview(call: ServiceCall) -> None:
        sample = Preview(hass, conf, call.data["device_id"], call.data["appliance"])
        await sample.start()
        for _ in range(60):
            if sample.card.reported():
                break
            await asyncio.sleep(1)
        else:
            await sample.stop()
            raise HomeAssistantError(
                "The phone hasn't reported the card within a minute, so it can't be updated. The app needs to reach Home "
                "Assistant from where the phone is, and Live Activities must be on in its settings"
            )
        for step in range(1, len(sample.steps) + 1):
            await asyncio.sleep(15)
            await sample.go(step)

    hass.services.async_register(
        DOMAIN,
        "preview_live_activity",
        preview,
        vol.Schema(
            {
                vol.Required("device_id"): cv.string,
                vol.Optional("appliance", default=protocol.WASHER): vol.In([protocol.WASHER, protocol.DRYER]),
            }
        ),
    )
