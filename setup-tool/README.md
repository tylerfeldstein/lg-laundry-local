# The setup

Three programs for a computer with Wi-Fi, which you can take to the machine. They need [Node.js](https://nodejs.org) 22.18 or
later.

| Program | Start | For |
|---|---|---|
| **The setup in the browser** | `pnpm install` once, then `pnpm start` | Everything, from start to finish: [install.md](../docs/install.md) |
| The setup in the terminal | `node src/setup.ts` | Only the network check and the machine's Wi-Fi: [by-hand.md](../docs/by-hand.md) |
| The decoding tool | `node src/decode.ts` | Models that the integration doesn't know: [other-models.md](../docs/other-models.md) |

Without pnpm, write `npx pnpm`. The two for the terminal need no packages.

## The setup in the browser

`pnpm start` builds the page, serves it on `127.0.0.1` at a free port, and opens the browser. The parts:

| Path | Holds |
|---|---|
| `src/web/engine.ts` | The setup itself: the jobs, and what is true now. It decides whether something worked |
| `src/web/state.ts` | `State`, everything the page gets to see |
| `src/web/home.ts` | Home Assistant: signing in, installing, restarting, its settings, the machines, the dashboard page |
| `src/web/server.ts`, `dev.ts` | The web server, and the one with hot reload |
| `src/network/` | Finding Home Assistant (mDNS), DNS servers and their records, this computer's Wi-Fi |
| `src/check.ts`, `src/steps.ts`, `src/session.ts` | What the setup in the terminal uses too: the network check and talking to the machine |
| `ui/` | The page: React and Tailwind. [ui/DESIGN.md](ui/DESIGN.md) has the design and its rules |

The server only listens on this computer and only answers with the right `Host`. The address has a random key after `#`, new
at every start; every request needs it. The page can load nothing from other places. You sign in on Home Assistant's own page.
What the setup gets from that is only in memory, and is revoked when you sign out. Passwords for the DNS server and the Wi-Fi are
used and forgotten.

It switches the computer's Wi-Fi with what the system has: `networksetup` on a Mac, `netsh` on Windows, NetworkManager on
Linux. Where that doesn't work, the page says which network to join, and goes on when you have.

| Environment | Does |
|---|---|
| `THINQ_PORT` | The port. Default: a free one; 5180 with `pnpm dev` |
| `THINQ_KEY` | The key in the address, instead of a random one |
| `THINQ_NO_BROWSER=1` | Doesn't open the browser |

# The setup in the terminal

Puts a washer or dryer on your home Wi-Fi, where it enrolls by itself with `lg_laundry` in Home Assistant.

## When to run it

Only when an appliance has to be set up again:

- the home Wi-Fi's name or password changed,
- the appliance was reset or lost its Wi-Fi settings,
- your CA changed: every appliance holds the CA it got at setup,
- a new LG appliance, or one that used LG's cloud and the ThinQ app until now.

Don't run it against an appliance that already reports to Home Assistant: setup clears its registration
(`setDeviceInit`), and it is offline until it enrolls again.

## Setting an appliance up

[by-hand.md](../docs/by-hand.md#4-put-each-appliance-on-your-wi-fi) goes through it step by step, and has what to look at
afterwards. In short, from the folder that contains `setup-tool`, with the computer on your home network:

```bash
node setup-tool/src/setup.ts
```

## Options

| Flag | Does |
|---|---|
| `--check` | Only the network check |
| `--info-only` | Only reads the appliance (model, uuid, firmware, `isReg`) on its own network; changes nothing |
| `--skip-check` | Doesn't check first, for when the computer is already on the appliance's network |
| `--init` | Clears an earlier registration even if the appliance reports none (it is cleared anyway when `isReg=Y`) |
| `--no-rejoin` | Leaves the computer on the appliance's network at the end |
| `--security X` | `WPA2_PSK` (default), `WPA3_SAE`, `WPA_PSK` or `OPEN`. Only the default was tried |
| `--help` | Usage |

Instead of the questions it can take the environment variables `THINQ_WIFI_SSID` and `THINQ_WIFI_PASSWORD` (never type the
password on a command line, which is kept in the history). Others, rarely needed: `THINQ_DEVICE_IP` (default
`192.168.120.254`), `THINQ_WIFI_INTERFACE` (Mac; found by itself), `THINQ_API_SERVER` and `THINQ_MQTT_SERVER` (see "What it
sends").

## What it sends

All on the appliance's SoftAP, as JSON objects over TLS 1.2 to `192.168.120.254:5500` (legacy ECDHE-RSA suites;
the appliance's certificate is self-signed and not checked):

| Request | Data |
|---|---|
| `getDeviceInfo` | `publicKey` (the setup key, below), `apiServer: https://common.lgthinq.com`, `mqttServer` (`THINQ_MQTT_SERVER`, default `ssl://common.lgthinq.com:8886`). The firmware ignores both servers and always asks `common.lgthinq.com/route`, so a different name here does no harm: only what `lg_laundry` answers counts |
| `setDeviceInit` | Only when `isReg=Y` or with `--init`: drops a stored key, certificate and registration |
| `setCertInfo` | A random one-time `otp`, service code `SVC202`, phase `OP` |
| `setApInfo` | SSID and password in base64, and the kind of security (`--security`). Never printed |
| `releaseDev` | The appliance leaves setup mode |

The **setup key** is an RSA-2048 pair the tool makes on its first run in `pki/`. The module answers `getDeviceInfo`
with `encrypt_val`, encrypted to that key, and the tool decrypts it as a self-check (`encrypt_val decrypts with our
key`). Nothing else uses it: the CA and client certificates come from `lg_laundry`. A lost key is simply made again.

## Secrets and local files

- The Wi-Fi password is typed in the page, or read hidden from the terminal (or from `THINQ_WIFI_PASSWORD`), sent only inside `setApInfo`,
  never printed, never written to disk. As a second guard every printed line passes a filter that replaces the
  password and its base64 form with `***`.
- `captures/` (gitignored): a log of each run, `setup-<time>.log`, in the [integration's form](../docs/logs.md) and without
  the Wi-Fi's name, the full uuid or addresses, so it can be posted. Don't post `setup-<uuid>.json`, the appliance's whole
  `getDeviceInfo` answer. The decoding tool keeps its log, its answers so far and the model file there too.
- `pki/` (gitignored): the setup key pair.
- `.gitignore` also keeps out keys, certificates and packet captures. Commit none.

## Development

```bash
pnpm install
pnpm dev          # the setup in the browser, with hot reload
pnpm typecheck
pnpm lint
pnpm test
```

`pnpm dev` shows a change to the page at once, and starts the server again after a change in `src/`.

**Without a machine, DNS server or Home Assistant,** the page can be tried against made-up ones. `PRETEND` picks what goes wrong;
the list is at the top of the file:

```bash
node src/web/dev.ts tests/pretend.ts
PRETEND=docker,port node src/web/dev.ts tests/pretend.ts
```

**With real ones,** in Docker: `tests/end-to-end/web.py` builds a whole home (a DNS server, Home Assistant, and a proxy or a broker
if you want), goes through the setup, and ends with a simulated washer that reports to Home Assistant. The start of the file has
the choices.

| File | Holds |
|---|---|
| `src/setup.ts` | The setup in the terminal: questions, and the order |
| `src/steps.ts` | Its steps at the machine, which the page uses too |
| `src/check.ts` | The network check |
| `src/wifi.ts` | Rejoining the home Wi-Fi on a Mac |
| `src/session.ts` | TLS connection to the appliance and the JSON request/response session |
| `src/args.ts` | Flags and usage |
| `src/config.ts` | Defaults and env overrides, the TLS profile, the OpenSSL path |
| `src/pki.ts` | The setup key pair and the `encrypt_val` check |
| `src/prompt.ts` | Questions in the terminal |
| `src/transcript.ts` | The log file, and what is left out of it |
| `src/decode.ts` | The decoding tool |
| `src/decoding/` | Its parts: the conversation (`guide.ts`), finding a value in the records (`find.ts`), making the file (`build.ts`), Home Assistant (`home.ts`), the known models (`models.ts`) |

CI (`.github/workflows/ci.yml`) runs typecheck, lint, the tests and the build, `--help` of both tools for the terminal, and the
setup in the browser in several homes in Docker.

Without an appliance, `node src/setup.ts --info-only` gives up after 10 seconds with
`no answer from 192.168.120.254:5500`: that is the expected result off the appliance's network.
