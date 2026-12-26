# Add your model

Every washer and dryer sends its status as a row of codes, and what each code means differs from model to model. LG Laundry has a
file for each model it knows. If yours isn't one of them, or has a course or a button that LG Laundry doesn't know, you can add
that yourself in the setup app. You don't need to write any code.

If you'd rather not, [send us what your machine reports](#share-it) instead.

## See what your machine reports

1. [Start the setup app](install.md#start-the-app), sign in to Home Assistant, and open the **Machines** step. Your
   machine has to be connected already.
2. Select **Check its codes** next to the machine.
3. Turn the dial or press a button on the machine, and compare the page with its display.

<img src="images/setup/codes.webp" width="720" alt="What Washer reports. Two codes have no name yet, a spin speed and a course, each with a button Name it.">

The top of the page tells you how LG Laundry reads your machine:

- **LG Laundry knows this model.** The values should be right, but a course or a setting can still have a code that's missing.
- **LG Laundry doesn't know this model, so it reads it like another one.** This is often right, but look closely.
- **LG Laundry can't read this model yet.** You need to [work out all of its codes](#work-out-all-codes-of-a-model).

## Name a code

A code that LG Laundry doesn't know appears under **Codes without a name**. Select **Name it**, and enter what the machine's display
shows. Home Assistant uses the name immediately.

If a value is there but wrong, select **Rename** next to it.

Go through every course and every button that you use, so that you find them all. Error codes only appear when there is an error, and
you can name them then.

To go back to how it was, select **Undo all of my names** at the bottom of the page.

## Find a missing setting

If the machine has a button or a setting that isn't on the page at all, select **Find a missing setting**. The app tells you what to
press, and finds the place in the machine's status where it is. This takes a few minutes for each.

<img src="images/setup/decoding.webp" width="720" alt="The step Buttons for on and off. It says Make sure that TurboWash is off, with the button It's off.">

It only reads, so you press everything on the machine yourself.

## Add the courses and settings

If LG Laundry reads your machine like a similar model but shows only its status and times, select **Add them** under **Add its courses
and settings**. The app goes through the first three parts below. It doesn't need a cycle, because the status and the times are known
already.

<img src="images/setup/codes-similar.webp" width="720" alt="What it reports now: Status, Time remaining, and Cycle time. Below, Add its courses and settings, with the button Add them.">

## Work out all codes of a model

Select **Work out all of its codes**. If LG Laundry can read some of the machine, the button is under **Most values are wrong**. The app
goes through these parts, one question at a time:

1. **Courses.** You turn the dial to each course, and enter its name and the time on the display.
2. **Settings.** You go through the choices for temperature, spin, dry level, and so on.
3. **Buttons.** You switch each option on and off a few times.
4. **One cycle.** You start the shortest course that has every phase, with an empty drum. Each time the machine moves on, the app asks
   what it's doing.

The first three parts take about half an hour. During the cycle, you only have to stay nearby. If the app couldn't find something, it
tells you after each part and offers to repeat it. You can select **Stop** at any time, and go on later with the parts that are left. If
the status or the time remaining wasn't found, your other answers are kept, and going on repeats only the part it needs for that.

At the end, select **Use it in Home Assistant**. Turn the dial again, and compare what you see.

What you add is saved in the folder `lg_laundry_models` next to `configuration.yaml`, and updates don't touch it. You can also
[edit the file](developers/model-files.md) by hand.

<details>
<summary>Do the same in the terminal</summary>

Next to the setup app, there's a tool that works out all codes of a model in the terminal. It needs an access token of an administrator
in Home Assistant. Select your name in the sidebar, and then **Security** > **Long-lived access tokens** > **Create token**. The tool
doesn't show or save it, and you can delete it afterwards.

In the folder that contains `setup-tool`, run:

```bash
node setup-tool/src/decode.ts
```

</details>

## Share it

Your file helps everyone with the same model. On the page with the codes:

1. Select **Save the file**. It has the model, the names you gave, and the last status messages of the machine. It doesn't have ids,
   addresses, or the name of your Wi-Fi.
2. Select **Open an issue on GitHub**, and drag the file into it. You need a GitHub account.

If you can't use the setup app, [open the same issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml)
with the diagnostics file. You'll find it in **Settings** > **Devices & services** > **LG Laundry**, under **Download diagnostics** in
the three-dot menu.

Some machines can't be added this way. That's the case if yours doesn't open a Wi-Fi network of its own for the setup, or if its
messages have an entirely different form.

## Models with a file

The WM8900HBA and the 27-inch dryer (`UDV_TI4441_US`) were tested on real machines. The courses of the DLHC1455W and of the American
`F_V7_Y___W.A__EEUS` come from their owner, who went through the dial. Of these two, only the status, the times, and the courses are read,
and of the dryer also the dry level and errors. The others are based on the captures and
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
| LG front-load washer, American | `F_V7_Y___W.A__EEUS` |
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
| LG DLHC1455W 24-inch heat pump dryer | `RC90V9_USA` |
| LG DLHC5502V heat pump dryer | `BDH_D30007_US` |
| LG RC10V9AV2W heat pump dryer | `RH90V9_WW` |
| LG electric dryer | `RV13B6ES_D_US_WIFI` |
