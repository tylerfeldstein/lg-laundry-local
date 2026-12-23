# Install and set up

The setup is a small web app. It runs on your own computer, opens in your browser, and takes you from nothing to a washer
and dryer in Home Assistant. It does what it can by itself, shows you the rest, and checks each step before the next one.

Plan about 15 minutes, and a few more for each further machine.

<img src="images/setup-dns.jpg" width="820" alt="The setup in the browser: a washer that fills up, the six steps, and the choice of a DNS server">

## What you need

- **A ThinQ washer or dryer** that makes a Wi-Fi network of its own for its setup, named `LGE_...`. Yours may be on
  [the list of models](other-models.md#models-with-a-file). If it isn't, it connects all the same, and a tool helps you work
  out what its values mean.
- **Home Assistant 2026.7 or later,** and a user there who is an administrator. It needs an address that stays the same:
  reserve the one it has in your router's DHCP settings.
- **A way to add a DNS record,** in your router or in a DNS server such as AdGuard Home or Pi-hole. The setup knows ten
  kinds, and what to do if you have none of them.
- **Ports 443 and 8886** free on the computer that runs Home Assistant. If a reverse proxy has 443, that works too.
- **A computer with Wi-Fi,** which you can take to the machine, with [Node.js](https://nodejs.org) 22.18 or later. It is
  used on a Mac and tested on Linux. On Windows nobody has tried it at a machine yet.
- **Your Wi-Fi's password.** The machines use 2.4 GHz only.

You don't need an LG account or an MQTT broker. DNS server, proxy, broker and Home Assistant can be on one computer or on
four: the setup asks where each one is.

**The LG ThinQ app stops working with a machine once you set it up here.** [Going back](#going-back-to-the-lg-app) is
possible at any time.

## Start the setup

1. Install [Node.js](https://nodejs.org).
2. [Download this repository](https://github.com/tylerfeldstein/lg-laundry-local/archive/refs/heads/main.zip) and extract it.
3. Open a terminal in its folder `setup-tool`. On a Mac, right-click the folder > *New Terminal at Folder*. On Windows,
   right-click in the folder > *Open in Terminal*.
4. Get what it is made of. This is needed once:

   ```bash
   npx pnpm install
   ```
5. Start it:

   ```bash
   npx pnpm start
   ```

Your browser opens by itself. If it doesn't, open the address in the terminal. If you have [pnpm](https://pnpm.io), leave
out `npx`. To stop the setup, press Ctrl+C in the terminal.

Only this computer can open the page. Passwords go straight to where they are used, and are never saved.

## The six steps

| Step | What you do | What the setup does |
|---|---|---|
| **1. Home Assistant** | Choose yours and sign in | Finds it on your network. You sign in on Home Assistant's own page |
| **2. LG Laundry** | Choose how it gets installed: Marketplace, HACS, the configuration folder, or you copy it | Installs it, restarts Home Assistant and turns it on |
| **3. Connection** | Say what the machines connect to: Home Assistant itself, your reverse proxy, or your own broker | Saves it, gives you the settings for a proxy or broker, and connects the way a machine does |
| **4. DNS** | Say what handles DNS in your network | Adds the record in AdGuard Home and Pi-hole. For the others it shows where, then checks it |
| **5. Machines** | Hold the Wi-Fi button on the machine, and give it a name afterwards | Joins the machine's Wi-Fi, gives it yours, comes back, and waits until it reports |
| **6. Finish** | Say whether you want a page with the machines, and running cycles on your iPhone's Lock Screen | Makes them, and can play a made-up cycle on your phone |

You can go back to any step that is done, and change it or do it again. **Guide** at the top explains how all of it works,
with diagrams for each kind of home.

At the machine, this is what to look for. The symbol is often in small print below a button with another job, such as
Remote Start:

<img src="images/setup-machines.jpg" width="820" alt="The step at the machine: hold the button with the Wi-Fi symbol for 3 seconds, until the symbol on the display blinks">

**If a step doesn't work,** the setup says why and what to do, and [Troubleshooting](troubleshooting.md) has more.

## Afterwards

<img src="images/setup-finish.jpg" width="820" alt="The last step: the washer is connected, the page Laundry is there, and cycles are on the Lock Screen">

You can close the setup. Home Assistant and the machines don't need it.

- The machines are under Settings > Devices & services > LG Laundry. Turn one on, and its status changes to *Idle*.
- [The card](card.md) goes on any dashboard. [reference.md](reference.md) lists every entity and option.
- **Keep the folder `lg_laundry_ca`** next to `configuration.yaml`. It holds the certificates that your machines trust; if it
  is lost, each one has to be set up again. `tls.key` in it is private: don't share it.
- **Other LG appliances?** The DNS record sends them to Home Assistant too, and the ThinQ app while your phone is on your
  Wi-Fi. If they should stay on LG's cloud, limit the record to the washer and dryer with the per-client rules of your DNS
  server; AdGuard Home and Pi-hole have them.

If you would rather edit files and use the terminal: [Set it up by hand](by-hand.md).

## Updating

Update under Settings > Updates (or in HACS, or with **Install it again** in step 2 of the setup), and restart Home
Assistant. Machines that work don't have to be set up again, and your configuration stays valid:

- **If you set it up with your own Mosquitto and proxy,** keep `mqtt_server` and both of them. To change to the built-in
  server, remove `mqtt_server`, point the DNS record at Home Assistant and set each machine up again.
- **If your CA is in `/etc/lg-laundry-ca`,** the default before version 1.1.0, it is still used from there.
- **If you copied the card into `config/www/laundry/`,** remove that copy ([card.md](card.md#install)).
- **If you use the automation *Laundry Live Activity*** from before 1.1.0, replace it
  ([iphone.md](iphone.md#coming-from-the-automation-of-version-10)).

## When to set a machine up again

Do step 5 again after you change your Wi-Fi's name or password, after a reset of the machine, or if the folder
`lg_laundry_ca` was lost. The entities and their history stay. Otherwise leave a working machine alone: the setup clears its
registration.

## Going back to the LG app

1. Remove the DNS record.
2. Add the machine in the LG ThinQ app again, as a new one. The app tells you how to put it in setup mode.
3. Remove it in step 5 of the setup, or its lines from `configuration.yaml`.

To remove everything, delete LG Laundry under Settings > Devices & services, or take `lg_laundry:` out of
`configuration.yaml` and restart. Then uninstall the integration.
