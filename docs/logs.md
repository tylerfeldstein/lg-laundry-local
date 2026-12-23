# The log

LG Laundry, the setup, and the decoding tool all write the same kind of log. This page helps you read it, and tells you what you can
safely share.

## Get the log

- For LG Laundry, go to **Settings** > **Devices & services** > **LG Laundry**, open the three-dot menu, and select **Download
  diagnostics**. The file has the last 300 lines under `log`, and the messages and status of each machine.

  <img src="images/servers/diagnostics.webp" width="720" alt="The page of LG Laundry in Home Assistant. The three-dot menu of the hub is open and has the entry Download diagnostics.">

- For the setup app, open **Options** at the top of the page, and select **Copy the log**.
- The tools for the terminal save theirs in `setup-tool/captures/`, as `setup-<time>.log` and `decode-<time>.log`.

## Share it

You can paste these lines into an issue. They don't have the name or password of your Wi-Fi, access tokens, complete machine ids, or
the server names from your configuration. Only the last number of an IP address is kept.

If you copy lines from Home Assistant's own log, take only the ones with `lg_laundry`. Lines of other integrations may have private
things in them.

It helps a lot if you say what you expected and what happened instead.

## Read a line

Here's a line from Home Assistant's log:

```text
2026-12-23 15:30:06.662 INFO (MainThread) [custom_components.lg_laundry.hub] hub | dryer-41a7 | registered | The appliance registered | step=deploy model=UDV_TI4441_US type=202 firmware=2.10.121 modem=-
```

The part after the brackets has five fields:

| Field | In the example | Meaning |
|---|---|---|
| Part | `hub` | Which part of the program wrote it: `init`, `hub`, `https`, `mqtt`, `transport`, `tool`, or `live_activity`. The tools use `setup` and `decode`. |
| Machine | `dryer-41a7` | The type and the last four characters of the id, or `-` if it isn't about one machine. |
| Event | `registered` | A fixed word that you can search for. The table below lists them. |
| Description | `The appliance registered` | The same in a sentence. It may change between versions. |
| Details | `step=deploy ...` | More about it, as `name=value`. |

## Log more

Home Assistant's own log only keeps warnings and errors. To see everything, including each message of the machines, add this to
`configuration.yaml` and restart:

```yaml
logger:
  logs:
    custom_components.lg_laundry: debug
```

You'll find the lines in **Settings** > **System** > **Logs**, after you select **Show raw logs** in the menu. In Docker, you can also
use `docker logs`.

## Events

| Event | Level | Meaning |
|---|---|---|
| `setup_route`, `setup_ca`, `setup_certificate` | info | The steps of an appliance's setup, in this order |
| `setup_certificate_refused` | error | Its certificate request was faulty |
| `connected`, `disconnected` | info | Its connection to the built-in MQTT server |
| `registered` | info | It registered; `step` is `preDeploy` the first time and `deploy` once it is ready |
| `not_registered` | info | It didn't after reconnecting; it is tried again |
| `not_deployed` | warning | It registers but doesn't get to `deploy` |
| `state` | info | Its state changed |
| `off` | info | It answers nothing after registering, which means that it is off |
| `layout` | info | The model file it is read with |
| `new_appliance` | warning | It isn't added yet. You can do that in the **Machines** step of the setup app, or with the lines in Home Assistant's notifications |
| `wrong_type`, `not_laundry` | warning | It is another kind of appliance than configured, or neither a washer nor a dryer |
| `unknown_layout`, `unlisted_model` | warning | Its model has no file yet, see [Add your model](other-models.md) |
| `unknown_state`, `unknown_value` | warning | A code its model file doesn't list |
| `model_file` | info | The setup app or the decoding tool saved a model file |
| `model_file_removed` | info | The names that were given in the setup app were taken out again |
| `model_file_refused`, `model_file_unusable` | warning, error | A model file has a mistake; `reason` says which |
| `ca` | warning | Something about the CA to know; the text says what |
| `ca_unusable`, `https_port_taken`, `not_started` | error | The servers can't run; `reason` says why |
| `refused`, `closed`, `wrong_topic` | warning | Something connected or was sent that an appliance wouldn't |
| `reconnect_failed` | warning | Your own broker didn't take the message that makes an appliance reconnect |
| `push_failed` | warning | A change of the Live Activity on an iOS device wasn't taken; `reason` says why |
| `live_activity_off` | error | Live Activities don't work with this version of Home Assistant; `reason` says why |
| `failed` | error | A bug. Please report it, with the lines below it |
| `message`, `frame`, `not_json`, `not_sent`, `other_topic` | debug | Each message |

The tools write these events: `started`, `said`, `answer`, `check`, `sent`, `received`, `failed`, `appliance`, `result`.
