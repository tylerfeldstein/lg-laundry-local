# Install and set up

The integration does everything LG's cloud does for these appliances: it answers their setup requests over HTTPS, makes
the certificates they need, and takes their MQTT connections. You add one DNS record, then put each appliance on your
Wi-Fi with the setup tool.

You need:

- Home Assistant 2026.7 or later;
- a DNS server for your network where you can add a record: your router, Pi-hole or AdGuard Home;
- port 443 free on the machine that runs Home Assistant. If it isn't, see
  [server-setup.md](server-setup.md#port-443-is-taken);
- a computer with Wi-Fi and [Node.js](https://nodejs.org) 22.18 or later, for a few minutes per appliance.

To use your own Mosquitto and reverse proxy instead of the built-in server, see [server-setup.md](server-setup.md).

## 1. Install the integration

**HACS:** HACS > menu > Custom repositories > add this repository's URL as an *Integration* > install **LG Laundry
(local)**.

**By hand:** copy `custom_components/lg_laundry/` into your Home Assistant `config/custom_components/`.

Add this line to `configuration.yaml` and restart Home Assistant:

```yaml
lg_laundry:
```

At its first start it makes a private CA and a server certificate in `/config/lg_laundry_ca/`, and logs that it did.
**Keep that folder.** Every appliance remembers the CA it was set up with, so if the folder is lost, each one has to be
set up again. `tls.key` in it is a private key: leave the folder out of anything you share.

**Home Assistant in Docker** without host networking also needs its ports published: `443:443` and `8886:8886`.
Home Assistant OS needs nothing.

## 2. DNS

Add one record to your DNS server:

| Name | Address |
|---|---|
| `common.lgthinq.com` | the machine that runs Home Assistant |

Give it a TTL above 0, such as 300. Some LG modules ignore an answer with a TTL of 0, which is what dnsmasq (used in many
routers) gives for local records unless you set `local-ttl=300`.

This is LG's real server name. With this record, every device in the house that asks for it gets Home Assistant instead:
other LG appliances, and the ThinQ app while your phone is on the home Wi-Fi. To keep those on LG's cloud, use your DNS
server's per-client rules (AdGuard Home and Pi-hole have them) to give this answer only to the washer and dryer.

## 3. Check it

On a computer on your home network, get this repository and run the setup tool's check:

```bash
node setup-tool/src/setup.ts --check
```

It does what an appliance will do: looks the name up, fetches the CA, verifies the certificates and connects to MQTT. It
says what is wrong and how to fix it. Don't go on until every line says `ok`.

## 4. Put each appliance on your Wi-Fi

```bash
node setup-tool/src/setup.ts
```

It asks for your Wi-Fi, tells you when to join the appliance's own network, and does the rest. The tool's
[README](../setup-tool/README.md) shows how to put the appliance in setup mode.

**After this the LG ThinQ app no longer works with the appliance.** To go back, remove the DNS record, reset the
appliance's Wi-Fi and add it in the app again.

## 5. Add it to Home Assistant

The tool prints the lines to add. If you missed them, they are also in Home Assistant's log, where a new appliance
announces itself. Restart Home Assistant afterwards:

```yaml
lg_laundry:
  appliances:
    - id: 01234567-89ab-cdef-0123-456789abcdef
      name: Washer
      type: washer
    - id: fedcba98-7654-3210-fedc-ba9876543210
      name: Dryer
      type: dryer
```

Each appliance becomes a device. Within a minute, `sensor.washer_status` (or `sensor.dryer_status`) reads `off` or
`idle`, and it changes when you turn the machine on.

## All options

| Key | Meaning |
|---|---|
| `appliances` | `id` (the uuid), `name` (the start of the entity names: `Washer` gives `sensor.washer_status`), `type` (`washer` or `dryer`), optional `model` (shown on the device page) |
| `ca_dir` | Where the CA and certificates are. Default: `lg_laundry_ca` in the config folder |
| `https_port` | The port for `common.lgthinq.com`, default 443. The appliances always use 443, so change it only when something passes that port on; `0` turns it off |
| `mqtt_port` | The port for the appliances' MQTT connections, default 8886 |
| `mqtt_host` | The name the appliances connect to for MQTT, default `common.lgthinq.com`. Another name needs its own DNS record |
| `mqtt_server` | `ssl://<name>:<port>` of your own broker, instead of the built-in server ([server-setup.md](server-setup.md)). Not together with the three above |
| `api_server` | Default `https://common.lgthinq.com`. The appliances ask that name whatever you set |

An appliance keeps the MQTT server it was told at setup. After a change of `mqtt_host`, `mqtt_port` or `mqtt_server`,
set each one up again.

## Entities

Every appliance has these:
- `status` (enum)
- `time_remaining`
- `cycle_time`
- `progress` (%)
- `finishes_at` (timestamp; once a cycle ends it keeps when it actually ended)
- `running` (binary)

**Washer** settings, as the panel shows them:
- Course and Downloaded course
- Temperature and Spin
- Soil level
- Extra rinse and Rinses left
- Delay Wash
- Cycle energy (Wh)
- Washes since Tub Clean

**Washer** options (binary sensors):
- TurboWash, Steam, Pre-wash, Cold Wash
- FreshCare, Rinse+Spin
- Signal, Remote Start, Child lock, Add Item
- AI DD
- Error (attribute `error` is the code the display shows, e.g. `OE`)

**Dryer** settings:
- Course and Downloaded course
- Dry level
- Temperature
- Time Dry
- More/Less Time

**Dryer** options (binary sensors):
- Wrinkle Care, Damp Dry Signal
- Energy Saver, Turbo Steam, Reduce Static
- Signal, Child Lock
- Error
- Drum turning, Drum light and AI, as diagnostics

The enum sensors keep the raw byte in their `code` attribute. A code not seen yet makes the sensor `unknown` and logs a
warning with the byte. Please report those (see [protocol notes](developers/protocol.md), "Mapping a new model or code").

24-inch dryers (the `RC90...` models) have status, times and progress only; their settings stay unknown.

States:
- **Washer:** `off`, `idle`, `delayed`, `detecting`, `filling`, `detergent`, `pre_wash`, `washing`, `rinsing`,
  `rinse_hold`, `spinning`, `paused`, `door_open_pause`, `done`, `refreshing`, `error`, `confirm_start`, `diagnosis`.
- **Dryer:** `off`, `idle`, `delayed`, `drying`, `paused`, `cooling`, `done`, `wrinkle_care`, `error`, `diagnosis`.

`running` is on from `detecting`/`drying` until `done`, through a pause.

Monitoring only: you can't start or stop a machine from Home Assistant.

## The card and notifications

See [card.md](card.md).

## Troubleshooting

Run the check from step 3 first. It finds most problems. Then turn on debug logging:

```yaml
logger:
  logs:
    custom_components.lg_laundry: debug
```

A setup that works logs, within a minute: `asked for its servers`, `asked for the list of CAs`, `asked for the CA`,
`connected from`, `registered`.

| Symptom | Look at |
|---|---|
| The appliance never asks for its servers | The Wi-Fi password, and that the network is 2.4 GHz. Then DNS: does the appliance use the DNS server that has the record, and is the TTL above 0? On a separate IoT network, it needs to reach ports 443 and 8886 (or your own) on Home Assistant |
| Asks for the CA over and over, and never connects | It doesn't accept the CA or the certificate. If you use your own proxy, does it serve `server.crt` from `ca_dir`? If you made the CA yourself, see [server-setup.md](server-setup.md#if-you-made-your-ca-before-2026-12-23) |
| Asked for its servers, but never connects to MQTT | The MQTT port, from the appliance's network. If the setup tool said that the appliance keeps its earlier registration, delete it in the LG ThinQ app and set it up again |
| `doesn't finish its registration` | The module wants something this version doesn't know. Open an issue |
| `sends its status in a layout this version can't read` | Your model needs its own decoder. Open an issue with the diagnostics file (Settings > Devices & services > LG Laundry > Download diagnostics); it holds the frames, and no uuid, name or address |
| A sensor is `unknown` with a warning about a code | A setting or state that isn't mapped yet; see [protocol notes](developers/protocol.md#mapping-a-new-model-or-code) |
| `Can't open port` | Something else uses the port. For 443, see [server-setup.md](server-setup.md#port-443-is-taken); for MQTT, set `mqtt_port` |
| `The CA in ... Using a corrected copy` | Nothing to do: a CA made with this guide's old command had a fault, and what the appliances get is now right. Set up again only an appliance that never finished |
