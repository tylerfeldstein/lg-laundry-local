# The log

Every part of the integration and of the setup and decoding tools writes the same kind of line:

```
<time> <level> <part> | <appliance> | <event> | <what happened> | <name>=<value> ...
```

For example, in Home Assistant's log:

```
2026-12-23 15:30:06.662 INFO (MainThread) [custom_components.lg_laundry.hub] hub | dryer-41a7 | registered | The appliance registered | step=deploy model=UDV_TI4441_US type=202 firmware=2.10.121 modem=-
```

| Field | Is |
|---|---|
| part | `init`, `hub`, `https`, `mqtt`, `transport`, `tool`, `live_activity`; `setup` or `decode` in the tools' own logs |
| appliance | `washer` or `dryer` and the last four characters of its id, or `-` |
| event | A fixed word, below |
| what happened | A sentence for people. It may change between versions; the event doesn't |
| details | `name=value`, or `-` |

## Posting it

You can paste these lines in an issue. They don't have your Wi-Fi's name or password, access
tokens, full appliance ids, or the server names from your configuration. Of an address only the last number is left.
Lines of other integrations in Home Assistant's log may well have such things, so take only those with `lg_laundry`.

The easiest way is Settings > Devices & services > LG Laundry > **Download diagnostics**. The file has the last 300 lines
under `log`, together with the messages and the status of each appliance, with the same things left out.

The setup has **Copy the log** at the top of its page. In the terminal, the tools write theirs in `setup-tool/captures/`,
`setup-<time>.log` and `decode-<time>.log`.

Say what you expected and what happened, and add the file. This page and [troubleshooting.md](troubleshooting.md) help to
read the lines.

## Logging more

Home Assistant's own log has only warnings and errors by default. For everything, add this to `configuration.yaml` and
restart:

```yaml
logger:
  logs:
    custom_components.lg_laundry: debug
```

The lines are in Settings > System > Logs > menu > *Show raw logs*, or `docker logs`. With `debug` every message of the
appliances is there, and in the diagnostics file too.

## Events

| Event | Level | Means |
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
| `new_appliance` | warning | It isn't added yet: the setup's step *Machines* does that. The lines for `configuration.yaml` are in the notifications |
| `wrong_type`, `not_laundry` | warning | It is another kind of appliance than configured, or neither a washer nor a dryer |
| `unknown_layout`, `unlisted_model` | warning | Its model has no file: [other-models.md](other-models.md) |
| `unknown_state`, `unknown_value` | warning | A code its model file doesn't list |
| `model_file` | info | The decoding tool saved a model file |
| `model_file_refused`, `model_file_unusable` | warning, error | A model file has a mistake; `reason` says which |
| `ca` | warning | Something about the CA to know; the text says what |
| `ca_unusable`, `https_port_taken`, `not_started` | error | The servers can't run; `reason` says why |
| `refused`, `closed`, `wrong_topic` | warning | Something connected or was sent that an appliance wouldn't |
| `reconnect_failed` | warning | Your own broker didn't take the message that makes an appliance reconnect |
| `push_failed` | warning | A change of the iPhone's Live Activity wasn't taken; `reason` says why |
| `live_activity_off` | error | Live Activities don't work with this version of Home Assistant; `reason` says why |
| `failed` | error | A bug. Please report it, with the lines below it |
| `message`, `frame`, `not_json`, `not_sent`, `other_topic` | debug | Each message |

In the tools' logs: `started`, `said`, `answer`, `check`, `sent`, `received`, `failed`, `appliance`, `result`.
