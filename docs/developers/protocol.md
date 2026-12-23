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

- **Wi-Fi setup** happens over the appliance's own access point, `LGE_<model>_<xxxx>`, with password `xxxxxxxx`: the
  last four characters, twice. The setup endpoint is `192.168.120.254:5500`, sending JSON over TLS 1.2 with legacy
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
every 3 s while running. The record starts at body byte 12 (`rec = body[12:]`, marker `0x30`, 48 bytes). Its first
44 bytes have the same layout as the WM4000HWA's record in rethink (`cloud/devices/F3P2CYUBE__.ts`; offsets from its
`0x2B` marker equal ours from `0x30`).

| rec | Meaning |
|---|---|
| `[2]` | soil level (`SOIL_LEVELS`); cleared to 0 after the wash phase (`lg_laundry` keeps the cycle's value) |
| `[3]` | temperature (`WASH_TEMPERATURES`); 0 during the spin (kept likewise) |
| `[4]` | Extra Rinse: `0x0E` none … `0x11` +3; counted down as the extra rinses are done (`lg_laundry` keeps the highest) |
| `[5]` | spin (`SPIN_SPEEDS`) |
| `[6]` | course (`WASHER_COURSES`) |
| `[12:14]` | Delay Wash, minutes left |
| `[14:16]` | remaining minutes (16-bit, not h:m) |
| `[16:18]` | cycle minutes |
| `[19]` | Wh used this cycle |
| `[20]` | error (`WASHER_ERRORS`, as the display shows them) |
| `[22]` | state (`WASHER_STATES`); `[23]` the previous one |
| `[24]` | the course in the Downloaded slot (`DOWNLOADED_COURSES`) |
| `[25]` | phase progress (repeats the state; not exposed) |
| `[28]` | rinses left, extra ones included (Normal 1, Towels 3); down by one as each rinse ends |
| `[29]` | washes since Tub Clean |
| `[30]` | Signal |
| `[35]` | `0x04` Cold Wash, `0x20` TurboWash, `0x40` Pre-wash |
| `[36]` | `0x10` Steam, `0x20` Rinse+Spin |
| `[37]` | `0x40` FreshCare |
| `[38]` | `0x10` Remote Start, `0x20` Child Lock, `0x40` panel activity (not the door), `0x80` Add Item |
| `[40]` | `0x40` an extra rinse is still to come (same as `[4]`; not exposed) |
| `[41]` | `0x01` AI DD |
| `[49]` | changes every frame (a check byte) |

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
| `[2]` | state (`DRYER_STATES`); `[21]` the previous one |
| `[3:5]` | remaining h:m |
| `[5:7]` | cycle time h:m |
| `[7]` | course (`DRYER_COURSES`) |
| `[8]` | error (`DRYER_ERRORS`) |
| `[9]` | dry level |
| `[10]` | temperature setting |
| `[11]` | Time Dry, 1–5 = 20–60 min |
| `[12]` | `0x04` Signal |
| `[13]` | More/Less Time, signed minutes |
| `[16]` | `0x01` Child Lock, `0x02` Reduce Static, `0x08` Damp Dry Signal, `0x10` Wrinkle Care, `0x40` drum light |
| `[17]` | `0x01` drum turning, `0x02` Energy Saver, `0x04` Turbo Steam, `0x80` Energy Saver on by itself; `0x08` and `0x20` always set (unknown) |
| `[18]` | `0x04` the AI lamp; `0x08` and `0x10` always set (unknown) |
| `[19:21]` | counts up about 1.5/s while the drum turns, from 0 each cycle (unknown; not exposed) |
| `[24]` | load-item step |
| `[25]` | the course in the Downloaded Cycle slot (`DRYER_DOWNLOADED_COURSES`) |

Checked on this dryer, one panel change at a time. The error byte, Signal, Child Lock, Reduce Static, the AI lamp,
the load item, the Downloaded codes and the states `0x02`, `0x05` and `0x08` come from rethink (its DLEX4000W has the
same record). Remote Start isn't in this dryer's record: the DLEX4000W has it at our `[17]` `0x01`, which on this
dryer is the drum.

**24-inch dryers** (`RC90U2_WW`, `RC90V9_WW`) send `00 19` + 25 bytes. State, remaining time and cycle time are at the
same place, `[11]` is the part of the cycle (5 = cooling), and the settings use other codes, so only state and times are
read. From rethink (`cloud/devices/RC90U2_WW.ts`), tested with its captures.

## Mapping a new model or code

1. Get the frames while `lg_laundry` runs. **Settings > Devices & services > LG Laundry > Download diagnostics** has the
   latest 200 different ones per appliance, with the time of each. With debug logging they are all in the log. With your
   own broker, `python3 dev/record.py --broker <broker> --uuid <uuid> --out run.jsonl` records a whole cycle.
   For settings, change one thing at a time on the panel, a few seconds apart, and note the time of each change.
2. Read it: `python3 dev/show.py washer run.jsonl --bytes`. Each line shows the decoded status and the record bytes
   that changed, as `rec[i]:old>new`.
3. Add the code or offset to `appliances/washer.py` or `dryer.py`, and the recording to `tests/recordings/` with a test in
   `tests/unit/test_appliances.py`. Recordings hold only frames, but check one before you share it.

If your model's records don't start with a marker described above, its entities stay `unknown` and the log says so once,
with a frame. Open an issue with the diagnostics file: the model may need its own layout, as rethink has per model.
