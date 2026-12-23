# lg-thinq-setup

Puts LG ThinQ2 appliances (washers, dryers) on your home Wi-Fi, where they enroll by themselves with Home Assistant's
`lg_laundry`. [Install the integration](../docs/install.md) first.

The folder also has the decoding tool, `src/decode.ts`, for models that the integration doesn't know:
[other-models.md](../docs/other-models.md).

It runs on a computer with Wi-Fi, because the computer has to join the appliance's own network for a minute. It needs
[Node.js](https://nodejs.org) 22.18 or later (or [Bun](https://bun.sh)) and nothing else: no packages to install. Two
appliances were set up with it, from a Mac with Bun. With Node.js it is tested against a simulated appliance, on a Mac and
on Linux. Windows is untested.

## When to run it

Only when an appliance has to be set up again:

- the home Wi-Fi's name or password changed,
- the appliance was reset or lost its Wi-Fi settings,
- your CA changed: every appliance holds the CA it got at setup,
- a new LG appliance, or one that used LG's cloud and the ThinQ app until now.

Don't run it against an appliance that already reports to Home Assistant: setup clears its registration
(`setDeviceInit`), and it is offline until it enrolls again.

## Setting an appliance up

Start on your home network, in a terminal in the folder that contains `setup-tool`
([install.md](../docs/install.md#3-check-it) shows how to get there):

```bash
node setup-tool/src/setup.ts
```

1. **It checks your network**, and stops with the reason if an appliance couldn't enroll.
2. **It asks for your Wi-Fi**: the name of the 2.4 GHz network the appliance should join, and the password, which isn't
   shown.
3. **Put the appliance in Wi-Fi setup mode** when it says so. Turn it on (not running a cycle), then press and hold the
   button with the Wi-Fi symbol for about 3 seconds, until the Wi-Fi icon on the display blinks. On these models it shares
   a button with another option; the small label under the button shows it (the owner's manual, "Smart functions", has the
   exact key). It stays in setup mode for a few minutes.
4. **Join its network from the computer**: `LGE_<model>_<xxxx>`, password the last four characters twice (`xxxxxxxx`).
   Ignore a warning that it has no internet. The tool notices by itself and does the rest.
5. **Go back to your home Wi-Fi.** On a Mac the tool does it, if the password is in the keychain.
6. **Add the lines it prints** to `configuration.yaml`, if the appliance is new.

| Flag | Does |
|---|---|
| `--check` | Only the network check |
| `--info-only` | Only reads the appliance (model, uuid, firmware, `isReg`) on its own network; changes nothing |
| `--skip-check` | Doesn't check first, for when the computer is already on the appliance's network |
| `--init` | Clears an earlier registration even if the appliance reports none (it is cleared anyway when `isReg=Y`) |
| `--no-rejoin` | Leaves the computer on the appliance's network at the end |
| `--security X` | `WPA2_PSK` (default), `WPA3_SAE`, `WPA_PSK` or `OPEN`. Only the default was tried |
| `--help` | Usage |

Environment instead of the prompts: `THINQ_WIFI_SSID`, `THINQ_WIFI_PASSWORD` (never type it on a
command line, which is kept in the history). Others, rarely needed: `THINQ_DEVICE_IP` (default `192.168.120.254`), `THINQ_WIFI_INTERFACE` (Mac; found by itself),
`THINQ_API_SERVER` and `THINQ_MQTT_SERVER` (see "What it sends").

## Check the result

1. **On the appliance:** within a minute or two its Wi-Fi icon stops blinking and stays lit. It has reached Home Assistant.
2. **A new appliance:** add the lines the tool printed to `configuration.yaml` and restart Home Assistant
   ([install.md](../docs/install.md#5-add-it-to-home-assistant)). Until then it has no entities.
3. **In Home Assistant,** Developer tools > States: `sensor.washer_status` or `sensor.dryer_status` reads `idle` or `off`
   within three minutes, and turning the appliance on or off changes it.

If the icon keeps blinking or the status stays `unknown`, Home Assistant's log (`lg_laundry`) shows whether the appliance asked `/route`, had its
certificate signed and registered over MQTT ([install.md](../docs/install.md), "Troubleshooting"). [protocol.md](../docs/developers/protocol.md),
"The order of requests", shows what comes when.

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

- The Wi-Fi password is read hidden from the terminal (or from `THINQ_WIFI_PASSWORD`), sent only inside `setApInfo`,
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
pnpm typecheck
pnpm lint
pnpm test
```

| File | Holds |
|---|---|
| `src/setup.ts` | The CLI: prompts and the setup sequence |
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

CI (`.github/workflows/ci.yml`) runs typecheck, lint and the tests with pnpm, then `--help` of both tools as a
smoke test.

Without an appliance, `node src/setup.ts --info-only` gives up after 10 seconds with
`no answer from 192.168.120.254:5500`: that is the expected result off the appliance's network.
