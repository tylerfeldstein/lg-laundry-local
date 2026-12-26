# The log

LG Laundry, the setup, and the decoding tool all write the same kind of log. This page helps you read it, and tells you what you can
safely share.

## Get the log

- For LG Laundry, go to **Settings** > **Devices & services** > **LG Laundry**, open the three-dot menu, and select **Download
  diagnostics**. The file has the last 1,000 lines under `log`, also from before a restart of Home Assistant. It also has the
  messages and status of each machine.

  <img src="images/servers/diagnostics.webp" width="720" alt="The page of LG Laundry in Home Assistant. The three-dot menu of the hub is open and has the entry Download diagnostics.">

- For the setup app, select **Copy the log**. You'll find it under **Options** at the top of the page, and in the message when
  something goes wrong. While you're signed in, you also get the lines of LG Laundry in Home Assistant, so one copy is enough. When
  the log is too long for an issue on GitHub, the oldest lines are left out.
- The setup app also shows its lines in the terminal where you started it. The complete log of each run is saved in
  `setup-tool/captures/`, as `setup-<time>.log`, or `decode-<time>.log` for the decoding tool.

## Share it

You can paste these lines into an issue. They don't have the name or password of your Wi-Fi, access tokens, complete machine ids, or
the names of your own servers. Only the last number of an IP address is kept.

The terminal of the setup app has the same lines, so you can copy them from there too. The setup and the decoding tool *for the
terminal* are different: they show you addresses and complete ids on the screen, because you may need them. Share their log file
instead.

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

## Find out what went wrong

Start at the end, and look for `ERROR` and `WARNING`. Then go up from there to the last `started` line, which says what was being
done. This is a setup where the machine never arrived:

```text
2026-12-23T22:08:02.101Z INFO setup | - | started | Setting the machine up | job=machine
2026-12-23T22:08:31.550Z INFO setup | washer-cdef | stage | The setup of the machine goes on | stage=left
2026-12-23T22:12:36.020Z ERROR setup | washer-cdef | failed | Setting the machine up: The appliance hasn’t reached Home Assistant. | job=machine seconds=273.9 stage=arriving why=not-arrived
```

The setup itself went well (`stage=left`), so the next place to look is what LG Laundry wrote at the same time.
[The machine never connects](troubleshooting.md#the-machine-never-connects) lists what a machine does there, one step after the other, and what it
means when it stops.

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
| `running` | info | LG Laundry started, and with which servers and ports |
| `tls_failed` | warning | A secure connection failed; `reason` says why. The same reason is written once in ten minutes, and `more` counts the others |
| `other_request` | info | A machine asked for an address that isn't answered. A model that isn't supported yet may do this |
| `connected`, `disconnected` | info | Its connection to the built-in MQTT server; `reason` says why it ended |
| `no_login` | info | Something connected to the MQTT server, but left without saying which machine it is |
| `added`, `changed`, `removed`, `settings`, `lock_screen`, `sample` | info | What was changed in the setup app |
| `registered` | info | It registered; `step` is `preDeploy` the first time and `deploy` once it is ready |
| `not_registered` | info | It didn't after reconnecting; it is tried again |
| `not_deployed` | warning | It registers but doesn't get to `deploy` |
| `state` | info | Its state changed |
| `off` | info | It answers nothing after registering, which means that it is off |
| `layout` | info | The model file it is read with, once a status was read with it |
| `new_appliance` | warning | It isn't added yet. You can do that in the **Machines** step of the setup app, or with the lines in Home Assistant's notifications |
| `wrong_type`, `not_laundry` | warning | It is another kind of appliance than configured, or neither a washer nor a dryer |
| `unknown_layout`, `unlisted_model` | warning | Its model has no file yet, see [Add your model](other-models.md) |
| `no_status` | warning | The machine sends messages, but none of them is known to be its status. It may only be off. `likely` is how the message starts that looks most like a status, `length` how long it is, and `forms` how many kinds of messages there were |
| `model_file_unfit` | warning | There is a model file for its model, but for a status of another length, so it isn't used. `file_size` is what the file says, and `size` what the machine sends |
| `model_file_skipped` | warning | You have a model file for this machine's model, but it has a mistake or no longer goes with this version of LG Laundry. The machine is read with the integration's own file, or like a similar model. `reason` says what is wrong, and `like` what it's read with |
| `model_file_partly` | warning | Something in your model file can't be used and was left out. The rest of the file is used |
| `unknown_state`, `unknown_value` | warning | A code its model file doesn't list |
| `model_file` | info | The setup app or the decoding tool saved a model file |
| `model_file_kept` | info | It took the place of a file that couldn't be used, which is kept next to it under the name in `file` |
| `model_file_removed` | info | The names that were given in the setup app were taken out again |
| `model_file_refused`, `model_file_unusable` | warning, error | A model file has a mistake; `reason` says which |
| `ca` | warning | Something about the CA to know; the text says what |
| `ca_unusable`, `https_port_taken`, `not_started` | error | The servers can't run; `reason` says why |
| `refused`, `closed`, `wrong_topic` | warning | Something connected or was sent that an appliance wouldn't |
| `reconnect_failed` | warning | Your own broker didn't take the message that makes an appliance reconnect |
| `push_failed` | warning | A change couldn't be sent to a phone; `reason` says why |
| `live_activity_off` | error | Running cycles on phones don't work with this version of Home Assistant; `reason` says why |
| `failed` | error | A bug. Please report it, with the lines below it |
| `message`, `frame`, `not_json`, `not_sent`, `other_topic` | debug | Each message |

The setup app writes these:

| Event | Level | Meaning |
|---|---|---|
| `running` | info | It started: its version, the system, and Node.js |
| `started`, `done`, `cancelled`, `failed` | info, error | A step, how it ended, and how many seconds it took. `why` is a fixed word for the reason; `at` is there when it's a bug |
| `refused` | warning | Something that was entered can't be right |
| `signed_in`, `home` | info, warning | Home Assistant: its version, whether LG Laundry runs, and whether it answers |
| `home_assistant` | info, warning | What Home Assistant answered to a change, and to a question if it failed |
| `homes`, `dns_servers`, `networks`, `record` | info | What it found, and the DNS record you need |
| `check` | info, warning | One of the checks of your connection or your network |
| `machine_input`, `sent`, `received`, `stage` | info | Setting a machine up, with each message |
| `arrived`, `machine`, `machine_gone` | info | A machine in Home Assistant, each time something about it changes |
| `said` | info, warning | Anything else |
| `page_error` | error | A bug in the page. Please report it |

The tools for the terminal write `started`, `said`, `answer`, `check`, `sent`, `received`, `failed`, `appliance`, and `result`.
