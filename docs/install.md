# Install and set up

Before you start, do the [server setup](server-setup.md): your CA, the DNS records, the reverse proxy and Mosquitto's
TLS listener.

## 1. Install the integration

**HACS:** HACS → ⋮ → Custom repositories → add this repository's URL as an *Integration* → install **LG Laundry
(local)** → restart Home Assistant.

**By hand:** copy `custom_components/lg_laundry/` into your Home Assistant `config/custom_components/`, then
restart.

The MQTT integration has to be set up first. `lg_laundry` uses its connection.

## 2. Configure it

You can't set `lg_laundry` up in the UI. Add it to `configuration.yaml`; it is imported into the integration's one
config entry each time Home Assistant starts. Start with no appliances, because you get each one's uuid in step 3:

```yaml
lg_laundry:
  api_server: https://common.lgthinq.com
  mqtt_server: ssl://lg-mqtt.home.arpa:8883   # ssl://<MQTT_NAME>:8883 from the server setup
  ca_dir: /config/lg_laundry_ca                # holds tls.crt and tls.key, your CA
  appliances: []
```

| Key | Meaning |
|---|---|
| `api_server` | Always `https://common.lgthinq.com`. The appliances ask that name whatever you set; `lg_laundry` answers only requests for this host. |
| `mqtt_server` | What `/route` tells the appliances to connect to: `ssl://<name>:<port>`. |
| `ca_dir` | The folder with your CA's `tls.crt` and `tls.key`. If they can't be read, the log says so and appliance setup won't work; appliances already set up keep reporting. |
| `appliances` | `id` (the uuid), `name` (the entity prefix, e.g. `Washer` gives `sensor.washer_status`), `type` (`washer` or `dryer`), optional `model`. |

Restart Home Assistant, then check the proxy ([server-setup.md](server-setup.md), step 5): `/route` should now
answer.

## 3. Put each appliance on your Wi-Fi

This uses the setup tool in [`setup-tool/`](../setup-tool/), which runs on a Mac. It joins the appliance's own setup
network, tells it your Wi-Fi, and prints its uuid. It doesn't touch LG's cloud. Its
[README](../setup-tool/README.md) has the steps.

**After this the LG ThinQ app no longer works with the appliance.** To go back, reset the appliance's Wi-Fi and add it
in the ThinQ app again (and remove the DNS record for `common.lgthinq.com`).

Within a minute of setup, the appliance asks `/route`, downloads your CA, has its certificate signed and connects to
Mosquitto. Its Wi-Fi icon stops blinking.

## 4. Add it to Home Assistant

Add the uuid the tool printed (`Appliance: … uuid=…`) under `appliances:`, then restart:

```yaml
  appliances:
    - id: 01234567-89ab-cdef-0123-456789abcdef
      name: Washer
      type: washer
      model: WM8900HBA
    - id: fedcba98-7654-3210-fedc-ba9876543210
      name: Dryer
      type: dryer
```

Each appliance becomes a device. Within a minute, `sensor.washer_status` (or `sensor.dryer_status`) reads `off` or
`idle`, and it changes when you turn the machine on. The washer reports only when something changes. The dryer
reports only when asked, so `lg_laundry` asks it every 30 seconds.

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
warning with the byte. Please report those (see [protocol.md](protocol.md), "Mapping a new model or code").

States:
- **Washer:** `off`, `idle`, `delayed`, `detecting`, `filling`, `detergent`, `pre_wash`, `washing`, `rinsing`,
  `rinse_hold`, `spinning`, `paused`, `door_open_pause`, `done`, `refreshing`, `error`, `confirm_start`, `diagnosis`.
- **Dryer:** `off`, `idle`, `drying`, `paused`, `cooling`, `done`, `wrinkle_care`, `error`, `diagnosis`.

`running` is on from `detecting`/`drying` until `done`, through a pause.

Monitoring only: you can't start or stop a machine from Home Assistant.

## The card and notifications

See [card.md](card.md).

## Troubleshooting

Turn on debug logging:

```yaml
logger:
  logs:
    custom_components.lg_laundry: debug
```

| Symptom | Look at |
|---|---|
| No `Setup: … asked for its servers` in the log after Wi-Fi setup | DNS for `common.lgthinq.com` and the proxy: the `curl` check in [server-setup.md](server-setup.md) step 5. A 404 means the Host header didn't reach Home Assistant as `common.lgthinq.com`; a 400 is usually `X-Forwarded-For`. |
| `your CA (tls.crt) …` as an error at start | Your CA can't work for the reason given. Usually it was made with OpenSSL 1.1.1 and this guide's old command: see [server-setup.md](server-setup.md), "If you made your CA before 2026-12-23". |
| Never asks `/route`, though DNS is right | The TTL of the DNS answers: it must be above 0 ([server-setup.md](server-setup.md), step 4). |
| Downloads `common-server` over and over, and never `aws-iot` | The appliance doesn't accept your CA, or the proxy's certificate doesn't verify against it. Run the two checks in [server-setup.md](server-setup.md): the count in step 1 and `openssl verify` in step 2. Failed TLS connections aren't in nginx's access log. [protocol.md](protocol.md), "The order of requests", shows what should come next. |
| Asked for its servers, but never connects to MQTT | `MQTT_NAME` in DNS, Mosquitto's 8883 listener and its certificate (`openssl s_client` check), and whether the CA is the one the appliance downloaded |
| Connects but no status | Mosquitto's ACL: the `pattern` lines, and the Home Assistant user's `$aws/rules/#` read. The appliance only reports after it registers, so `lg_laundry` makes it reconnect at every start. |
| `LG ThinQ CA not readable` | `ca_dir`, and the file names `tls.crt` / `tls.key` |
| A sensor is `unknown` with a warning about a code | A setting or state not mapped yet; see [protocol.md](protocol.md) |
