# Install and set up

Follow the steps in order. Each one ends with what you should see before you go on. Plan about half an hour, and a few
minutes for each further appliance.

| Step | Where |
|---|---|
| [1. Install the integration](#1-install-the-integration) | Home Assistant |
| [2. DNS](#2-dns): one record that sends LG's server name to Home Assistant | Your router or DNS server |
| [3. Check it](#3-check-it) | A computer with Wi-Fi |
| [4. Put each appliance on your Wi-Fi](#4-put-each-appliance-on-your-wi-fi) | The same computer, next to the appliance |
| [5. Add it to Home Assistant](#5-add-it-to-home-assistant) | Home Assistant |
| [6. Add the card](#6-add-the-card) | Your dashboard |

## Before you start

- **A ThinQ washer or dryer** that is set up through a Wi-Fi network of its own, named `LGE_...`. Yours may be on
  [the list of models](other-models.md#models-with-a-file). If it isn't, it connects all the same, and a tool helps you
  work out what its values mean.
- **Home Assistant 2026.7 or later.**
- **A fixed IP address for Home Assistant.** Reserve the one it has now in your router's DHCP settings. Settings > System >
  Network shows it. This guide uses `192.168.1.20`: replace it with yours everywhere.
- **Port 443 free on that machine.** If you don't know, go on: step 3 tells you. If a reverse proxy has it, read
  [Port 443 is taken](server-setup.md#port-443-is-taken).
- **A DNS server where you can add a record:** your router, AdGuard Home, Pi-hole. Step 2 says what to do if you have none.
- **A computer with Wi-Fi** and [Node.js](https://nodejs.org) 22.18 or later. A Mac or Linux. Windows should work, but
  nobody has tried it.
- **Your Wi-Fi's name and password.** The appliances use 2.4 GHz only.

You don't need an MQTT broker or an LG account. If you have a Mosquitto, leave it as it is.

**The LG ThinQ app stops working with an appliance once you set it up here.**
[Going back](#going-back-to-the-lg-app) is possible at any time.

## 1. Install the integration

First the files, in one of three ways:

<details open>
<summary><b>Home Assistant 2026.11 or later: the Marketplace</b></summary>

1. Open **Settings > Marketplace**. The first time, it asks you to accept the risks of community software.
2. Select **Add from link** at the top right, and enter `https://github.com/tylerfeldstein/lg-laundry-local`. If you haven't
   connected GitHub yet, it asks you to do that first.

   <img src="images/marketplace-add.png" width="420" alt="The dialog Add from a GitHub link">
3. Open **LG Laundry (local)** and select **Install**.
4. It ends with *LG Laundry is configured in configuration.yaml*. That is not an error: the next part does it.

</details>

<details>
<summary><b>Home Assistant 2026.7 to 2026.10: HACS</b></summary>

1. Open [HACS](https://hacs.xyz) > the menu with three dots > **Custom repositories**.
2. Add `https://github.com/tylerfeldstein/lg-laundry-local` with the type *Integration*.
3. Find **LG Laundry (local)** and download it.

</details>

<details>
<summary><b>By hand</b></summary>

[Download this repository](https://github.com/tylerfeldstein/lg-laundry-local/archive/refs/heads/main.zip) and copy its folder
`custom_components/lg_laundry/` into `custom_components/` in Home Assistant's config folder, the one that holds
`configuration.yaml`. Make `custom_components/` if it isn't there.

</details>

Then turn it on. Open `configuration.yaml` (on Home Assistant OS, the *File editor* app does that) and add this line at the
end, without spaces before it:

```yaml
lg_laundry:
```

**Only if Home Assistant runs in Docker without host networking,** publish two more ports, `443:443` and `8886:8886`. In a
compose file:

```yaml
    ports:
      - "8123:8123"   # you have this one already
      - "443:443"
      - "8886:8886"
```

Restart Home Assistant: Settings > System > the power button at the top right.

**You should see** LG Laundry under Settings > Devices & services, without devices.

It has also made a folder `lg_laundry_ca` next to `configuration.yaml`. **Keep that folder.** It holds the certificates that
your appliances will trust; if it is lost, each one has to be set up again. `tls.key` in it is private: don't share it.

## 2. DNS

An LG appliance always asks for `common.lgthinq.com`. Add one record to your DNS server, so that on your network this name
leads to Home Assistant:

| Name | Address |
|---|---|
| `common.lgthinq.com` | `192.168.1.20` (your Home Assistant) |

Where that is:

| Your DNS server | Where |
|---|---|
| **AdGuard Home** | Filters > DNS rewrites > **Add DNS rewrite** |
| **Pi-hole** 6 | Settings > Local DNS Records |
| **UniFi** | Network 9.4: Settings > Policy Table > Create New Policy > DNS. Network 9.3: Settings > Policy Engine > DNS. The type is *Host (A)* |
| **OPNsense** | Services > Unbound DNS > Overrides, a host override: host `common`, domain `lgthinq.com` |
| **pfSense** | Services > DNS Resolver > Host Overrides: host `common`, domain `lgthinq.com` |
| **OpenWrt**, dnsmasq | A host name entry. Also set the TTL, below |
| **Another router** | Look for *local DNS*, *host names*, *static DNS* or *DNS override* |

In AdGuard Home it looks like this afterwards:

<img src="images/adguard-home.png" width="620" alt="AdGuard Home, DNS rewrites, with common.lgthinq.com leading to 192.168.1.20">

**Your router has nothing like it?** Many mesh systems and provider routers don't. Install the *AdGuard Home* app in Home
Assistant and add the record there. Then enter Home Assistant's address as the DNS server that your router hands out
(its DHCP or DNS settings), and reconnect your devices.

**dnsmasq and OpenWrt need a TTL.** They give local records a TTL of 0, and some LG modules ignore such an answer. In
dnsmasq's configuration add `local-ttl=300`. In OpenWrt, add `option local_ttl '300'` to the section `config dnsmasq` of
`/etc/config/dhcp`, and run `/etc/init.d/dnsmasq reload`. Step 3 tells you if yours has this problem.

**Do you have other LG appliances that should stay on LG's cloud?** This record sends them to Home Assistant too, and the
ThinQ app while your phone is on your Wi-Fi. After step 5, limit the record to the washer and dryer with the per-client
rules of your DNS server; AdGuard Home and Pi-hole have them.

## 3. Check it

On a computer in your home network:

1. Install [Node.js](https://nodejs.org).
2. [Download this repository](https://github.com/tylerfeldstein/lg-laundry-local/archive/refs/heads/main.zip) and extract it.
3. Open a terminal in the extracted folder, the one that contains `setup-tool`. On a Mac, right-click the folder >
   *New Terminal at Folder*. On Windows, right-click in the folder > *Open in Terminal*.
4. Run this. It has to print `v22.18` or higher:

   ```bash
   node --version
   ```
5. Run the check. It does what an appliance will do, and changes nothing:

   ```bash
   node setup-tool/src/setup.ts --check
   ```

**You should see** four lines with `ok`:

```
ok   common.lgthinq.com is 192.168.1.20 (TTL 300)
ok   https://common.lgthinq.com/route answers: MQTT server ssl://common.lgthinq.com:8886
ok   the CA is valid, and the HTTPS certificate verifies against it
ok   common.lgthinq.com:8886 accepts an appliance's MQTT connection
```

If it says `Not done`, the text after it is the reason. An appliance would fail at the same point, so fix that first:
[Troubleshooting, the check](troubleshooting.md#the-check-in-step-3).

## 4. Put each appliance on your Wi-Fi

Take the computer to the appliance. The appliance opens a Wi-Fi network of its own for the setup, and the computer has to
join it for a minute.

1. Start the tool:

   ```bash
   node setup-tool/src/setup.ts
   ```

   It runs the check again, then asks for your Wi-Fi's name and password. The password stays hidden while you type.
2. When it says `Now put the appliance in Wi-Fi setup mode`: turn the appliance on, without starting a cycle. Hold the
   button with the Wi-Fi symbol for about 3 seconds, until the Wi-Fi icon on the display blinks. The symbol is often in
   small print below a button that has another job, such as Remote Start. The owner's manual has it under
   *Smart functions*.
3. On the computer, join the Wi-Fi network `LGE_<model>_<xxxx>`. **The password is the last four characters of that name,
   twice:** for `LGE_Washer_1a2b` it is `1a2b1a2b`. Ignore a warning that this network has no internet.
4. The tool notices by itself and does the rest. It ends with the lines for step 5. Keep them.
5. Put the computer back on your own Wi-Fi. On a Mac the tool usually does it for you.

**You should see** the Wi-Fi icon on the appliance stop blinking and stay lit, within a minute or two. It has then reached
Home Assistant.

If it keeps blinking: [Troubleshooting, the appliance](troubleshooting.md#the-appliance-never-connects). Run the tool again
for the next appliance.

## 5. Add it to Home Assistant

Add the lines that the tool printed to `configuration.yaml`. They are also in Home Assistant, under **Notifications** in the
sidebar:

<img src="images/new-appliance.png" width="420" alt="The notification about a new dryer, with the lines to add">

There must be only one `lg_laundry:` and one `appliances:` in the file. For a second appliance, add only its three lines.
With both, it looks like this:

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

The name becomes the start of the entity names: `Washer` gives `sensor.washer_status`. Restart Home Assistant.

**You should see** each appliance under Settings > Devices & services > LG Laundry. Turn the machine on: its status changes
to *Idle*.

<img src="images/integration.png" width="620" alt="The page LG Laundry (local) with the devices Dryer and Washer">

If most entities are missing or the status stays *Unknown*, your model may not be known yet:
[Troubleshooting, the values](troubleshooting.md#connected-but-values-are-missing).

## 6. Add the card

Edit a dashboard, add a card (the **+** in a section), open the tab **By card** and search for **Laundry machine**. Then
choose washer or dryer.

<img src="images/card.png" width="620" alt="The card for a washer that is washing and a dryer that is drying">

[card.md](card.md) has the card's options. [iphone.md](iphone.md) puts the running cycle on your iPhone's Lock Screen, and
notifies you when a load is done.
[reference.md](reference.md) lists every entity and option.

## Updating

Update under Settings > Updates (or in HACS, or copy the folder again), and restart Home Assistant. Appliances that work
don't have to be set up again, and your configuration stays valid:

- **If you set it up with your own Mosquitto and proxy,** keep `mqtt_server` and both of them. To change to the built-in
  server, remove `mqtt_server`, point the DNS record at Home Assistant and set each appliance up again.
- **If your CA is in `/etc/lg-laundry-ca`,** the default before version 1.1.0, it is still used from there.
- **If you copied the card into `config/www/laundry/`,** remove that copy ([card.md](card.md#install)).
- **If you use the automation *Laundry Live Activity*** from before 1.5.0, replace it
  ([iphone.md](iphone.md#coming-from-the-automation-of-14-or-earlier)).

## When to set an appliance up again

Do step 4 again after you change your Wi-Fi's name or password, after a reset of the appliance, or if the folder
`lg_laundry_ca` was lost. The entities and their history stay. Otherwise leave a working appliance alone: the setup clears
its registration.

## Going back to the LG app

1. Remove the DNS record.
2. Add the appliance in the LG ThinQ app again, as a new one. The app tells you how to put it in setup mode.
3. Remove its lines from `configuration.yaml` and restart Home Assistant.

To remove everything, also take out `lg_laundry:`, restart, and uninstall the integration.

## Troubleshooting

See [troubleshooting.md](troubleshooting.md).
