# Set it up by hand

The [setup app](install.md) does all of this for you. This guide is for you if you'd rather edit `configuration.yaml` and use a
terminal. The result is the same, and you can switch between the two at any time.

The guide connects the machines straight to Home Assistant. For a reverse proxy or your own broker, read
[Without the setup app](server-setup.md#without-the-setup-app) as well. You need the same things as
[for the setup app](install.md#before-you-start). The examples use `192.168.1.20` for Home Assistant, so replace it with your
address.

## 1. Install the integration

Choose one of these ways to get the files:

<details open>
<summary><b>With the Marketplace, in Home Assistant 2026.11 or later</b></summary>

1. Open **Settings** > **Marketplace**. The first time, you're asked to accept the risks of community software.
2. Select **Add from link**, and enter `https://github.com/tylerfeldstein/lg-laundry-local`. If you haven't connected your GitHub
   account yet, you're asked to do that first.

   <img src="images/marketplace-add.png" width="420" alt="The dialog Add from a GitHub link in Home Assistant.">

3. Open **LG Laundry (local)**, and select **Install**.

At the end, you see that LG Laundry is configured in `configuration.yaml`. You'll do that in a moment.

</details>

<details>
<summary><b>With HACS</b></summary>

1. Open [HACS](https://hacs.xyz), and select **Custom repositories** in the three-dot menu.
2. Add `https://github.com/tylerfeldstein/lg-laundry-local` with the type **Integration**.
3. Find **LG Laundry (local)**, and download it.

</details>

<details>
<summary><b>By copying the files</b></summary>

[Download this project](https://github.com/tylerfeldstein/lg-laundry-local/archive/refs/heads/main.zip), and copy its folder
`custom_components/lg_laundry` into the folder `custom_components` next to your `configuration.yaml`. If you don't have a folder
with that name, create it.

</details>

Then turn the integration on:

1. Add this line at the end of `configuration.yaml`, without spaces in front of it:

   ```yaml
   lg_laundry:
   ```

2. If Home Assistant runs in Docker, check whether you have to [publish two ports](docker.md).
3. Restart Home Assistant.

You should now see LG Laundry in **Settings** > **Devices & services**, without any devices. There's also a new folder called
`lg_laundry_ca` next to `configuration.yaml`. Your machines will trust the certificates in it, so
[keep that folder](maintenance.md#keep-two-things).

## 2. Add the DNS record

Add a record to your DNS server that leads `common.lgthinq.com` to `192.168.1.20`.
[Add the DNS record](dns.md#add-it-yourself) shows how to do that for each router and DNS server.

## 3. Check it

The check connects the way a machine would, and doesn't change anything. Run it on a computer in your network:

1. Install [Node.js](https://nodejs.org), version 22.18 or later.
2. [Download this project](https://github.com/tylerfeldstein/lg-laundry-local/archive/refs/heads/main.zip), and unzip it.
3. Open a terminal in the unzipped folder, the one that contains `setup-tool`, and run:

   ```bash
   node setup-tool/src/setup.ts --check
   ```

You should see four lines that start with `ok`:

```text
ok   common.lgthinq.com is 192.168.1.20 (TTL 300)
ok   https://common.lgthinq.com/route answers: MQTT server ssl://common.lgthinq.com:8886
ok   the CA is valid, and the HTTPS certificate verifies against it
ok   common.lgthinq.com:8886 accepts an appliance's MQTT connection
```

If you see `Not done`, the text after it is the reason. A machine would fail at the same point, so solve this first.
[What the check says](troubleshooting.md#what-the-check-says) explains each message.

## 4. Connect the machine to your Wi-Fi

Take the computer to the machine, because it has to join the machine's own Wi-Fi for a minute.

1. Start the tool. It runs the check again, and then asks for the name and password of your Wi-Fi. You won't see the password while
   you type it.

   ```bash
   node setup-tool/src/setup.ts
   ```

2. When the tool asks for it, turn the machine on without starting a cycle. Hold the button with the Wi-Fi symbol for about three
   seconds, until the symbol on the display blinks. It's often printed small below a button that does something else, such as
   **Remote Start**.
3. On the computer, join the machine's Wi-Fi network. Its name starts with `LG`, and
   [its password depends on the name](troubleshooting.md#the-networks-of-lgs-machines). You can ignore a warning that this network
   has no internet.
4. Wait until the tool is done. It prints a few lines for `configuration.yaml`, which you need in the next step.
5. Connect the computer to your own Wi-Fi again. On a Mac, the tool usually does this for you.

Within a minute or two, the Wi-Fi symbol on the machine should stop blinking and stay lit. If it doesn't, see
[The machine never connects](troubleshooting.md#the-machine-never-connects).

Run the tool again for each machine you have.

## 5. Add it to Home Assistant

Add the lines from the tool to `configuration.yaml`. If you closed the terminal, you'll find them in the notifications of Home
Assistant as well:

<img src="images/new-appliance.png" width="420" alt="A notification in Home Assistant about a new dryer, with the lines to add.">

There can only be one `lg_laundry:` and one `appliances:` in the file. For a second machine, add its three lines to the list:

```yaml
lg_laundry:
  appliances:
    - id: 01234567-89ab-cdef-0123-456789abcdef
      name: Washer
      type: washer
    - id: fedcba98-7654-3210-fedc-ba9876543210
      name: Dryer
      type: dryer
```

The entities are named after the machine, so `Washer` gives you `sensor.washer_status`. Restart Home Assistant when you're done.

You should then see your machines in **Settings** > **Devices & services** > **LG Laundry**. Turn a machine on, and its status
changes to **Idle**:

<img src="images/servers/integration.webp" width="620" alt="The page of LG Laundry in Home Assistant, with the devices Dryer and Washer.">

If the status stays **Unknown** or most entities are missing, see
[Connected, but values are missing](troubleshooting.md#connected-but-values-are-missing).

## What's next

- [Add the cards to a dashboard](card.md#add-it-to-a-dashboard).
- [Show running cycles on your phone](phones.md), and get a notification when a load is done.
- [Look after your setup](maintenance.md) covers updates and what to do when something changes.
- [Options, entities, and states](reference.md) lists everything you can set or use in an automation.
