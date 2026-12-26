# ThinQ2 protocol notes

What these appliances' Wi-Fi modules do, and how `lg_laundry` decodes them. This was found on two machines:

| | Washer | Dryer |
|---|---|---|
| Model | LG WM8900HBA | LG dryer, ThinQ model `UDV_TI4441_US` |
| ThinQ model / type | `FATIU21019`, deviceType `201` | `UDV_TI4441_US`, deviceType `202` |
| Wi-Fi module | Beken BK7234, modem `clip_bkn_v1.9.238`, setup protocol 4.9 | Beken BK7234, modem `clip_bkn_v1.9.226`, setup protocol 4.9 |

Many offsets and code tables match LG models that [anszom/rethink](https://github.com/anszom/rethink) decodes; the
matches are credited inline below. Other LG models may lay their records out differently; see "Mapping a new model or
code".

## Setup and connection

- **Wi-Fi setup** happens over the appliance's own access point. [Its name and password](../troubleshooting.md#the-networks-of-lgs-machines)
  depend on the appliance: `LGE_<model>_<xxxx>` has the last four characters twice, and `LG_Smart_Dryer2_open` none. The setup endpoint is `192.168.120.254:5500`, sending JSON over TLS 1.2 with legacy
  ECDHE-RSA suites and a self-signed certificate. The setup tool's README lists the requests.
- **The servers sent at setup (`apiServer` / `mqttServer` in `getDeviceInfo`) are ignored.** After joining Wi-Fi the
  module always asks `https://common.lgthinq.com/route` (headers `x-service-code: SVC202`, `x-country-code`). It then
  uses the `apiServer` and `mqttServer` that `/route` returns.
- It fetches the CAs to trust from `/route/certificate`: first the list of names (`common-server`, `aws-iot`), then one
  by `?name=`. `common-server` is for the API server and `aws-iot` for the MQTT server. It doesn't fetch both at once;
  see "The order of requests" below.
- It posts a certificate request to `/device/<uuid>/certificate`, as JSON `{"otp", "csr"}`, and stores the signed
  certificate. The client certificate's subject is `*.clip.com, O=LGE, C=KR`. The dryer here skipped this step and kept
  a certificate from LG, so the broker can't rely on client certificates.
- **MQTT 3.1 (`MQIsdp`) over TLS, with the 36-character uuid as the client id.** Brokers that enforce 3.1's 23-character
  limit reject it. Payloads are JSON C strings: strip the trailing NUL before parsing.
- **Registration:** the appliance publishes `preDeploy` (first time) or `deploy` (every reconnect), and waits for
  `completeProvisioning` on `lime/devices/<uuid>`. After a *first* registration it stays connected but silent, with its
  Wi-Fi light blinking, until it registers again as `deploy`. LG's cloud asks for that with `newProvisioning`, about 4 s
  after the appliance acknowledged; some modules never finish without it
  ([rethink #317](https://github.com/anszom/rethink/issues/317)). The two machines here also do it when they reconnect.
  So `lg_laundry` sends `newProvisioning`, and ends the connection if no `deploy` follows within 10 s, up to 5 times.
- An appliance that isn't configured yet gets the same answers, so its light stops blinking; its status is ignored.
- **With your own broker,** `lg_laundry` ends a connection by connecting once with the appliance's client id. It does
  this for every appliance at each start, because a registration that arrived while Home Assistant was down got no answer,
  and again (up to 5 times, 2 minutes apart) for one that doesn't register.
- A WM8900HBA that is off sends only short `20 0A 00 18` reports, not its status record, so one that sends no record
  within a minute of registering is reported `off`. Other washers are asked for their status instead.
- After `deploy` the washer asks for the time (`req_timesync`) every 10 s until answered. `lg_laundry` answers with
  UTC, as LG's cloud does.

### The order of requests

As logged on 2026-12-02, each step within about a second of the one before:

| | Washer | Dryer |
|---|---|---|
| 1 | `GET /route` | `GET /route` |
| 2 | `GET /route/certificate` | connects to MQTT, no registration |
| 3 | `GET /route/certificate?name=common-server` | `GET /route/certificate` |
| 4 | `POST /device/<uuid>/certificate` | `GET /route/certificate?name=aws-iot` |
| 5 | connects to MQTT, no registration | connects to MQTT |
| 6 | `GET /route/certificate` | |
| 7 | `GET /route/certificate?name=aws-iot` | |
| 8 | connects to MQTT | |

It looks as if the module fetches a CA only once it needs it: when the certificate of the server it is connecting to
doesn't verify against what it has stored. So:

- No `aws-iot` request means that it hasn't tried MQTT yet, or that it already trusts the MQTT server.
- No `POST` isn't a fault by itself: the dryer never sent one.
- `common-server` requested over and over suggests that the module doesn't accept the CA, or that the API server's
  certificate doesn't verify against it.

| Topic | Direction | Carries |
|---|---|---|
| `clip/provisioning/devices/<uuid>` | appliance → | `preDeploy`, `undeploy` |
| `$aws/rules/clip_provisioning_rule/clip/provisioning/devices/<uuid>` | appliance → | `deploy` |
| `$aws/rules/clip_http_action_rule/clip/devices/<uuid>/message` | appliance → | `device_packet` (status), acks, `req_timesync` |
| `lime/devices/<uuid>` | → appliance | `completeProvisioning`, time sync, packets (the dryer's status request) |

## Frames

A `device_packet`'s `data` is a hex "AABB" frame: `AA <length> <body> <checksum> BB`, where checksum =
(sum of the preceding bytes) XOR `0x55`. A length byte of `FF` marks a long frame. Its body starts with a 2-byte
command and a 2-byte total length, and its checksum isn't the short frame's, so long frames aren't checked.

### Washer

The status frame is a long frame with body `20 0A 00 42` (66 bytes). The washer sends it on every change, roughly
every 3 s while running. The record is 48 bytes. Its first 43 have the same layout as
the WM4000HWA's record in rethink (`cloud/devices/F3P2CYUBE__.ts`, whose offsets are one more than here).

| rec | Meaning |
|---|---|
| `[1]` | soil level; cleared to 0 after the wash phase (`lg_laundry` keeps the cycle's value) |
| `[2]` | temperature; 0 during the spin (kept likewise) |
| `[3]` | Extra Rinse: `0x0E` none … `0x11` +3; counted down as the extra rinses are done (`lg_laundry` keeps the highest) |
| `[4]` | spin |
| `[5]` | course |
| `[11:13]` | Delay Wash, minutes left |
| `[13:15]` | remaining minutes (16-bit, not h:m) |
| `[15:17]` | cycle minutes |
| `[18]` | Wh used this cycle |
| `[19]` | error (as the display shows them) |
| `[21]` | state; `[22]` the previous one |
| `[23]` | the course in the Downloaded slot |
| `[24]` | phase progress (repeats the state; not exposed) |
| `[27]` | rinses left, extra ones included (Normal 1, Towels 3); down by one as each rinse ends |
| `[28]` | washes since Tub Clean |
| `[29]` | Signal |
| `[34]` | `0x04` Cold Wash, `0x20` TurboWash, `0x40` Pre-wash |
| `[35]` | `0x10` Steam, `0x20` Rinse+Spin |
| `[36]` | `0x40` FreshCare |
| `[37]` | `0x10` Remote Start, `0x20` Child Lock, `0x40` panel activity (not the door), `0x80` Add Item |
| `[39]` | `0x40` an extra rinse is still to come (same as `[3]`; not exposed) |
| `[40]` | `0x01` AI DD |
| `[48]` | changes every frame (a check byte) |

The WM4000HWA and WM3850HVA send the same record in other frames: `20 EB` (one record) and `20 EC` (the previous and the
current one), 44 bytes each, marker `0x2B`. These are tested with rethink's captures, not on a machine here.

Checked on the WM8900HBA on Normal, Spin Only and Towels with Extra Rinse +1. The door lock isn't in the frame. Other
frame types (`20 31` product codes, `20 72`, `20 E2` settings dump, and other `20 0A` lengths) aren't decoded.

### Dryer

The dryer reports only when asked. `F0 ED 11 21 01 00 00 00 18 00`, framed as `AA0EF0ED1121010000001800B5BB` and sent
to `lime/devices/<uuid>`, is answered with `30 EB` (one record). While running, the dryer then also pushes `30 EC`
(previous record + current record) about every second. `lg_laundry` asks on connect and every 30 s.

The record is the last 29 bytes (`00 1B` + 27). It has the layout of LG's RV13 dryers in rethink
(`cloud/devices/RV13D4ASJW_D_US.ts`). Rethink counts its offsets from `1B`, one less than here.

| rec | Meaning |
|---|---|
| `[0]` | state; `[19]` the previous one |
| `[1:3]` | remaining h:m |
| `[3:5]` | cycle time h:m |
| `[5]` | course |
| `[6]` | error |
| `[7]` | dry level |
| `[8]` | temperature setting |
| `[9]` | Time Dry, 1–5 = 20–60 min |
| `[10]` | `0x04` Signal |
| `[11]` | More/Less Time, signed minutes |
| `[14]` | `0x01` Child Lock, `0x02` Reduce Static, `0x08` Damp Dry Signal, `0x10` Wrinkle Care, `0x40` drum light |
| `[15]` | `0x01` drum turning, `0x02` Energy Saver, `0x04` Turbo Steam, `0x80` Energy Saver on by itself; `0x08` and `0x20` always set (unknown) |
| `[16]` | `0x04` the AI lamp; `0x08` and `0x10` always set (unknown) |
| `[17:19]` | counts up about 1.5/s while the drum turns, from 0 each cycle (unknown; not exposed) |
| `[22]` | load-item step |
| `[23]` | the course in the Downloaded Cycle slot |

Checked on this dryer, one panel change at a time. The error byte, Signal, Child Lock, Reduce Static, the AI lamp,
the load item, the Downloaded codes and the states `0x02`, `0x05` and `0x08` come from rethink (its DLEX4000W has the
same record). Remote Start isn't in this dryer's record: the DLEX4000W has it at our `[15]` `0x01`, which on this
dryer is the drum.

**24-inch dryers** (`RC90U2_WW`, `RC90V9_WW`) send `00 19` + 25 bytes. State, remaining time and cycle time are at the
same place, `[9]` is the part of the cycle (5 = cooling), and the settings use other codes, so for a model without a file
only state and times are read. From rethink (`cloud/devices/RC90U2_WW.ts`), tested with its captures.

The American one (`RC90V9_USA`, DLHC1455W) has the same record with the courses of its own dial at `[5]`, which its owner read
one by one. Its on and off options haven't been looked at. They aren't where the 27-inch dryers have them: at `[14]` and `[15]`
these dryers send `0x08` and `0x04` while nothing is switched on, which would be Damp Dry Signal and Turbo Steam there.

**American front-loader** (`F_V7_Y___W.A__EEUS`) sends 39 bytes, in the order of the 37-byte European front-loaders
(`F_V8_Y___W.B_2QEUK`) but two bytes later: state at `[2]`, remaining time at `[3]`, cycle time at `[5]`, course at `[7]`. Most
course codes mean the same on both. `0x12` and `0x20` have no name yet.

## What the machine shows at this moment

The setup app reads `GET /api/lg_laundry/appliances/<id>/records?after=<number>` every second while the page with the codes is open.
The reply has the records after that number. Two more keys tell whether the latest one is still what the machine shows:

| Key | Is |
|---|---|
| `age` | Seconds since the machine last sent its status, whether or not it had changed |
| `pushes` | `true` once it has reported a change without being asked. Such a machine tells at once when somebody turns the dial. `false` if it only answers, and then it may be on another course already |

Home Assistant asks the machine every two seconds while someone looks. With `fresh` in the address it asks right away, unless an answer
is still on its way. The app does this when somebody enters a name. Without it, a name could go to the course that the dial was on two
seconds earlier. If the app can't tell which course was meant, it doesn't save the name, and says so.

## A status in a message of another form

`appliances.record()` finds the status in the four forms that are known: `EB` or `EC` after the class byte, and the same two in
the envelope of long frames. A new model may send it in another one. Then no record is found, the log has `no_status`, and all
entities stay unknown.

Most messages aren't the status, so the first question is which one is. The answer of
`GET /api/lg_laundry/appliances/<id>/records` has two more lists while there are no records:

| Key | Is |
|---|---|
| `frames` | The messages after number `after`, oldest first: `number`, `time`, `data` (the message as it came), `body` (what is in it), and `starts` |
| `messages` | The forms they come in, the one that looks most like the status first: `starts`, `length` (of the body), `count`, `different`, `answers`, `age` in seconds, the latest `body`, and `record` |

`body` is the frame without `AA`, its length and its checksum. A message that isn't an AABB frame is its own body. A form is how
the body starts (the command, and in a long frame the length too) and how long it is.

The status is the one that changes when somebody turns the dial. `different` counts how often a message of the form wasn't like
the one before it, and `answers` how many requests for the status had one within two seconds. The order goes by the class byte
(`20` for a washer, `30` for a dryer), a length of at least 20 bytes, whether it ever changes, and then these two counts. In the
recordings in `tests/recordings/` this puts the real status first each time.

`record` can go into a model file as it is, with its `size` as the `size` of the file:

```json
"size": 40,
"record": {"starts": "30 0A 00 38", "at": 12, "size": 40, "length": 52}
```

| Key | Is |
|---|---|
| `starts` | The first bytes of the body, with `??` for any byte |
| `at` | Where the record begins in the body, from 0 |
| `size` | Its bytes. It may be left out, and otherwise is the `size` of the file |
| `length` | The bytes of the whole body. It may be left out, and tells the message from others that start alike |

`record` may also be a list of these, for a machine that has the status in more than one form. What is proposed takes everything
after the command, so it is right whatever the message looks like. `at` can be moved up when it is known where the record begins,
and then all other `at` of the file move down by as much. In a file with `record`, a message of a known form still counts if its
record has the size of the file.

As soon as the file is saved, the messages from before are read with it, and `records` takes the place of `frames`. Records and
frames are numbered together, so `last` can be the next `after` all the time. An older integration refuses a file with
`record` or `samples`, and sends neither list.

## Model files that change

- The user's file for a model comes first, then the integration's, then that of a similar model. One that doesn't fit the length
  of the record is passed over. If there are several files of the user for one model, the one named after it counts.
- At a start, a mistake in one setting only leaves that setting out (`model_file_partly`). A file that can't be read at all is
  passed over (`model_file_skipped`). A file that is being saved has to be right in every part, so that its author hears about it.
- A saved file takes the place of the one with the same name. If the old one had a mistake or was for a status of another length,
  whoever saved the new one can't have known what was in it, so it is kept as `<model>.json.old`, then `.old-2`, and so on. The
  reply has its name as `old`. Files that end like this aren't read. With `?replace` in the address the old one is always kept. The
  setup app sends that after someone selected **Replace that file**, because the file may have been corrected in the meantime.
- An entity is replaced when its setting becomes another kind of value, and keeps its id if it stays a sensor or stays an on/off
  sensor. When a setting is no longer in the file for the model, its entity is removed from Home Assistant, which remembers its id
  in case it comes back. It is only unavailable, and not removed, while the machine is read like a similar model or while the
  user's file can't be used.
- A state without a name in the middle of a cycle doesn't end the cycle: **Running** stays on as long as time is left.

## Mapping a new model or code

What each byte means is in one JSON file per model, `appliances/models/`; [model-files.md](model-files.md) describes them.
At the machine, the [setup app](../other-models.md) makes such a file. By hand:

If no status is found at all, start with [the form of its messages](#a-status-in-a-message-of-another-form).

1. Get the frames while `lg_laundry` runs. **Settings > Devices & services > LG Laundry > Download diagnostics** has the
   latest 200 different ones per appliance, with the time of each. With debug logging they are all in the log. With your
   own broker, `python3 dev/record.py --broker <broker> --uuid <uuid> --out run.jsonl` records a whole cycle.
   For settings, change one thing at a time on the panel, a few seconds apart, and note the time of each change.
2. Read it: `python3 dev/show.py washer run.jsonl --bytes`. Each line shows the decoded status and the record bytes
   that changed, as `at:old>new`. `--file mine.json` reads it with a model file of your own. If none of the messages is known
   as a status, it lists their forms at the end.
3. Put the file in `appliances/models/`, and the recording in `tests/recordings/` with a test in
   `tests/unit/test_appliances.py`. A new name for a setting or a value also goes in `translations/en.json`. Recordings hold
   only frames, but check one before you share it.
