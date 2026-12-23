"""A made-up home for the guides' pictures of DNS servers, proxies, a broker and Home Assistant (dev/screenshots-servers.mjs).
Real programs in Docker, at the addresses that the guides use, with a simulated washer and dryer:

    python3 dev/servers.py up       prints where each one's page is on this machine
    python3 dev/servers.py down
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "tests/end-to-end"))
from run import IMAGE, WM4000_WASHING, docker, fixture, until  # noqa: E402

NAME, LOGIN = "lg-pictures", "pictures-only"
AT = Path(tempfile.gettempdir()) / NAME
WASHER, DRYER, NEW = (f"0000000{n}-0000-4000-8000-0000000{x}" for n, x in ((1, "01a2b"), (2, "03c4d"), (3, "05e6f")))
PAGES = {"adguard": 18080, "pihole": 18081, "technitium": 18082, "openwrt": 18083, "traefik": 18084, "npm": 18085, "ha": 18123}
CONFIG = f"""default_config:
lg_laundry:
  mqtt_server: ssl://lg-mqtt.home.arpa:8883
  https_port: 443
  live_activity:
  appliances:
    - {{id: {WASHER}, name: Washer, type: washer}}
    - {{id: {DRYER}, name: Dryer, type: dryer}}
logger:
  default: warning
  logs:
    custom_components.lg_laundry: info
"""


def run(name: str, last: int, image: str, *args: str, port: int | None = None, command: tuple[str, ...] = ()) -> None:
    page = ("-p", f"127.0.0.1:{PAGES[name]}:{port}") if port else ()
    docker("run", "-d", "--name", f"{NAME}-{name}", "--network", NAME, "--ip", f"192.168.1.{last}", "--hostname", name, *page, *args, image, *command)


def ask(url: str, body=None, token: str | None = None, form: bool = False, method: str | None = None):
    data = None if body is None else urllib.parse.urlencode(body).encode() if form else json.dumps(body).encode()
    request = urllib.request.Request(url, data, method=method)
    request.add_header("Content-Type", "application/x-www-form-urlencoded" if form else "application/json")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=20) as reply:
        text = reply.read()
    return json.loads(text) if text[:1] in (b"{", b"[") else text


def answers(url: str, body=None) -> bool:
    try:
        ask(url, body)
    except urllib.error.HTTPError:
        return True
    except OSError:
        return False
    return True


def page(name: str) -> str:
    return f"http://127.0.0.1:{PAGES[name]}"


def adguard() -> None:
    run("adguard", 2, "adguard/adguardhome:latest", "-p", "127.0.0.1:18090:3000", port=80)
    first = {"web": {"ip": "0.0.0.0", "port": 80}, "dns": {"ip": "0.0.0.0", "port": 53}, "username": "admin", "password": LOGIN}
    until(lambda: answers("http://127.0.0.1:18090/control/status"), 40, "AdGuard Home")
    ask("http://127.0.0.1:18090/control/install/configure", first)


def pihole() -> None:
    run("pihole", 3, "pihole/pihole:latest", "-e", f"FTLCONF_webserver_api_password={LOGIN}", "-e", "FTLCONF_dns_listeningMode=ALL", port=80)
    until(lambda: docker("inspect", "-f", "{{.State.Health.Status}}", f"{NAME}-pihole").strip() == "healthy", 90, "Pi-hole")


def technitium() -> None:
    run("technitium", 4, "technitium/dns-server:latest", "-e", f"DNS_SERVER_ADMIN_PASSWORD={LOGIN}", port=5380)
    until(lambda: answers(page("technitium")), 40, "Technitium")


def openwrt() -> None:
    boot = (
        "touch /etc/config/network; uci set network.lan=interface; uci set network.lan.device=eth0; uci set network.lan.proto=static;"
        f"uci set network.lan.ipaddr=192.168.1.1/24; uci set network.lan.gateway=192.168.1.254; uci add_list network.lan.dns=1.1.1.1; uci commit network; printf '{LOGIN}\\n{LOGIN}\\n' | passwd root; rm -f /etc/rc.d/S*firewall;"
        "exec /sbin/init"
    )
    run("openwrt", 1, "openwrt/rootfs:aarch64_generic", "--privileged", port=80, command=("/bin/sh", "-c", boot))
    # The image is without the web page.
    web = "echo nameserver 1.1.1.1 > /etc/resolv.conf; apk update && apk add luci && /etc/init.d/uhttpd enable && /etc/init.d/uhttpd restart"
    until(lambda: "luci" in docker("exec", f"{NAME}-openwrt", "sh", "-c", f"ls /www | grep luci || ({web}) >/dev/null 2>&1", check=False), 90, "OpenWrt")


def broker_and_home() -> None:
    ha = AT / "ha"
    (ha / "custom_components").mkdir(parents=True)
    subprocess.run(["cp", "-R", str(ROOT / "custom_components/lg_laundry"), str(ha / "custom_components/")], check=True)
    (ha / "configuration.yaml").write_text(CONFIG)
    run("ha", 20, IMAGE, "--add-host", "mosquitto:192.168.1.40", "-v", f"{ha}:/config", port=8123)
    until(lambda: answers(f"{page('ha')}/api/onboarding"), 90, "Home Assistant")
    client = f"{page('ha')}/"
    person = {"name": "Alex", "username": "alex", "password": LOGIN, "language": "en", "client_id": client}
    code = ask(f"{page('ha')}/api/onboarding/users", person)["auth_code"]
    tokens = ask(f"{page('ha')}/auth/token", {"grant_type": "authorization_code", "code": code, "client_id": client}, form=True)
    token = tokens["access_token"]
    for step in ("core_config", "analytics"):
        ask(f"{page('ha')}/api/onboarding/{step}", {}, token)
    ask(f"{page('ha')}/api/onboarding/integration", {"client_id": client, "redirect_uri": client}, token)
    (AT / "tokens.json").write_text(json.dumps(tokens))

    servers = AT / "servers"
    servers.mkdir()
    (servers / "acl").write_text((ROOT / "examples/own-servers/mosquitto/acl").read_text())
    (servers / "mosquitto.conf").write_text(
        "password_file /m/passwords\nacl_file /m/acl\nlistener 1883\nlistener_allow_anonymous false\n"
        "listener 8883\nlistener_allow_anonymous true\ncertfile /m/server.crt\nkeyfile /m/server.key\nlog_type all\n"
    )
    until(lambda: (ha / "lg_laundry_ca/server.key").exists(), 60, "the certificates")
    # Home Assistant's user may read everything here, for the picture of a listening Home Assistant.
    copy = f"cp /ha/lg_laundry_ca/server.* /m/ && printf '\\nuser homeassistant\\ntopic readwrite #\\n' >> /m/acl && mosquitto_passwd -b -c /m/passwords homeassistant {LOGIN} && chmod 644 /m/*"
    docker("run", "--rm", "-v", f"{ha}:/ha", "-v", f"{servers}:/m", "--entrypoint", "sh", "eclipse-mosquitto:2", "-c", copy)
    run("mosquitto", 40, "eclipse-mosquitto:2", "-v", f"{servers}/mosquitto.conf:/mosquitto/config/mosquitto.conf", "-v", f"{servers}:/m")
    login = {"broker": "192.168.1.40", "port": 1883, "username": "homeassistant", "password": LOGIN, "other_settings": {"set_client_cert": False, "set_ca_cert": "off"}}

    def connected() -> bool:
        flow = ask(f"{page('ha')}/api/config/config_entries/flow", {"handler": "mqtt"}, token)
        return ask(f"{page('ha')}/api/config/config_entries/flow/{flow['flow_id']}", login, token)["type"] == "create_entry"

    until(connected, 30, "the broker")
    docker("restart", "-t", "20", f"{NAME}-ha")
    until(lambda: answers(f"{page('ha')}/manifest.json"), 90, "Home Assistant after a restart")
    machines = (("washer", WASHER, "F3P2CYUBE__", WM4000_WASHING), ("dryer", DRYER, "UDV_TI4441_US", fixture("dryer-normal.jsonl")), ("dryer", NEW, "RV13B6BSD_D_US_WIFI", None))
    for n, (kind, uuid, model, frame) in enumerate(machines):
        run(f"machine{n}", 51 + n, IMAGE, "--add-host", "common.lgthinq.com:192.168.1.20", "--add-host", "lg-mqtt.home.arpa:192.168.1.40",
            "-v", f"{ROOT}/tests:/tests:ro", "--restart", "on-failure", "--entrypoint", "python3",
            command=("/tests/simulator/appliance.py", "--https", "common.lgthinq.com:443", "--type", kind, "--uuid", uuid, "--model", model,
                     *(("--frame", frame) if frame else ()), "--seconds", "86400"))  # fmt: skip


def proxies() -> None:
    folder = AT / "traefik"
    folder.mkdir()
    (folder / "lg.yaml").write_text((ROOT / "examples/own-servers/traefik.yaml").read_text().split("\ntls:")[0])
    run("traefik", 30, "traefik:v3", "-v", f"{folder}/lg.yaml:/etc/traefik/dynamic.yaml", port=8080, command=(
        "--api.insecure=true", "--entryPoints.websecure.address=:443", "--providers.file.filename=/etc/traefik/dynamic.yaml"))  # fmt: skip
    run("npm", 31, "jc21/nginx-proxy-manager:latest", "-v", "/data", "-v", "/etc/letsencrypt", "-e", "INITIAL_ADMIN_EMAIL=alex@example.com", "-e", f"INITIAL_ADMIN_PASSWORD={LOGIN}", port=81)
    until(lambda: answers(f"{page('npm')}/api/"), 80, "Nginx Proxy Manager")


def up() -> None:
    AT.mkdir()
    docker("network", "create", "--subnet", "192.168.1.0/24", "--gateway", "192.168.1.254", NAME)
    start = time.monotonic()
    with ThreadPoolExecutor() as together:
        for done in [together.submit(f) for f in (adguard, pihole, technitium, openwrt, broker_and_home, proxies)]:
            done.result()
    print(json.dumps({name: page(name) for name in PAGES}), f"after {time.monotonic() - start:.0f} s")


def down() -> None:
    names = docker("ps", "-aq", "--filter", f"name=^{NAME}-").split()
    if names:
        docker("rm", "-f", "-v", *names)
    docker("network", "rm", NAME, check=False)
    if AT.exists():
        docker("run", "--rm", "-v", f"{AT}:/d", "--entrypoint", "sh", "eclipse-mosquitto:2", "-c", "rm -rf /d/*", check=False)
        AT.rmdir()


if __name__ == "__main__":
    {"up": up, "down": down}[sys.argv[1]]()
