# Troubleshooting

Start with the [setup app](install.md#start-the-app), and open the step that doesn't work. It tests your setup the way a machine
would use it, and tells you what to change. For example, this is what you see if the DNS record isn't used yet:

<img src="images/setup/dns-failed.webp" width="720" alt="The button Check the record. Below it, the first check failed, with four things to try.">

This page covers the same problems, and a few that the app can't see. Pick the part that fits:

- [The setup app doesn't start or gets stuck](#the-setup-app)
- [A check fails](#what-the-check-says)
- [The setup doesn't find the machine](#the-setup-doesnt-find-the-machine)
- [The machine never connects](#the-machine-never-connects)
- [It's connected, but values are missing](#connected-but-values-are-missing)
- [It worked before, and now it doesn't](#it-worked-before-and-now-it-doesnt)

## The setup app

| What you see | Try this |
|---|---|
| `npx` or `node` isn't found | Install [Node.js](https://nodejs.org), and open a new terminal. |
| `Unsupported engine`, `Unknown file extension ".ts"`, or a syntax error | Your Node.js is too old. `node --version` has to show 22.18 or later. |
| The page lost its connection to the setup | The program in the terminal was closed. Start it again and use the address it prints, because the address is different each time. |
| Your Home Assistant isn't in the list | Select **Another one**, and enter the address you use in the browser. The app can only find it in the same network, and often not if it runs in Docker. |
| You need to be an administrator | Sign in as a user with **Administrator** turned on in **Settings** > **People**. |
| The Marketplace or HACS isn't offered | Your Home Assistant doesn't have it. The Marketplace is part of Home Assistant 2026.11 and later. You can choose one of the other ways. |
| Your computer doesn't join the machine's Wi-Fi | Join it yourself with the name and password on the page. The setup continues once you're connected. |

## What the check says

You see these messages in the setup app, and also if you run the check in a terminal:

```bash
node setup-tool/src/setup.ts --check
```

| Message | What to do |
|---|---|
| `common.lgthinq.com has no address here` | Your DNS server doesn't have the record, or there's a typo in it. If the record is right, your router may block private addresses in DNS answers. Add `lgthinq.com` to the exceptions of its DNS rebind protection. |
| `common.lgthinq.com is ..., which isn't on your network` | Your computer got LG's own address. [Check that it works](dns.md#check-that-it-works) lists the usual reasons, such as a VPN or a second DNS server. |
| `has a TTL of 0` | [Give the record a lifetime](dns.md#give-the-record-a-lifetime). |
| `nothing usable answers on ..., port 443` | Check that LG Laundry is installed and Home Assistant was restarted. In Docker, [publish the port](docker.md). If the log has a line with `https_port_taken`, another program uses the port, and you need [your proxy](server-setup.md#port-443-is-taken) to pass the requests on. |
| `doesn't answer like lg_laundry`, or `answers 404` | Another web server or a proxy answers on port 443. [Set it up](server-setup.md#port-443-is-taken) to pass the requests on. |
| `answers 400` | Home Assistant doesn't trust your proxy yet. The app can [change that for you](server-setup.md#4-test-it). |
| `the certificate ... doesn't verify` | Your proxy uses a different certificate. Give it `server.crt` and `server.key`, which you can download in the third step of the setup app. |
| `the MQTT server ... can't be used` | Port 8886 can't be reached. In Docker, [publish it](docker.md). Otherwise, look for a firewall on the system that runs Home Assistant. |

The check runs on your computer. If your machines are on a different network, they may still be blocked when the check passes. See
[Machines on a separate network](separate-network.md).

## The setup doesn't find the machine

| What happens | Try this |
|---|---|
| The page doesn't find the machine | The Wi-Fi symbol on the display has to blink. Setup mode ends after a few minutes, so you may have to hold the button again. |
| You see the machine's network on your computer, but not on the page | Select **My machine isn't listed**, and choose the network yourself. |
| The password isn't accepted | [It depends on the network's name](#the-networks-of-lgs-machines). Upper and lower case matter. |
| You joined the network, but the setup keeps waiting | Your computer probably went back to your own Wi-Fi, because the machine's has no internet. Join it again. Unplug any network cable and turn off your VPN. |

### The networks of LG's machines

The setup app knows these names and enters the password for you. You only need them if you join the network yourself:

| Name of the network | Password |
|---|---|
| `LG_Smart_Dryer2_open`, `LG_Smart_Laundry2_open`, or another name without a number at the end | None |
| `LGE_Washer_1a2b`, `LG_Dishwasher_1a2b`, `LG_Smart_1a2b` | The last four characters, twice: `1a2b1a2b` |
| `LGE_AC-1a-2b-3c`, `LG_Smart_1a-2b-3c` | `lge12345` |
| `[LG_Dishwasher]1234`, with square brackets | `1111122222` |

The list is from [LG's own guide](https://www.lg.com/us/support/getting-started-with-lg-thinq), and the first row is also from real
machines.

## The machine never connects

The Wi-Fi symbol on the display tells you where to look first.

**If it keeps blinking,** the machine couldn't join your Wi-Fi. Check the name and the password, and that the network uses
2.4 GHz and WPA2. Then set the machine up again.

**If it's lit,** the machine is on your Wi-Fi and can't reach Home Assistant. It gets its DNS server from your router, and that can
be a different one than your computer uses. The log shows how far it gets. To see it, select **Copy the log** in the setup app and
paste it into a text file. The part of LG Laundry comes after the part of the setup. Without the setup app, go to **Settings** >
**Devices & services** > **LG Laundry**, open the three-dot menu, and select **Download diagnostics**.

When everything works, you'll find these events within a minute: `setup_route`, `setup_ca`, `setup_certificate`, `connected`, and
`registered`. With your own broker, there's no `connected`. If they stop somewhere, this is what it means:

| In the log | What to do |
|---|---|
| There's no `setup_route` | The machine didn't get to Home Assistant at all. Check the DNS server it uses and whether it can reach port 443. |
| `tls_failed` | The secure connection failed, and the text says why. A machine that was set up with another certificate authority has to be set up again. |
| `setup_ca` appears again and again, but no `connected` | The machine doesn't accept the certificate. If you use a proxy, check that it uses `server.crt`. If you made the certificate authority yourself, see [this fix](server-setup.md#if-you-made-your-ca-before-2026-12-23). |
| `setup_route`, but no `connected` | The machine can't reach MQTT on port 8886. If the setup said that the machine keeps its earlier registration, delete the machine in the LG ThinQ app and set it up again. |
| No `registered`, with your own broker | The [ACL of your broker](server-setup.md#3-limit-what-the-machines-can-use) probably refuses it. |
| `not_deployed` | The machine expects something this version doesn't know. [Please open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=problem.yml). |
| `not_started` | Another program uses the MQTT port. Choose a free one with [`mqtt_port`](reference.md#options), and set the machine up again. |
| `ca`, with "Using a corrected copy" | You don't have to do anything. A certificate authority made with an old version of this guide had a fault, and LG Laundry corrected it. |

## Connected, but values are missing

| What you see | What to do |
|---|---|
| There's no device in Home Assistant | The machine hasn't been added yet. Open the **Machines** step in the setup app, where it's shown as new. |
| The status is **Unknown**, or the card says **No report yet** | Turn the machine on. It only reports when something changes. After a restart of Home Assistant, this can take three minutes. |
| The card says **Not found** | The machine has a name other than Washer or Dryer. [Set the entity prefix](card.md#add-it-to-a-dashboard) in the settings of the card. |
| There are few entities, or their values are wrong | Your model may not be known yet, or have a code that isn't. Select **Check its codes** in the setup app to see and name them. [Add your model](other-models.md) explains it. |
| The log has `unknown_state` or `unknown_value` | Your model is known, but this value isn't. [Please report it](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=problem.yml), and say what the display showed. |
| The status is **Unavailable** | LG Laundry isn't running, or the machine was removed. If it couldn't start, there's an error in **Settings** > **Devices & services**. |

## It worked before, and now it doesn't

- If Home Assistant has a new address, correct the [DNS record](dns.md). Reserve the address in your router, so that it doesn't
  happen again.
- If you changed your Wi-Fi, or lost the folder `lg_laundry_ca`, [set up each machine again](maintenance.md#when-something-changes).
- If the values stopped changing, check that the Wi-Fi symbol on the machine is lit. Home Assistant keeps showing the last values,
  even if the machine is no longer connected.
- If only the card looks wrong after an update, reload the page.

## Ask for help

[Open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=problem.yml), and paste the log: in the setup
app, select **Copy the log**, which you'll find under **Options** and next to each error. If the problem is with the values of a
machine, add the diagnostics file too. Neither has your passwords, addresses, or the name of your Wi-Fi. [The log](logs.md) explains what the lines mean.
