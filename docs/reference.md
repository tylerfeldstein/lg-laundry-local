# Options, entities and states

## Options

[The setup](install.md) sets what you need, and Home Assistant keeps it. `configuration.yaml` can do the same and more, under
`lg_laundry:`. It takes effect after a restart. If both have a setting or an appliance, `configuration.yaml` counts.

| Key | Meaning |
|---|---|
| `appliances` | `id` (the uuid), `name` (the start of the entity names: `Washer` gives `sensor.washer_status`), `type` (`washer` or `dryer`), optional `model` (shown on the device page) |
| `ca_dir` | Where the CA and certificates are. Default: `lg_laundry_ca` in the config folder |
| `https_port` | The port for `common.lgthinq.com`, default 443. The appliances always use 443, so change it only when something passes that port on; `0` turns it off. With `mqtt_server` it is off unless you set it |
| `mqtt_port` | The port for the appliances' MQTT connections, default 8886 |
| `mqtt_host` | The name the appliances connect to for MQTT, default `common.lgthinq.com`. Another name needs its own DNS record |
| `mqtt_server` | `ssl://<name>:<port>` of your own broker, instead of the built-in server ([server-setup.md](server-setup.md)). Not together with `mqtt_host` and `mqtt_port` |
| `live_activity` | Shows running cycles on iPhones ([iphone.md](iphone.md)). Optional under it: `open`, the page a tap opens, such as `/lovelace/laundry` |
| `api_server` | Default `https://common.lgthinq.com`. The appliances ask that name whatever you set |

An appliance keeps the MQTT server it was told at setup. After a change of `mqtt_host`, `mqtt_port` or `mqtt_server`,
set each one up again.

## Entities

<img src="images/device.png" width="620" alt="The page of a washer, with its sensors">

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
warning with the byte. Please report those.

Other models have the settings their status reports, so some of these are missing and others are there instead: Rinse and
Drying on European models, for example. The setting entities of an appliance appear once it has registered. A model that
isn't known has status and times, or nothing, until it gets a [model file](other-models.md).

## States

- **Washer:** `off`, `idle`, `delayed`, `detecting`, `filling`, `detergent`, `pre_wash`, `washing`, `rinsing`,
  `rinse_hold`, `spinning`, `paused`, `door_open_pause`, `done`, `refreshing`, `error`, `confirm_start`, `diagnosis`.
- **Dryer:** `off`, `idle`, `delayed`, `drying`, `paused`, `cooling`, `done`, `wrinkle_care`, `error`, `diagnosis`.

`running` is on from `detecting`/`drying` until `done`, through a pause.

## Actions

`lg_laundry.preview_live_activity` plays a cycle on one iPhone; it is there when `live_activity:` is on. `device_id` is the
phone, `appliance` is `washer` (default) or `dryer`.

Nothing else: you can't start or stop a machine from Home Assistant.
