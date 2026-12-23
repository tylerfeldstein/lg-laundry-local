"""The setup in the browser, from a Home Assistant without anything to a washer on a dashboard, in homes of several kinds.
Needs Docker:

    python3 tests/end-to-end/web.py                          all of HOMES, a few at a time
    python3 tests/end-to-end/web.py pihole published builtin     one of them, or another mix

    DNS server       adguard, pihole, technitium, openwrt, dnsmasq, unbound
    Home Assistant   direct (Home Assistant OS, or Docker with the host's network) or published (Docker with published ports)
    port 443, MQTT   builtin; nginx (on Home Assistant's own computer), caddy or traefik (on another one); broker (your own
                     Mosquitto); broker+caddy; app (builtin, next to the Mosquitto app of Home Assistant OS)

The server behind the page runs next to a real Home Assistant, and setup-tool/tests/end-to-end.ts does what the page does.
Everything the page tells the user to do elsewhere is done here with exactly the text that the page shows. Only two things
are made up: the computer's Wi-Fi, and the washer (first in setup mode, then tests/simulator).
HA_IMAGE and NODE_IMAGE pick other versions.
"""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import platform
import signal
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request

from run import IMAGE, MOSQUITTO, NODE, PROXIES, ROOT, WM4000_WASHING, Home, docker, until

HOMES = [
    ("adguard", "direct", "builtin"),
    ("pihole", "published", "builtin"),
    ("technitium", "direct", "traefik"),
    ("openwrt", "direct", "broker"),
    ("dnsmasq", "direct", "nginx"),
    ("unbound", "published", "caddy"),
    ("adguard", "published", "broker+caddy"),
    ("technitium", "direct", "app"),
]
AT_ONCE = 4
WASHER = "01234567-89ab-cdef-0123-456789abcdef"  # setup-tool/tests/appliance.ts
LOGIN = "e2e-only"
LG = "203.0.113.9"  # what LG's name leads to before there is a record; nothing is there
OWN = "192.168.1.20"  # in the examples
APP = "ghcr.io/home-assistant/app-mosquitto:7.1.3"


def address(container: str, network: str | None = None) -> str:
    networks = json.loads(docker("inspect", "-f", "{{json .NetworkSettings.Networks}}", container))
    return (networks[network] if network else next(iter(networks.values())))["IPAddress"]


class Dns:
    """A DNS server as it is before the setup: it has no record, so the name leads to LG."""

    def __init__(self, home: Home, kind: str):
        self.home, self.kind = home, kind
        # Where it asks for what it doesn't know. A server of the internet would do, but many networks let nobody ask one.
        self.upstream = address(self._dnsmasq("upstream", f"no-resolv\nserver=127.0.0.11\naddress=/lgthinq.com/{LG}\n"))
        self.container = getattr(self, kind)()
        self.address = address(self.container)

    def sh(self, script: str) -> str:
        return docker("exec", self.container, "sh", "-c", script)

    def adguard(self) -> str:
        home = self.home
        container = home.run("dns", "adguard/adguardhome:latest", *home.publish(3000, 80))
        web, dns = {"ip": "0.0.0.0", "port": 80}, {"ip": "0.0.0.0", "port": 53}
        body = json.dumps({"web": web, "dns": dns, "username": "admin", "password": LOGIN}).encode()

        def configured() -> bool:
            request = urllib.request.Request(f"http://127.0.0.1:{home.ports[3000]}/control/install/configure", body)
            request.add_header("Content-Type", "application/json")
            try:
                return urllib.request.urlopen(request, timeout=20).status == 200
            except OSError:
                return False

        until(configured, 40, "AdGuard Home to start")

        def asks() -> bool:
            login = base64.b64encode(f"admin:{LOGIN}".encode()).decode()
            request = urllib.request.Request(f"http://127.0.0.1:{home.ports[80]}/control/dns_config", json.dumps({"upstream_dns": [self.upstream]}).encode())
            request.add_header("Content-Type", "application/json")
            request.add_header("Authorization", f"Basic {login}")
            try:
                return urllib.request.urlopen(request, timeout=20).status == 200
            except OSError:
                return False

        until(asks, 40, "AdGuard Home to take its settings")
        return container

    def pihole(self) -> str:
        options = ("-e", f"FTLCONF_webserver_api_password={LOGIN}", "-e", "FTLCONF_dns_listeningMode=ALL", "-e", f"FTLCONF_dns_upstreams={self.upstream}")
        container = self.home.run("dns", "pihole/pihole:latest", *options)
        until(lambda: docker("inspect", "-f", "{{.State.Health.Status}}", container).strip() == "healthy", 90, "Pi-hole to start")
        return container

    def technitium(self) -> str:
        home = self.home
        container = home.run("dns", "technitium/dns-server:latest", *home.publish(5380), "-e", f"DNS_SERVER_ADMIN_PASSWORD={LOGIN}",
                             "-e", f"DNS_SERVER_FORWARDERS={self.upstream}")  # fmt: skip
        until(lambda: self.ask_technitium("user/login", user="admin", **{"pass": LOGIN}), 40, "Technitium to start")
        token = self.ask_technitium("user/login", user="admin", **{"pass": LOGIN})["token"]
        # The upstream's answer for LG is made up, so it isn't signed as the real one's parents say.
        assert self.ask_technitium("settings/set", token=token, dnssecValidation="false")
        return container

    def ask_technitium(self, path: str, **query: str) -> dict | None:
        try:
            url = f"http://127.0.0.1:{self.home.ports[5380]}/api/{path}?{urllib.parse.urlencode(query)}"
            said = json.load(urllib.request.urlopen(url, timeout=10))
        except OSError:
            return None
        return said if said["status"] == "ok" else None

    def openwrt(self) -> str:
        # The real system with its own services. Its LAN is Docker's network.
        boot = (
            "A=$(ip -4 -o addr show eth0 | awk '{print $4}'); G=$(ip route | awk '/default/{print $3}');"
            "touch /etc/config/network; uci set network.lan=interface; uci set network.lan.device=eth0; uci set network.lan.proto=static;"
            "uci set network.lan.ipaddr=$A; uci set network.lan.gateway=$G; uci commit network;"
            f"uci set dhcp.@dnsmasq[0].noresolv=1; uci add_list dhcp.@dnsmasq[0].server={self.upstream}; uci set dhcp.lan.ignore=1; uci commit dhcp;"
            "rm -f /etc/rc.d/S*firewall; exec /sbin/init"
        )
        chip = "aarch64_generic" if platform.machine() in ("arm64", "aarch64") else "x86-64"
        container = self.home.run("dns", f"openwrt/rootfs:{chip}", "--privileged", command=("/bin/sh", "-c", boot))
        until(lambda: "dnsmasq -C" in docker("exec", container, "ps", check=False), 60, "OpenWrt to start")
        return container

    def _alpine(self, package: str, config: str, command: str, name: str = "dns") -> str:
        script = f"apk add -q {package} && mkdir -p /c && printf '%s' \"$CONFIG\" > /c/conf && while :; do {command}; sleep .2; done"
        return self.home.run(name, "alpine:3", "-e", f"CONFIG={config}", command=("sh", "-c", script))

    def _dnsmasq(self, name: str, config: str) -> str:
        return self._alpine("dnsmasq", config, "dnsmasq -k -C /c/conf", name)

    def dnsmasq(self) -> str:
        return self._dnsmasq("dns", f"no-resolv\nserver={self.upstream}\n")

    def unbound(self) -> str:
        config = f'server:\n  interface: 0.0.0.0\n  access-control: 0.0.0.0/0 allow\nforward-zone:\n  name: "."\n  forward-addr: {self.upstream}\n'
        return self._alpine("unbound", config, "unbound -d -c /c/conf")

    def add(self, text: str, records: list[dict]) -> None:
        """What the page says to do on this server."""
        if self.kind == "technitium":
            token = self.ask_technitium("user/login", user="admin", **{"pass": LOGIN})["token"]
            for r in records:
                assert self.ask_technitium("zones/create", token=token, zone=r["name"], type="Primary")
                assert self.ask_technitium("zones/records/add", token=token, domain=r["name"], type="A", ttl="300", ipAddress=r["address"])
        elif self.kind in ("dnsmasq", "unbound"):
            subprocess.run(["docker", "exec", "-i", self.container, "sh", "-c", f"cat >> /c/conf && pkill {self.kind}"],
                           input="\n" + text + "\n", text=True, check=True)  # fmt: skip
        else:
            self.sh(text)  # commands to run on it


def start_lan(home: Home, ports: tuple[int, ...]) -> str:
    """The computer that Home Assistant's container publishes its ports on."""
    ha = address(f"{home.id}-ha")
    relay = " & ".join(f"socat TCP-LISTEN:{p},fork,reuseaddr TCP:{ha}:{p}" for p in ports)
    container = home.run("lan", "alpine:3", command=("sh", "-c", f"apk add -q socat && ({relay} & wait)"))
    docker("network", "connect", home.inner, container)
    return container


def main(kind: str, where: str, front: str) -> None:
    title = f"{kind}, {where}, {front}"
    proxy = next((p for p in PROXIES if p in front), None)
    home = Home("zeroconf:\n", installed=False)
    home.inner = f"{home.id}-inner" if where == "published" else home.id
    share = Path(tempfile.mkdtemp(prefix="lg-e2e-share-"))
    try:
        if home.inner != home.id:
            docker("network", "create", home.inner)
        with ThreadPoolExecutor() as both:
            dns_server = both.submit(Dns, home, kind)
            home.start(network=home.inner)
            dns = dns_server.result()
        servers = home.dir / "servers"
        servers.mkdir()
        if "broker" in front or front == "app":
            start_broker(home, servers, app=front == "app")
        ha = f"{home.id}-ha"
        machine = ha
        if where == "published":
            machine = start_lan(home, (8123, 8886) if proxy == "nginx" else (8123, 8886, 443))
        own = address(machine, home.id)
        beside = proxy == "nginx"
        at = own
        if proxy and not beside:
            at = address(home.run("other", "alpine:3", command=("sleep", "infinity")))
        setup = f"{home.id}-setup"
        home.containers.append(setup)
        environment = {
            "THINQ_DEVICE_IP": "127.0.0.1", "THINQ_DEVICE_PORT": "5500", "THINQ_CAPTURES_DIR": "/tmp/c", "THINQ_PKI_DIR": "/tmp/p",
            "DNS_KIND": kind, "DNS_ADDRESS": dns.address, "DNS_LOGIN": LOGIN, "HOME_ADDRESS": own, "WHERE": where,
            "PROXY": proxy or "", "PROXY_ADDRESS": at if proxy else "",
            "BROKER_ADDRESS": address(f"{home.id}-mosquitto", home.id) if "broker" in front else "",
        }  # fmt: skip
        docker("run", "-d", "--name", setup, "--network", home.id, "--dns", dns.address, "-v", f"{ROOT}:/repo:ro", "-v", f"{home.dir}/ha:/ha",
               "-v", f"{share}:/share", *(x for k, v in environment.items() for x in ("-e", f"{k}={v}")),
               NODE, "node", "/repo/setup-tool/tests/end-to-end.ts")  # fmt: skip

        def certificates() -> None:
            copy = "cp /ha/lg_laundry_ca/server.* /m/ && chmod 644 /m/*"
            docker("run", "--rm", "-v", f"{home.dir}/ha:/ha", "-v", f"{servers}:/m", "--entrypoint", "sh", IMAGE, "-c", copy)

        def do_proxy(_: dict) -> None:
            certificates()
            image, example, inside, args = PROXIES[proxy]
            site = (ROOT / "examples/own-servers" / example).read_text().replace(OWN, own).replace("/ssl/lgthinq/", "/m/")
            (servers / example).write_text(site)
            name = f"{home.id}-proxy"
            home.containers.insert(0, name)
            docker("run", "-d", "--name", name, "--network", f"container:{machine if beside else f'{home.id}-other'}",
                   "-v", f"{servers}:/m", "-v", f"{servers}/{example}:{inside}", image, *args)  # fmt: skip

        def do_broker(_: dict) -> None:
            certificates()
            (servers / "acl").write_text((ROOT / "examples/own-servers/mosquitto/acl").read_text())
            (servers / "mosquitto.conf").write_text(MOSQUITTO["2"] + "certfile /m/server.crt\nkeyfile /m/server.key\n")
            for _ in range(5):  # Docker may show it the file before it is whole
                docker("restart", f"{home.id}-mosquitto")
                time.sleep(1)
                if docker("inspect", "-f", "{{.State.Running}}", f"{home.id}-mosquitto").strip() == "true":
                    break

        def do_trust(_: dict) -> None:
            file = home.dir / "ha/configuration.yaml"
            trust = f"http:\n  use_x_forwarded_for: true\n  trusted_proxies: [{at}]\n"
            file.write_text(file.read_text().replace("http:\n", trust, 1))
            docker("restart", "-t", "20", ha)
            until(lambda: "8123" in docker("exec", ha, "sh", "-c", "netstat -ltn"), 60, "Home Assistant to come back")

        def do_washer(_: dict) -> None:
            # It has only the DNS server, like a real one.
            home.run("washer", IMAGE, "--dns", dns.address, "-v", f"{ROOT}/tests:/tests:ro", "--entrypoint", "python3",
                     command=("/tests/simulator/appliance.py", "--https", "common.lgthinq.com:443", "--type", "washer", "--uuid", WASHER,
                              "--model", "F3P2CYUBE__", "--frame", WM4000_WASHING, "--seconds", "600"))  # fmt: skip

        todo = {
            "proxy": do_proxy, "broker": do_broker, "trust": do_trust, "washer": do_washer,
            "dns": lambda said: dns.add(said["text"], said["records"]), "lifetime": lambda said: dns.sh(said["text"]),
        }  # fmt: skip
        running = lambda: docker("inspect", "-f", "{{.State.Running}}", setup).strip() == "true"  # noqa: E731
        end = time.monotonic() + 540
        while running():
            for file in share.glob("*.json"):
                todo[file.stem](json.loads(file.read_text()))
                file.unlink()  # says that it is done
            assert time.monotonic() < end, "gave up waiting for the setup to end"
            time.sleep(0.3)
        code = docker("inspect", "-f", "{{.State.ExitCode}}", setup).strip()
        assert code == "0", f"the setup ended with {code}"

        # What it leaves behind has to work without it, and after a restart.
        home.restart()
        until(lambda: home.state("sensor.washer_status") == "washing", 60, "the washer after a restart")
        # The setup asks for the integration before it is there.
        errors = [x for x in home.logs().splitlines() if " ERROR " in x and "lg_laundry" in x and "Cannot find integration" not in x]
        assert not errors, "\n".join(errors)
        print("\n".join(x for x in docker("logs", setup).splitlines() if x.startswith("ok  ") and not x.startswith("ok   ")))
        print(f"PASSED: {title}")
    except BaseException:
        for name in ("setup", "ha", "proxy", "mosquitto", "washer"):
            if f"{home.id}-{name}" in home.containers:
                print(f"----- {name}\n{docker('logs', f'{home.id}-{name}', check=False)[-4500:]}")
        print(f"FAILED: {title}")
        raise
    finally:
        home.close()
        docker("network", "rm", home.inner, check=False)


def start_broker(home: Home, servers: Path, app: bool) -> None:
    """A Mosquitto that Home Assistant already uses: your own, before the machines get their part in it, or the one from the app."""
    if app:
        options = {"customize": False, "customize_folder": "mosquitto", "require_certificate": False, "ssl": False, "debug": False}
        config = json.dumps({**dict.fromkeys(("cafile", "certfile", "keyfile"), ""), "log_dest": None, "log_type": None, **options})
        # As the app's own start script does it. That one needs the Supervisor.
        script = (
            f"mkdir -p /etc/mosquitto; cd /etc/mosquitto; echo \"homeassistant:$(pw -p {LOGIN})\" > pw; echo 'user homeassistant' > acl;"
            "echo \"$CONFIG\" | tempio -template /usr/share/tempio/mosquitto.gtpl -out mosquitto.conf; exec mosquitto -c mosquitto.conf"
        )
        container = home.run("mosquitto", APP, "-e", f"CONFIG={config}", "--entrypoint", "sh", command=("-c", script))
        time.sleep(3)
        said = docker("exec", container, "sh", "-c", "mosquitto_pub -h 127.0.0.1 -t x -m y 2>&1", check=False)
        assert "not authorised" in said, f"the app takes clients without a user name now: {said}"
    else:
        (servers / "mosquitto.conf").write_text("listener 1883\nallow_anonymous false\npassword_file /m/passwords\n")
        image = "eclipse-mosquitto:2"
        make = f"mosquitto_passwd -b -c /m/passwords homeassistant {LOGIN} && chmod 644 /m/passwords"
        docker("run", "--rm", "-v", f"{servers}:/m", "--entrypoint", "sh", image, "-c", make)
        container = home.run("mosquitto", image, "-v", f"{servers}/mosquitto.conf:/mosquitto/config/mosquitto.conf", "-v", f"{servers}:/m")
    if home.inner != home.id:
        docker("network", "connect", home.inner, container)
    flow = home.api("POST", "/api/config/config_entries/flow", {"handler": "mqtt"})
    other = {"set_client_cert": False, "set_ca_cert": "off"}
    login = {"broker": address(container, home.inner), "port": 1883, "username": "homeassistant", "password": LOGIN}
    if any(field["name"] == "other_settings" for field in flow["data_schema"]):  # newer versions
        login["other_settings"] = other
    done = None
    for _ in range(10):  # it may still be starting
        done = home.api("POST", f"/api/config/config_entries/flow/{flow['flow_id']}", login)
        if done and done["type"] == "create_entry":
            return
        time.sleep(1)
    raise AssertionError(done)


def everything() -> int:
    def one(home: tuple[str, str, str]) -> tuple[bool, str]:
        done = subprocess.run([sys.executable, __file__, *home], capture_output=True, text=True)
        return done.returncode == 0, done.stdout + done.stderr

    with ThreadPoolExecutor(AT_ONCE) as pool:
        results = list(pool.map(one, HOMES))
    for (fine, said), home in zip(results, HOMES, strict=True):
        print(f"\n===== {', '.join(home)}\n{said if not fine else said.strip().splitlines()[-1]}")
    return sum(not fine for fine, _ in results)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(1))  # so that the containers are removed
    if len(sys.argv) == 4:
        main(*sys.argv[1:])
    else:
        sys.exit(everything())
