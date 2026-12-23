# lg-thinq-setup

The Wi-Fi setup tool for LG ThinQ2 appliances (tested on an LG WM8900HBA washer and a UDV_TI4441_US dryer). It
joins the appliance's own setup network, tells it your home Wi-Fi, and lets it go. The appliance then enrolls by
itself with your local stand-in for LG's cloud: Home Assistant's `lg_laundry`, reached as `https://common.lgthinq.com`
through your reverse proxy, and your Mosquitto broker. Do the [server setup](../docs/server-setup.md) and
[install](../docs/install.md) steps 1-2 first.

It's a CLI for a Mac, run by hand, because the computer has to be on the appliance's own Wi-Fi. TypeScript, run with
Bun; packages with pnpm.

## When to run it

Only when an appliance has to be set up again:

- the home Wi-Fi's name or password changed,
- the appliance was reset or lost its Wi-Fi settings,
- your CA changed: every appliance holds the CA it got at setup,
- a new LG appliance, or one that used LG's cloud and the ThinQ app until now.

Don't run it against an appliance that already reports to Home Assistant: setup clears its registration
(`setDeviceInit`), and it is offline until it enrolls again.

## Setting an appliance up

You need a Mac with Wi-Fi, [Bun](https://bun.sh), pnpm, and Homebrew's `openssl@3` (optional: only for the
`encrypt_val` self-check). The home Wi-Fi's password must be in the Mac's keychain if you want the tool to switch back
to it at the end.

```bash
cd setup-tool
pnpm install
```

1. **Put the appliance in Wi-Fi setup mode.** Turn it on (the washer or dryer must be idle, not running a cycle),
   then press and hold the button marked with the Wi-Fi symbol for about 3 seconds, until the Wi-Fi icon on the
   display blinks. On these models the Wi-Fi symbol shares a button with another option; the small label under the
   button shows it (the owner's manual, "Smart functions", has the exact key if in doubt). The appliance now broadcasts
   its own network `LGE_<model>_<xxxx>`; its password is the last four characters twice (`xxxxxxxx`). It stays in
   setup mode for a few minutes.
2. **Join that network from the Mac** (Wi-Fi menu). The Mac gets an address in `192.168.120.0/24`; the appliance is
   `192.168.120.254`.
3. **Run the tool:**

   ```bash
   bun run setup
   ```

   It asks for the home Wi-Fi name (the 2.4 GHz network the appliance should join) and password; the password is not
   shown while you type. It then reads the appliance (model, uuid), clears an earlier registration if there is one,
   sends the Wi-Fi settings and releases the appliance, and switches the Mac back to the home Wi-Fi.
4. **Wait a minute.** The appliance joins the home Wi-Fi, asks `common.lgthinq.com/route`, downloads the CA, has its
   client certificate signed and connects to Mosquitto. Its Wi-Fi icon stops blinking and stays lit.

Flags:

| Flag | Does |
|---|---|
| `--info-only` | Only reads `getDeviceInfo` (model, uuid, firmware, `isReg`); changes nothing and needs no Wi-Fi details |
| `--init` | Sends `setDeviceInit` even if the appliance reports no earlier registration (it is sent anyway when `isReg=Y`) |
| `--no-rejoin` | Leaves the Mac on the appliance's network at the end |
| `--help` | Usage |

Environment instead of the prompts: `THINQ_WIFI_SSID`, `THINQ_WIFI_PASSWORD` (put it in with `read -rs`, never on a
command line). Others, rarely needed: `THINQ_DEVICE_IP` (default `192.168.120.254`), `THINQ_WIFI_INTERFACE` (`en0`),
`THINQ_API_SERVER` and `THINQ_MQTT_SERVER` (see "What it sends").

## Check the result

In Home Assistant, **Developer tools > States**:

- washer: `sensor.washer_status`, dryer: `sensor.dryer_status`. Within a minute of setup it reads `idle` or `off`
  instead of unavailable/unknown, and turning the appliance on or off changes it.
- A new appliance shows up only after its uuid (printed by the tool as `Appliance: ... uuid=...`) is added under
  `lg_laundry:` `appliances:` in `configuration.yaml`, with its type (`washer` or `dryer`) ([install.md](../docs/install.md), step 4).

If it stays unavailable, Home Assistant's log (`lg_laundry`) shows whether the appliance asked `/route`, had its
certificate signed and registered over MQTT ([install.md](../docs/install.md), "Troubleshooting"). [protocol.md](../docs/protocol.md),
"Setup and connection", explains the one reconnect the component forces.

## What it sends

All on the appliance's SoftAP, as JSON objects over TLS 1.2 to `192.168.120.254:5500` (legacy ECDHE-RSA suites;
the appliance's certificate is self-signed and not checked):

| Request | Data |
|---|---|
| `getDeviceInfo` | `publicKey` (the setup key, below), `apiServer: https://common.lgthinq.com`, `mqttServer` (`THINQ_MQTT_SERVER`, default `ssl://lg-mqtt.home.arpa:8883`). The firmware ignores both servers and always asks `common.lgthinq.com/route`, so a different name here does no harm: only `mqtt_server` in `lg_laundry` counts |
| `setDeviceInit` | Only when `isReg=Y` or with `--init`: drops a stored key, certificate and registration |
| `setCertInfo` | A random one-time `otp`, service code `SVC202`, phase `OP` |
| `setApInfo` | SSID and password, base64, WPA2-PSK/AES. Never printed |
| `releaseDev` | The appliance leaves setup mode |

The **setup key** is an RSA-2048 pair the tool makes on its first run in `pki/`. The module answers `getDeviceInfo`
with `encrypt_val`, encrypted to that key, and the tool decrypts it as a self-check (`encrypt_val decrypts with our
key`). Nothing else uses it: the CA and client certificates come from `lg_laundry`. A lost key is simply made again.

## Secrets and local files

- The Wi-Fi password is read hidden from the terminal (or from `THINQ_WIFI_PASSWORD`), sent only inside `setApInfo`,
  never printed, never written to disk. As a second guard every printed line passes a filter that replaces the
  password and its base64 form with `***`.
- `captures/` (gitignored): a transcript of each run, `setup-<time>.log`, and the appliance's `getDeviceInfo` answer,
  `setup-<uuid>.json`.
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
| `src/setup.ts` | The CLI: prompts, the setup sequence, rejoining the home Wi-Fi |
| `src/session.ts` | TLS connection to the appliance and the JSON request/response session |
| `src/args.ts` | Flags and usage |
| `src/config.ts` | Defaults and env overrides, the TLS profile, the OpenSSL path |
| `src/pki.ts` | The setup key pair and the `encrypt_val` check |
| `src/transcript.ts` | The transcript file and the password filter |

CI (`.github/workflows/ci.yml`) runs typecheck, lint and the tests with pnpm, then `node src/setup.ts --help` as a
smoke test.

Without an appliance, `bun run setup --info-only` gives up after 10 seconds with
`no answer from 192.168.120.254:5500`: that is the expected result off the appliance's network.
