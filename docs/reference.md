# Options, entities, and states

This page lists everything you can set, and everything you can use in an automation or on a dashboard.

## Options

The [setup app](install.md) saves its settings in Home Assistant, so you don't need any of these. If you prefer
`configuration.yaml`, put them under `lg_laundry:` and restart. If a setting is in both places, the one in `configuration.yaml` is
used.

| Key | Meaning |
|---|---|
| `appliances` | `id` (the uuid), `name` (the start of the entity names: `Washer` gives `sensor.washer_status`), `type` (`washer` or `dryer`), optional `model` (shown on the device page) |
| `ca_dir` | Where the CA and certificates are. Default: `lg_laundry_ca` in the config folder |
| `https_port` | The port for `common.lgthinq.com`, default 443. The machines always use 443, so only change it if something passes that port on. `0` turns it off. With `mqtt_server`, it's off unless you set it |
| `mqtt_port` | The port for the appliances' MQTT connections, default 8886 |
| `mqtt_host` | The name the appliances connect to for MQTT, default `common.lgthinq.com`. Another name needs its own DNS record |
| `mqtt_server` | `ssl://<name>:<port>` of your own broker, instead of the built-in server ([server-setup.md](server-setup.md)). Not together with `mqtt_host` and `mqtt_port` |
| `live_activity` | Shows running cycles on iOS devices ([iphone.md](iphone.md)). Optional under it: `open`, the page a tap opens, such as `/lovelace/laundry` |
| `api_server` | Default `https://common.lgthinq.com`. The appliances ask that name whatever you set |

A machine remembers the MQTT server it was given during setup. If you change `mqtt_host`, `mqtt_port`, or `mqtt_server`, set up
each machine again.

## Entities

<img src="images/device.png" width="620" alt="The page of a washer in Home Assistant, with its sensors.">

Every machine has these:

| Entity | Shows |
|---|---|
| `sensor.<name>_status` | What it's doing, as one of the [states](#states) below |
| `sensor.<name>_time_remaining` | The minutes that are left |
| `sensor.<name>_cycle_time` | The length of the whole cycle in minutes |
| `sensor.<name>_progress` | How far along the cycle is, in percent |
| `sensor.<name>_finishes_at` | When the cycle will be done. After the cycle, it's the time it ended |
| `binary_sensor.<name>_running` | On from the start of a cycle until it's done, also while it's paused |

The other entities follow the display of your machine, so they differ from model to model. They appear once the machine has
connected.

| | Washer | Dryer |
|---|---|---|
| **Settings** | Course, Downloaded course, Temperature, Spin, Soil level, Extra Rinse, Rinses left, Delay Wash, Cycle energy, Washes since Tub Clean | Course, Downloaded course, Dry level, Temperature, Time Dry, More/Less Time |
| **On or off** | TurboWash, Steam, Pre-wash, Cold Wash, FreshCare, Rinse+Spin, Add Item, Signal, Remote Start, Child Lock, AI DD | Wrinkle Care, Damp Dry Signal, Energy Saver, Turbo Steam, Reduce Static, Signal, Child Lock |
| **Problems** | Error, with the code from the display in its attribute `error`, such as `OE` | Error, with the code in its attribute `error` |
| **Diagnostics** | | Drum turning, Drum light, AI |

European models have some others, such as Rinse and Drying. If your model isn't known yet, you only see the status and times, or
nothing, until there's a [file for it](other-models.md).

Sensors with a fixed list of values also have the original byte in their attribute `code`. If a machine sends a value that isn't on
the list, the sensor becomes `unknown` and the log has a warning.
[Please report those](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=problem.yml).

## States

| | States, in the order of a cycle |
|---|---|
| **Washer** | `off`, `idle`, `delayed`, `confirm_start`, `detecting`, `filling`, `detergent`, `pre_wash`, `washing`, `rinsing`, `rinse_hold`, `spinning`, `done`, `refreshing` |
| **Dryer** | `off`, `idle`, `delayed`, `drying`, `cooling`, `done`, `wrinkle_care` |
| **Both, at any time** | `paused`, `error`, `diagnosis` |
| **Washer, at any time** | `door_open_pause` |

An automation that runs when the washer is done starts like this:

```yaml
triggers:
  - trigger: state
    entity_id: sensor.washer_status
    to: done
```

[Lock Screen and notifications](iphone.md#get-a-notification-when-its-done) has a complete one.

## Actions

`lg_laundry.preview_live_activity` plays a sample cycle on one iOS device. It's available if you use `live_activity`. `device_id` is the
device, and `appliance` is `washer` or `dryer`.

There are no actions to start or stop a machine.
