# Add your model

Every washer and dryer sends its status as a row of codes, and what each code means differs from model to model. LG Laundry has a
file for each model it knows. If yours isn't one of them, or has a course or a button that LG Laundry doesn't know, you can work
that out in the setup app: you turn the dial, and enter what the machine shows. Home Assistant uses it immediately, and at the end you
can offer it to everyone else with the same machine. You don't need to write any code.

If you'd rather not, [send us what your machine reports](#if-you-get-stuck) instead.

## Before you start

- Your machine has to be [connected](install.md) already.
- Take the computer with the setup app to the machine. You'll look at both all the time.
- The app only reads. It never starts or changes anything on the machine, so you press everything yourself.

You can stop at any time. Everything you enter is kept on your computer, and it's still there when you open the page again.

## See what your machine reports

1. [Start the setup app](install.md#start-the-app), sign in to Home Assistant, and open the **Machines** step.
2. Select **Check its codes** next to the machine.
3. Turn the dial or press a button on the machine, and compare the page with its display.

<img src="images/setup/codes.webp" width="720" alt="The page with the codes of a washer. At the top is the course that the dial is on, a code without a name yet, with a field for it. Below is what is left to do.">

Under **What is left to do**, the page tells you how LG Laundry reads your machine:

- **LG Laundry knows this model.** Most of it should be right, but a course or a setting can still have a code that nobody has seen yet.
- **LG Laundry doesn't know this model, so it reads it like another one.** This is often right, but not always. Whatever nobody has
  checked on your machine is marked.
- **LG Laundry doesn't know this model yet.** It learns it from what you enter.

Sometimes there's a message at the top of the page first:

| It says | What it means |
|---|---|
| **LG Laundry has to be updated first**, or **This setup app has to be updated first** | One of the two is older and doesn't know this model yet. Update [LG Laundry](maintenance.md#update-lg-laundry) or [the setup app](maintenance.md#update-the-setup-app). What you enter in the meantime is kept on your computer |
| **Home Assistant can't use the model file that you have there** | You have a file for this model that has a mistake or is for another machine. Correct it, or select **Replace that file**. LG Laundry then keeps the old one next to the new one, with `.old` at the end of its name |
| **LG Laundry knows this model now** | A newer version came with a file for your model. Select **Use the new file**. The names you gave stay |
| **Your model file is gone from Home Assistant** | Somebody deleted it there, or restored an older backup. Select **Put it back**. Everything you entered is still on your computer |

## Name the courses

1. Turn the dial to a course. The page shows its code, and the name if it has one.
2. If the name is what the machine shows, select **That's right**. If not, or if there's none, enter the name as it's written on the
   machine, and select **Save**.
3. Wait until the page says that it's saved. Then turn the dial to the next course, until you've been through all of them.

<img src="images/setup/codes-name.webp" width="720" alt="The course on the dial has the code 0x7B and no name yet. The field Name on the machine has the first letters of a name, with matching names below it.">

While you type, the page suggests names that LG Laundry has already. Pick one of those if it means the same, because it's translated and
has an icon. If none fits, your own name is just as good.

If LG Laundry doesn't know the model at all, the page also asks for the time on the display. Home Assistant needs a few of them to
find the time that's left. The page finds the course after about five to eight names, so don't worry if the first ones seem to do
nothing. If you've named every course on the dial and it still hasn't, change the temperature or the spin on one of them, and save its name
once more.

Some things that look like mistakes aren't:

- **The page says "Turn the dial".** Some machines don't say which course they're on until the dial has moved. Turn it to another course
  and back.
- **Two courses have the same code.** The Downloaded position, for example, reports Normal on some machines until you've downloaded a
  course. The page asks which name is right. Select **Both** if the machine does this, or the name that is.
- **One course has two codes.** Some machines do that too, but it also happens if you save a name just before or after you turn the dial.
  Select **Both are right**, or **Only this one** next to the right code.

If you make a mistake, select **Undo**. One wrong answer doesn't spoil the others. The page lists answers that don't fit, and you can
correct or delete them later.

## Go through the settings and buttons

Next, change the temperature, the spin, the dry level, and whatever else your machine has, and press each button that turns something on
or off. If the page knows the setting, it goes there by itself.

If it says that the machine changed something it has no name for, select **Add what I pressed**, and enter the name of the button or
setting. If LG Laundry doesn't know one with this name, it also asks what it's like: whether it has several choices, is either on or
off, is a number, or is a time. Then go through its choices, or turn it on and off a few times.

Leave out what your machine doesn't have.

You can also choose by hand where a setting is read from, if you know it. Then enter what the machine shows for it as well, and for a
button both on and off. Without that nobody can tell whether the place is right, and the file that you offer doesn't have it.

## Run a cycle

To tell you when the laundry is done, LG Laundry has to know the codes for washing, spinning, drying, and so on. Start a short cycle with
an empty drum, and choose what the machine is doing each time it moves on. During the cycle you only have to stay nearby.

If LG Laundry reads your machine like another model, those codes are often the same already. You only have to confirm them. Compare the
time as well: select **Enter a time** under **Times**, and enter what the display shows.

## Check it

Select **Start the check round**. The page names one thing after the other. Set it on the machine, and say whether the page has it right.

<img src="images/setup/codes-check.webp" width="720" alt="The check round. It says Turn to Allergiene, and The page says Allergiene. Is that right? with the buttons Yes and No.">

If the page is wrong, select **No**, and enter what the machine shows. If your machine doesn't have what the page asks for, say so with the
button below. You can leave out anything with **Leave it for now**.

This matters most if your machine is read like another model. A name that nobody has checked is only a guess, and it isn't put in the file
that you offer.

What you enter is saved in the folder `lg_laundry_models` next to `configuration.yaml` in Home Assistant, and updates don't touch it.
You can also [edit the file](developers/model-files.md) by hand. To go back to how it was, open **Start over** at the bottom of the page.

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

With your file, LG Laundry can read this model for everyone. You need a [GitHub account](https://github.com/signup), which is free, and
you don't have to know Git.

If you downloaded the setup app a while ago, [update it](maintenance.md#update-the-setup-app) first. Your file then keeps what others
have added for your model in the meantime.

1. Under **Share it with others**, enter the model from the sticker on your machine. It's inside the door or on its frame. Leave out the
   serial number.
2. Select **Make the file**. The app checks it for anything private, and tells you what to change if it finds something.
3. If the first step on the page is **Copy the file's text**, select that. Many files are too long to be handed over in a link, so you paste
   the text on GitHub. You don't have to read it.
4. Select **Open it on GitHub**, and sign in.
5. If GitHub says that you need a fork, select **Fork this repository**. A fork is your own copy of the project. Your proposal comes
   from there, because only the project's owner can change the original.
6. Check that the text is in the large field. If it's empty, paste it. If LG Laundry has a file for your model already, you see that
   file. Select all of its text, and paste yours over it.
7. Select **Commit changes**, and then **Propose changes**.
8. Select **Create pull request**. On the next page you can write what you noticed about your machine, for example a course that you
   couldn't check. Select **Create pull request** again.

<img src="images/setup/codes-share.webp" width="720" alt="Share it with others, after the file was made: what would make it better, what is in it, and the first step with the button Open it on GitHub.">

GitHub changes its pages from time to time, so a button may have a slightly different name.

Your file is now a pull request: a proposal that anyone can see. Nothing changes in the project until its maintainer has looked at it and
accepted it. They may ask you something there, and GitHub sends you an e-mail when they do. Your own Home Assistant already uses the file,
so you don't have to wait.

### What others can see

The file has the model, the names and settings that you gave or confirmed, and one status record of the machine for each of them. What
nobody compared with your machine is left out, or the notes in the file say so. It doesn't have ids, addresses, or the name of your
Wi-Fi. The app looks for those in the names you typed and leaves out records that have them, but it can't recognize everything. If you called a course after a person, for example, change that before you share it.

The pull request is public, and has the name of your GitHub account. GitHub also puts an e-mail address on it. If you don't want that to
be your own, turn on **Keep my email addresses private** in GitHub under **Settings** > **Emails** first. The file becomes part of the
project, under [its license](../LICENSE).

### If you get stuck

[Open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml) and attach one of these:

- The file from the setup app. After **Make the file**, open **Send it in an issue instead**, and select **Save the file**. Some machines
  write their time or their status in a way that the page can't read. Then it can't finish the file, and shows only the steps for an
  issue. That file has every name you gave and what the machine sent at that moment, so you don't have to do it again.
- The diagnostics file, if you can't use the setup app. You'll find it in Home Assistant in **Settings** > **Devices & services** >
  **LG Laundry**, under **Download diagnostics** in the three-dot menu. Download it while the machine is on.

Someone else can then make the pull request, or help you find what's missing.

A few machines can't be added this way: those that don't open a Wi-Fi network of their own for the setup, because they can't be connected.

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
