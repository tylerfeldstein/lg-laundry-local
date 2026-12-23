# Add your model

Every washer and dryer sends its status as a row of bytes, and what each byte means differs from model to model. LG Laundry has a
file for each model it knows. If yours isn't one of them, you can make that file yourself with a tool that asks you to press
buttons and then works out the rest. You don't need to write any code.

If you'd rather not, [send us what your machine reports](#share-it-or-ask-for-help) instead.

## Check whether your model is known

Go to **Settings** > **Devices & services** > **LG Laundry**, and select your machine. Its ThinQ model is below the name. Look for it
in [the list](#models-with-a-file).

If it isn't there, one of these applies:

- Your machine shows values. Its status looks like that of a known model, so LG Laundry reads it the same way. This is often right,
  but compare the values with the display of the machine.
- Your machine shows **Unknown**. LG Laundry can't read its status yet, and you need a file for it.

## Make a file with the decoding tool

The tool tells you what to press and asks what you see on the display. It only reads, so you start and stop the machine yourself.

You need:

- A machine that's already [set up](install.md).
- A laptop next to the machine, with [Node.js](https://nodejs.org) 22.18 or later and
  [this project](https://github.com/tylerfeldstein/lg-laundry-local/archive/refs/heads/main.zip).
- An access token of an administrator in Home Assistant. Select your name in the sidebar, and then **Security** > **Long-lived access
  tokens** > **Create token**. The tool doesn't show or save it, and you can delete it afterwards.

In the folder that contains `setup-tool`, run:

```bash
node setup-tool/src/decode.ts
```

The tool goes through four parts:

1. **Courses.** You turn the dial to each course, and type its name and the time on the display.
2. **Settings.** You go through the choices for temperature, spin, dry level, and so on.
3. **Options.** You switch each option on and off a few times.
4. **One cycle.** You start the shortest course that has every phase, with an empty drum. Each time the machine moves on, the tool
   asks what it's doing.

The first three parts take the most work. During the cycle, you only have to stay nearby. If the tool couldn't find something, it
tells you after each part and offers to repeat it. You can stop with Ctrl+C at any time, and continue later where you left off.

At the end, the tool saves the file and offers to give it to Home Assistant, which uses it immediately. Turn the dial again, and
compare what you see. The file is in the folder `lg_laundry_models` next to `configuration.yaml`, and updates don't touch it. To undo
it, delete the file and restart Home Assistant.

The tool can't know about things that didn't happen while it watched, such as error codes. If one comes up later, the log shows a
warning with its code, and you can [add it to the file](developers/model-files.md).

## Share it, or ask for help

Please [open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml) and add your
file, so that the next version knows your model.

If the tool didn't work or you don't want to use it, open the same issue with the diagnostics file. You'll find it in **Settings** >
**Devices & services** > **LG Laundry**, under **Download diagnostics** in the three-dot menu. It has the machine's messages and
[the log](logs.md), without ids, addresses, or the name of your Wi-Fi.

Some machines can't be added this way. That's the case if yours doesn't open a Wi-Fi network called `LGE_` for the setup, or if its
messages have an entirely different form.

## Models with a file

The WM8900HBA and the 27-inch dryer (`UDV_TI4441_US`) were tested on real machines. The others are based on the captures and
decoders of [anszom/rethink](https://github.com/anszom/rethink). Their results match, but we don't have those machines to try.

| Machine | ThinQ model |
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
