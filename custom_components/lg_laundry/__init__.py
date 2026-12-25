"""LG washer and dryer without LG's cloud.

The appliances' Wi-Fi modules talk ThinQ2: at setup they ask https://common.lgthinq.com/route for their servers, get
a client certificate signed, then connect over MQTTS and stream status. Here:
- common.lgthinq.com resolves in the house (local DNS override) to this machine, where server/ answers both, with
  certificates it makes itself.
- hub.py answers the appliances' registration and reads their status; each appliance is a device with sensors.
- With `mqtt_server` set, the appliances use your own MQTT broker instead, reached through Home Assistant's MQTT
  integration (docs/server-setup.md). HTTPS can also come through your own reverse proxy, to server/views.py.

There is one config entry. The setup tool (setup-tool/) makes it and adds the appliances to its options, or it comes from
configuration.yaml (`lg_laundry:`), imported at each start. Both together work too. See docs/install.md.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import re
from types import ModuleType
from urllib.parse import urlparse

import voluptuous as vol

from homeassistant.config_entries import SOURCE_IMPORT, SOURCE_USER, ConfigEntry
from homeassistant.const import CONF_ID, CONF_NAME, CONF_TYPE, EVENT_HOMEASSISTANT_FINAL_WRITE, EVENT_HOMEASSISTANT_STOP, Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.exceptions import ConfigEntryError, ConfigEntryNotReady
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.helpers.importlib import async_import_module
from homeassistant.helpers.storage import Store
from homeassistant.helpers.typing import ConfigType

from .appliances import Library, protocol
from .card import async_register_card
from .const import (
    CONF_API_SERVER,
    CONF_APPLIANCES,
    CONF_CA_DIR,
    CONF_HTTPS_PORT,
    CONF_LIVE_ACTIVITY,
    CONF_MODEL,
    CONF_MQTT_HOST,
    CONF_MQTT_PORT,
    CONF_MQTT_SERVER,
    CONF_OPEN,
    CONF_SETTINGS,
    DEFAULT_HTTPS_PORT,
    DEFAULT_MQTT_PORT,
    DOMAIN,
    MODEL_FILES,
)
from .hub import Appliance, Hub
from .log import RECENT, Log, hide
from .server import https
from .server.certs import COMMON_HOST, SETUP_HOSTS, CAError, open_authority, tls_context
from .server.https import Enrollment
from .server.views import register_views
from .tool import register_tool_views
from .transport import Broker, BuiltIn

log = Log("init")
LOG_FILE = f"{DOMAIN}.log"  # in .storage

PLATFORMS = [Platform.SENSOR, Platform.BINARY_SENSOR]
OLD_CA_DIR = "/etc/lg-laundry-ca"  # the default until 1.1


def _uuid(value) -> str:
    text = cv.string(value).strip().lower()
    if protocol.did_from_topic(text) != text:
        raise vol.Invalid("not an appliance's uuid, which looks like 01234567-89ab-cdef-0123-456789abcdef")
    return text


def _mqtt_server(value) -> str:
    text = cv.string(value).strip()
    if not re.fullmatch(r"ssl://[^/:\s]+:\d{1,5}", text):
        raise vol.Invalid("must look like ssl://<name>:<port>, for example ssl://lg-mqtt.home.arpa:8883")
    return text


def _one_way(conf: dict) -> dict:
    if CONF_MQTT_SERVER in conf and (extra := {CONF_MQTT_HOST, CONF_MQTT_PORT} & conf.keys()):
        raise vol.Invalid(
            f"mqtt_server means that the appliances use your own broker; {', '.join(sorted(extra))} is for the built-in one. "
            "Use one or the other"
        )
    return conf


CONFIG_SCHEMA = vol.Schema(
    {
        DOMAIN: vol.All(
            lambda value: value or {},  # `lg_laundry:` alone is a complete configuration
            vol.Schema(
                {
                    vol.Optional(CONF_API_SERVER, default=f"https://{COMMON_HOST}"): cv.url,
                    vol.Optional(CONF_MQTT_SERVER): _mqtt_server,
                    vol.Optional(CONF_MQTT_HOST): cv.string,
                    vol.Optional(CONF_MQTT_PORT): cv.port,
                    vol.Optional(CONF_HTTPS_PORT): vol.All(vol.Coerce(int), vol.Range(min=0, max=65535)),
                    vol.Optional(CONF_CA_DIR): cv.string,
                    vol.Optional(CONF_LIVE_ACTIVITY): vol.All(
                        lambda value: value or {},  # `live_activity:` alone turns it on
                        vol.Schema({vol.Optional(CONF_OPEN): cv.string}),
                    ),
                    vol.Optional(CONF_APPLIANCES, default=[]): vol.All(
                        lambda value: value or [],
                        cv.ensure_list,
                        [
                            vol.Schema(
                                {
                                    vol.Required(CONF_ID): _uuid,
                                    vol.Required(CONF_NAME): cv.string,
                                    vol.Required(CONF_TYPE): vol.In([protocol.WASHER, protocol.DRYER]),
                                    vol.Optional(CONF_MODEL): cv.string,
                                }
                            )
                        ],
                    ),
                }
            ),
            _one_way,
        )
    },
    extra=vol.ALLOW_EXTRA,
)


@dataclass
class _Settings:
    """From configuration.yaml, or the defaults, for the config entry."""

    conf: ConfigType
    enrollment: Enrollment | None  # None: the CA can't be used
    problem: str = ""
    yaml: bool = True  # whether it is from configuration.yaml
    live_activity: ModuleType | None = None  # the module, when it is on
    showing: ConfigType | None = None  # what it is on with
    preview: object = None  # the sample that the setup plays
    kept: Hub | None = None  # goes on through a reload, for another list of appliances


async def async_setup(hass: HomeAssistant, config: ConfigType) -> bool:
    if DOMAIN not in config:
        return True
    conf = config[DOMAIN]
    await _prepare(hass, conf)
    hass.async_create_task(
        hass.config_entries.flow.async_init(DOMAIN, context={"source": SOURCE_IMPORT}, data={CONF_APPLIANCES: conf[CONF_APPLIANCES]})
    )
    return True


async def _keep_log(hass: HomeAssistant) -> None:
    """The latest lines are still there after a restart, which is the first thing people try when something doesn't work."""
    store = Store[list[str]](hass, 1, LOG_FILE)
    try:
        before = await store.async_load() or []
    except Exception as err:  # noqa: BLE001 - it is only the log
        log.warning("log_lost", "The log from before the restart can't be read", reason=err)
        before = []
    now = list(RECENT)
    RECENT.clear()
    RECENT.extend([*before, *now])

    async def save(_event) -> None:
        await store.async_save(list(RECENT))

    hass.bus.async_listen_once(EVENT_HOMEASSISTANT_FINAL_WRITE, save)


async def _prepare(hass: HomeAssistant, conf: ConfigType) -> None:
    """What stays until Home Assistant stops: the CA, the pages and the card."""
    await _keep_log(hass)
    await async_register_card(hass)
    mqtt_server = conf.get(CONF_MQTT_SERVER) or (
        f"ssl://{conf.get(CONF_MQTT_HOST, COMMON_HOST)}:{conf.get(CONF_MQTT_PORT, DEFAULT_MQTT_PORT)}"
    )
    hosts = [*SETUP_HOSTS, urlparse(conf[CONF_API_SERVER]).hostname, urlparse(mqtt_server).hostname]
    for host in hosts[len(SETUP_HOSTS):]:
        if host not in SETUP_HOSTS:
            hide(host, "your server")
    hide(conf.get(CONF_CA_DIR), "ca_dir")
    register_tool_views(hass)
    default_dir = Path(hass.config.path("lg_laundry_ca"))

    def open_ca():
        folder = Path(conf[CONF_CA_DIR]) if CONF_CA_DIR in conf else default_dir
        if CONF_CA_DIR not in conf and (Path(OLD_CA_DIR) / "tls.crt").exists():
            folder = Path(OLD_CA_DIR)
        return open_authority(folder, list(dict.fromkeys(h for h in hosts if h)))

    try:
        authority = await hass.async_add_executor_job(open_ca)
    except CAError as err:
        log.error("ca_unusable", "Appliances can't be set up: the CA can't be used", reason=err)
        hass.data[DOMAIN] = _Settings(conf, None, str(err))
    else:
        for note in authority.notes:
            log.warning("ca", note)
        enrollment = Enrollment(conf[CONF_API_SERVER], mqtt_server, authority)
        hass.data[DOMAIN] = _Settings(conf, enrollment)
        register_views(hass, enrollment)


async def _live_activity(hass: HomeAssistant) -> ModuleType | None:
    """Loaded only when asked for: it needs parts of mobile_app that may change, and the rest works without it."""
    try:
        module = await async_import_module(hass, f"{__package__}.live_activity")
    except ImportError as err:
        log.error("live_activity_off", "Running cycles on phones don't work with this version of Home Assistant. Everything else does", reason=err)
        return None
    return module


async def async_show_cycles(hass: HomeAssistant, entry: ConfigEntry, conf: ConfigType | None) -> None:
    """Running cycles on phones: on, with another page, or off (None). The appliances stay connected."""
    settings: _Settings = hass.data[DOMAIN]
    hub: Hub = entry.runtime_data
    if hub.unfollow:
        hub.unfollow()
        hub.unfollow = None
    settings.showing = conf
    if conf is None:
        return
    if settings.live_activity is None:
        settings.live_activity = await _live_activity(hass)
    if settings.live_activity is not None:
        hub.unfollow = await settings.live_activity.async_follow(hass, hub, conf)


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    if DOMAIN not in hass.data:
        if entry.source != SOURCE_USER:
            raise ConfigEntryError("There is no lg_laundry: in configuration.yaml. Add it, or remove this entry")
        try:
            conf = CONFIG_SCHEMA({DOMAIN: entry.options.get(CONF_SETTINGS, {})})[DOMAIN]
        except vol.Invalid as err:
            raise ConfigEntryError(f"The settings can't be used: {err}") from err
        await _prepare(hass, conf)
        hass.data[DOMAIN].yaml = False
    settings: _Settings = hass.data[DOMAIN]
    conf = settings.conf
    kept, settings.kept = settings.kept, None
    if kept is not None:
        transport = kept.transport
    elif CONF_MQTT_SERVER in conf:
        transport = Broker(hass)
    elif settings.enrollment is None:
        raise ConfigEntryError(settings.problem)
    else:
        transport = BuiltIn(
            hass,
            settings.enrollment.authority,
            conf.get(CONF_MQTT_PORT, DEFAULT_MQTT_PORT),
        )
    appliances = {
        a[CONF_ID]: Appliance(a[CONF_ID], a[CONF_NAME], a[CONF_TYPE], a.get(CONF_MODEL))
        for a in [*entry.options.get(CONF_APPLIANCES, []), *entry.data[CONF_APPLIANCES]]  # configuration.yaml comes last, and wins
    }
    # Gone for good: the Laundry alerts switches (every mobile app device gets the alerts; people opt out in iOS
    # Settings) and the washer's "Cycles" sensor (it was washes since Tub Clean, now sensor tub_clean_count).
    registry = er.async_get(hass)
    for old in er.async_entries_for_config_entry(registry, entry.entry_id):
        if old.domain == "switch" or (old.domain == "sensor" and old.unique_id.endswith("_cycles")):
            registry.async_remove(old.entity_id)
    if kept is not None:
        hub = entry.runtime_data = kept
        hub.async_configure(appliances)
    else:
        models = await hass.async_add_executor_job(Library)
        for file, reason in await hass.async_add_executor_job(models.load_own, Path(hass.config.path(MODEL_FILES))):
            log.error("model_file_unusable", "A model file can't be used", file=file, reason=reason)
        hub = entry.runtime_data = Hub(hass, appliances, transport, models)

    async def stop(*_) -> None:
        if settings.kept is not hub:
            await hub.async_stop()

    async def start_broker() -> None:
        try:
            await hub.async_start()
        except OSError as err:
            log.error("not_started", "The appliances can't be reached", reason=err)

    await async_show_cycles(hass, entry, conf.get(CONF_LIVE_ACTIVITY, entry.options.get(CONF_LIVE_ACTIVITY)))

    @callback
    def unfollow() -> None:
        if hub.unfollow:
            hub.unfollow()
            hub.unfollow = None

    entry.async_on_unload(unfollow)
    if isinstance(transport, BuiltIn) and kept is None:
        try:
            await hub.async_start()
        except OSError as err:
            await hub.async_stop()
            raise ConfigEntryNotReady(
                f"Can't open port {transport.mqtt_port} for the appliances ({err}). Set mqtt_port to a free port"
            ) from err
    # With your own broker a proxy usually serves HTTPS already, so there it is only on when asked for.
    https_port = conf.get(CONF_HTTPS_PORT, 0 if isinstance(transport, Broker) else DEFAULT_HTTPS_PORT)
    if https_port and settings.enrollment is not None:
        await _serve_https(hass, entry, settings.enrollment, https_port)
    log.info(
        "running", "LG Laundry runs", server="own broker" if isinstance(transport, Broker) else "built-in",
        mqtt_port=None if isinstance(transport, Broker) else transport.mqtt_port, https_port=https_port or None,
        own_proxy=CONF_MQTT_HOST in conf, appliances=len(appliances), lock_screen=settings.showing is not None,
    )
    entry.async_on_unload(stop)
    entry.async_on_unload(hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop))
    await hass.config_entries.async_forward_entry_setups(entry, PLATFORMS)
    if isinstance(transport, Broker) and kept is None:  # may wait minutes for the broker
        entry.async_create_background_task(hass, start_broker(), f"{DOMAIN} start")
    return True


async def _serve_https(hass: HomeAssistant, entry: ConfigEntry, enrollment: Enrollment, port: int) -> None:
    context = await hass.async_add_executor_job(tls_context, enrollment.authority, Log("https"))
    try:
        runner = await https.serve(port, context, enrollment)
    except OSError as err:
        # Appliances that are already set up don't need it.
        log.error(
            "https_port_taken", "Can't serve https://common.lgthinq.com. Appliances already set up keep working, but no new one "
            "can be set up. If something else on this machine uses the port, let that pass the requests on: "
            "docs/server-setup.md, \"Port 443 is taken\"", port=port, reason=err,
        )
        return

    async def stop(*_) -> None:
        await runner.cleanup()

    entry.async_on_unload(stop)
    entry.async_on_unload(hass.bus.async_listen_once(EVENT_HOMEASSISTANT_STOP, stop))


async def async_unload_entry(hass: HomeAssistant, entry: ConfigEntry) -> bool:
    return await hass.config_entries.async_unload_platforms(entry, PLATFORMS)


async def async_remove_entry(hass: HomeAssistant, entry: ConfigEntry) -> None:
    await Store(hass, 1, LOG_FILE).async_remove()
