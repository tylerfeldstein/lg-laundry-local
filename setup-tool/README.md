# The setup app and its tools

If you want to set up a washer or dryer, follow [Set up your washer and dryer](../docs/install.md). This page is about the programs in
this folder, for when you want to know what they do or change them. There are three, and they need [Node.js](https://nodejs.org) 22.18
or later:

| Program | Start it with | What it does |
|---|---|---|
| The setup app | `pnpm install` once, and then `pnpm start` | [The whole setup](../docs/install.md) in the browser |
| The setup in the terminal | `node src/setup.ts` | The network check and the machine's Wi-Fi, for a [setup by hand](../docs/by-hand.md) |
| The decoding tool | `node src/decode.ts` | Works out what a [model](../docs/other-models.md) reports |

If you don't have pnpm, use `npx pnpm`. The two for the terminal don't need `pnpm install`.

## The setup app

`pnpm start` builds the page, serves it on `127.0.0.1` at a free port, and opens your browser. These are its parts:

| Path | Holds |
|---|---|
| `src/web/engine.ts` | The setup itself: the jobs, and what is true now. It decides whether something worked |
| `src/web/state.ts` | `State`, everything the page gets to see |
| `src/web/home.ts` | Home Assistant: signing in, installing, restarting, its settings, the machines, the dashboard page |
| `src/web/server.ts`, `dev.ts` | The web server, and the one with hot reload |
| `src/network/` | Finding Home Assistant (mDNS), DNS servers and their records, this computer's Wi-Fi |
| `src/check.ts`, `src/steps.ts`, `src/session.ts` | What the setup in the terminal uses too: the network check and talking to the machine |
| `ui/` | The page: React and Tailwind. [ui/DESIGN.md](ui/DESIGN.md) has the design and its rules |

The server only accepts connections from the computer it runs on, and checks the `Host` header. Every request also needs the random
key at the end of the page's address, which is different each time. The page doesn't load anything from other servers.

You sign in on Home Assistant's own page. The access that the setup gets this way is only kept in memory, and is revoked when you sign
out. The passwords for your DNS server and Wi-Fi aren't saved either.

To join the machine's Wi-Fi, the app uses `networksetup` on a Mac, `netsh` on Windows, and NetworkManager on Linux. If that doesn't
work, the page shows which network to join, and continues once you're connected.

| Environment variable | What it does |
|---|---|
| `THINQ_PORT` | The port. Default: a free one; 5180 with `pnpm dev` |
| `THINQ_KEY` | The key in the address, instead of a random one |
| `THINQ_NO_BROWSER=1` | Keeps the browser closed |

## The setup in the terminal

This connects a washer or dryer to your Wi-Fi, and the machine then finds LG Laundry by itself.
[Connect the machine to your Wi-Fi](../docs/by-hand.md#4-connect-the-machine-to-your-wi-fi) goes through it step by step. In short, run
this in the folder that contains `setup-tool`, while your computer is on your own network:

```bash
node setup-tool/src/setup.ts
```

You need it for a new machine, and [when something changes](../docs/maintenance.md#when-something-changes), such as your Wi-Fi. Leave a
machine that works alone, because the setup clears its registration (`setDeviceInit`) and it's offline until it has registered again.

### Options

| Option | What it does |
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

### What it sends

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
pnpm dev          # the setup app, with hot reload
pnpm typecheck
pnpm lint
pnpm test
```

`pnpm dev` shows a change to the page at once, and starts the server again after a change in `src/`.

You can try the page without a machine, a DNS server, or Home Assistant, because there are made-up ones. `PRETEND` picks what goes wrong;
the list is at the top of the file:

```bash
node src/web/dev.ts tests/pretend.ts
PRETEND=docker,port node src/web/dev.ts tests/pretend.ts
```

The made-up washer has a panel of its own, and its address is in the terminal. Turn the dial there to try the page with the codes.
`node tests/codes-page.ts` does that in Google Chrome, and checks what happens when someone types fast, presses a button twice, loads the
page again, or has no mouse. It takes about five minutes, so `pnpm test` leaves it out.

To test with real ones in Docker, `tests/end-to-end/web.py` builds a whole home (a DNS server, Home Assistant, and a proxy or a broker
if you want), goes through the setup, and ends with a simulated washer that reports to Home Assistant. The start of the file has
the choices.

After a change to the pages, `node dev/screenshots.mjs` in the folder above takes the pictures for the guides
again. The pictures of DNS servers, proxies, and Home Assistant come from `dev/screenshots-servers.mjs`.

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
| `src/web/codes.ts` | The page with a machine's codes: naming them, finding missing ones, and the file to share |
| `src/decode.ts` | The decoding tool for the terminal |
| `src/decoding/` | Its parts: the conversation (`guide.ts`), finding a value in the records (`find.ts`), making the file (`build.ts`), Home Assistant (`home.ts`), the known models (`models.ts`), what a machine reports right now (`live.ts`), and its codes with their names (`codes.ts`) |

Without an appliance, `node src/setup.ts --info-only` gives up after 10 seconds with
`no answer from 192.168.120.254:5500`: that is the expected result off the appliance's network.
