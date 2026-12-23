# Other models

What a washer or dryer reports is a row of bytes, and which byte means what differs per model. The integration has a model
file for each model it knows. If yours has none, you can make one with the decoding tool, or ask for one in an issue.

## Is mine known?

Settings > Devices & services > LG Laundry > your appliance shows the ThinQ model under the name, once it has registered.
If it isn't in the [list](#models-with-a-file), one of two things happens:

- its status has the same size as a known model's. It is read like that one, and the log has a warning, `unlisted_model`.
  Often everything is right. Check the values against the panel;
- it doesn't, and the entities stay `unknown`. The warning is `unknown_layout`.

## Make a model file with the decoding tool

The tool tells you what to press on the machine and asks what the panel shows. From that it works out which byte is which.
It gets the bytes through Home Assistant, so it works with the built-in server and with your own Mosquitto. It only reads:
you start, pause and stop the machine yourself.

You need:

- the appliance [set up](install.md) and in `configuration.yaml`, and version 1.1.0 or later of the integration;
- a laptop you can use next to the machine, with [Node.js](https://nodejs.org) 22.18 or later and this repository
  (Code > Download ZIP);
- an access token of a Home Assistant administrator: click your name at the bottom left, then Security > Long-lived access
  tokens > Create token. The tool doesn't show or save it. Delete it there when you are done.

In the folder that contains `setup-tool`, run:

```bash
node setup-tool/src/decode.ts
```

It goes through these parts:

1. **Courses.** Turn the dial to each course, type its name and the time on the display.
2. **Settings.** Temperature, spin, dry level and so on, one choice after the other, and back to the first.
3. **Options.** Each on/off button, switched on and off a few times.
4. **One cycle.** Start the shortest course that has every phase, empty. At each new phase the tool asks what the machine is
   doing.

The first three take most of the work; for the cycle you only have to stay near. After each part it says what it found. If
something wasn't found, it offers to do that part again. Ctrl+C stops it, and the next run goes on after the last finished
part.

At the end it saves the model file, and if you agree gives it to Home Assistant, which uses it at once. Turn the dial again
and compare. The file is in `lg_laundry_models` in Home Assistant's configuration folder, where updates leave it alone. To
undo it, delete the file and restart Home Assistant.

It can't find what never came up while it watched. That is mostly error codes, and phases your cycle didn't have. When one
does come up later, the log has a warning with its code (`unknown_state`, `unknown_value`), and you can add it to the file:
[model-files.md](developers/model-files.md).

## Share it, or ask for help

Please [open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml) with the
model file, so that the next version knows your model. If the tool didn't work, or you'd rather not use it, open the same
issue with the diagnostics file (Settings > Devices & services > LG Laundry > Download diagnostics). It holds the messages
and the [log](logs.md), and no ids, addresses or Wi-Fi name.

Some appliances can't be added this way: those that don't set up through an `LGE_...` Wi-Fi network, and those whose
messages have another form altogether.

## Models with a file

The WM8900HBA and the 27-inch dryer (`UDV_TI4441_US`) were tested on the machines. The others come from the captures and
decoders of [anszom/rethink](https://github.com/anszom/rethink) and were compared with it, but not tried on a machine by us.

| Appliance | ThinQ model |
|---|---|
| LG CV74J7S2QA washer-dryer | `F_VB_F___W.B_2QEUK` |
| LG CV9011EC4 washer-dryer | `F_V__F___W.B__QEUK` |
| LG F14R76BSTA front-load washer | `Y_VB_Y___W.B32QEUK` |
| LG F2NX50S9TKC front-load washer | `G2V7_Y___W.B_2QEUK` |
| LG F2WR709S2W and similar front-load washers | `Y_V8_Y___W.B32QEUK`, `Y_V8_Y___W.B_2QEUK` |
| LG F4WV709P1 and WV5-1275W front-load washers | `F_C__Y___W.A__QEUK`, `F_V7_Y___W.A__QEUK` |
| LG F4WV710ATR front-load washer | `F_VB_Y___W.B_2QEUK` |
| LG F4X7511TWS front-load washer | `VCDWL2QEUK` |
| LG FV1413H2BA washer-dryer | `F_V__F___W.B_1QEUK`, `F_VA_F___W.B__QEUK` |
| LG W4WR70E61 washer-dryer | `Y_V8_F___W.B_2QEUK` |
| LG WM3600HWA front-load washer | `F3P2CYVAT__` |
| LG WM3850HVA front-load washer | `F3P2CYUBW__` |
| LG WM3900HBA front-load washer | `F3L2CYU__` |
| LG WM4000HWA front-load washer | `F3P2CYUBE__` |
| LG WM4200HBA front-load washer | `F3P3CYK2_` |
| LG WM5800HVA front-load washer | `FAFXU25006` |
| LG WM8900HBA front-load washer | `FATIU21019` |
| LG WT21BWV6 top-load washer | `TLVE5BB` |
| LG WT7300CW top-load washer | `T1789EFH_F` |
| LG front-load washer | `F3L7CYK5W_US_WIFI` |
| LG front-load washers (F2V5PS0W, WV9-1609B, F82AV35WHS) | `F_V8_Y___W.B_2QEUK`, `F_V7_Y___W.B_2QEUK`, `F_V7_Y___W.B__QEUK`, `F_V__Y___W.B_2QEUK`, `F_V__Y___W.B__QEUK`, `F_V3_Y___W.B_2QEUK` |
| LG 24-inch heat pump dryers (RC9DN9029, RC91V9EV2Q, DVH9-09B) | `RC90U2_WW`, `RC90V9_WW`, `RC90V9_AUS` |
| LG 27-inch dryer | `UDV_TI4441_US` |
| LG DLE7300WE dryer | `RV13U6AM8W_D_US_WIFI` |
| LG DLEX3900B dryer | `RV13B6BSD_D_US_WIFI` |
| LG DLEX4000W dryer | `RV13D4ASJW_D_US` |
| LG DLEX4200B dryer | `RV13D5JSD_D_US` |
| LG DLHC5502V heat pump dryer | `BDH_D30007_US` |
| LG RC10V9AV2W heat pump dryer | `RH90V9_WW` |
| LG electric dryer | `RV13B6ES_D_US_WIFI` |
