# LG Laundry (local) for Home Assistant

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a-coffee-ffdd00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/tylerfeldstein)
[![Donate with Bitcoin](https://img.shields.io/badge/Donate-Bitcoin-f7931a?logo=bitcoin&logoColor=white)](https://tylerfeldstein.us/?tip=1)
[![Hire me](https://img.shields.io/badge/hire-me-0a7ea4)](https://tylerfeldstein.us)

Your LG ThinQ washer and dryer report to Home Assistant over your own network, with no LG cloud and no LG account.
Status, time left, the course and every setting the panel shows become Home Assistant entities, updated as they
change. An animated card draws what each machine is doing.

<p align="center"><img src="docs/images/card.png" width="620" alt="The card for a washer that is washing and a dryer that is drying"></p>

- **Local push:** the appliances connect to Home Assistant over TLS; nothing leaves the house.
- **Nothing else to run:** the integration makes the certificates and serves the appliances itself. Or use your own
  Mosquitto and reverse proxy.
- **Everything the panel shows:**
  - status and phase (detecting, filling, washing, rinsing, spinning, drying, cooling, done…)
  - time remaining, finish time and progress
  - course, temperature, spin, soil level, dry level, Extra Rinse and rinses left, Delay Wash, cycle energy
  - options (TurboWash, Steam, Wrinkle Care…), child lock, error codes
- **A card** that animates each phase.
- **On your iPhone's Lock Screen,** a Live Activity with the finish time and the stages of the cycle, updated silently.

  <img src="docs/images/live-activity/washer-and-dryer-dark.png" width="390" alt="Live Activities of a washer that is rinsing and a dryer that is drying">
- **Monitoring only.** Starting or stopping a cycle isn't supported.

## Appliances

| Appliance | ThinQ model | Status |
|---|---|---|
| LG WM8900HBA front-load washer | `FATIU21019` (type 201) | Tested on the machine: every setting |
| LG dryer | `UDV_TI4441_US` (type 202) | Tested on the machine: every setting |
| 28 more washers, washer-dryers and dryers | [The list](docs/other-models.md#models-with-a-file) | From another project's captures; not tried on a machine by us |

Other ThinQ2 washers and dryers (the ones that set up through an `LGE_...` Wi-Fi network) use the same setup and messages,
but may order the bytes of their status differently. For those there is a [decoding tool](docs/other-models.md): it tells
you what to press on the machine, works out what each byte means, and Home Assistant shows the values at once. No code
needed. Or [open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml).

## Set it up

**[Start here: install and set up](docs/install.md).** A small web app on your own computer
takes you from nothing to a working dashboard, in about 15 minutes:

```bash
cd setup-tool
npx pnpm install
npx pnpm start
```

<img src="docs/images/setup-dns.jpg" width="820" alt="The setup in the browser: a washer that fills up, the six steps, and the choice of a DNS server">

It finds Home Assistant and signs you in, installs the integration, adds the DNS record (AdGuard Home and Pi-hole) or shows you
where it goes (UniFi, OPNsense, pfSense, OpenWrt, MikroTik, Technitium, Unbound, dnsmasq and others), puts each machine on your
Wi-Fi and adds it. It works with the built-in server, with your own reverse proxy and with your own broker, on one computer or
several, and checks every step the way a machine would.

You need Home Assistant 2026.7 or later, a DNS server you can add a record to (router, Pi-hole, AdGuard Home), and a computer
with Wi-Fi and [Node.js](https://nodejs.org) 22.18 or later. The setup is used on a Mac and tested on Linux; on Windows nobody
has tried it at a machine yet.

**The appliance stops working with the LG ThinQ app.** You can [go back](docs/install.md#going-back-to-the-lg-app) at any
time.

| Guide | For |
|---|---|
| [Install and set up](docs/install.md) | Everyone |
| [Set it up by hand](docs/by-hand.md) | You would rather edit files and use the terminal |
| [Troubleshooting](docs/troubleshooting.md) | Something doesn't work |
| [The card](docs/card.md) | Its options |
| [The iPhone's Live Activity](docs/iphone.md) | The cycle on the Lock Screen, and a notification when a load is done |
| [Options, entities and states](docs/reference.md) | Automations and dashboards of your own |
| [Other models](docs/other-models.md) | Your model isn't on the list |
| [Your own proxy or broker](docs/server-setup.md) | Port 443 is taken, or you want the appliances on your own Mosquitto |
| [The log](docs/logs.md) | Reading or posting it |

## How it works

After Wi-Fi setup, a ThinQ2 appliance always asks `https://common.lgthinq.com/route` where its servers are. A DNS record
on your network sends that name to Home Assistant, where the integration:
- answers with itself as the MQTT server;
- hands out its own CA and signs the appliance's client certificate;
- takes the appliance's MQTT connection, answers its registration, and decodes the status it streams
  ([docs/developers/protocol.md](docs/developers/protocol.md)).

## Repository

| Path | What |
|---|---|
| `custom_components/lg_laundry/` | The integration |
| `custom_components/lg_laundry/appliances/` | What the appliances say: the messages, and in `models/` one file per model with what its status bytes mean |
| `custom_components/lg_laundry/server/` | What takes the place of LG's cloud: certificates, HTTPS and MQTT |
| `custom_components/lg_laundry/frontend/` | The card and the machine drawings |
| `setup-tool/` | The setup in the browser, the same steps for the terminal, and the decoding tool (TypeScript, Node.js; Mac, Linux, Windows) |
| `docs/` | The guides above; `docs/developers/` has the protocol and the model files |
| `examples/` | `home-assistant/`: configuration, a dashboard, the "finished" notification. `own-servers/`: nginx, Caddy, Traefik and Mosquitto |
| `tests/` | `unit/` (`pip install pytest cryptography aiohttp && pytest tests/unit`), `end-to-end/` (a real Home Assistant in Docker), the `simulator/` both use, and `recordings/` of real cycles |
| `dev/` | `record.py` records an appliance's frames from your own broker; `show.py` decodes a recording, byte by byte; `states.html` shows the card in every state, `pictures.mjs` makes the still pictures from it |

## Donate

It's free, and it stays that way. My bank account is open source too: anyone can look, and there's not much to see. If this keeps your laundry out of LG's cloud, buy me a coffee, or toss a few sats my way. It keeps me fed, and it keeps me tinkering until someone hires me.

Better yet, hire me. My washer has steady work; I'd like some too. I taught my washer and dryer to talk to Home Assistant without LG's cloud for fun, so imagine what I'd do for a salary: [tylerfeldstein.us](https://tylerfeldstein.us).

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <a href="https://buymeacoffee.com/tylerfeldstein"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" height="50"></a><br>
      <b>By card</b><br>
      <sub>No account needed</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <a href="https://tylerfeldstein.us/?tip=1"><img src=".github/donate-bitcoin.svg" alt="Donate Bitcoin" height="50"></a><br>
      <b>With Bitcoin</b><br>
      <sub>Anonymous. Any wallet or exchange, Coinbase included</sub>
    </td>
  </tr>
</table>

## Credits and license

The status records were decoded from these appliances, guided by
[anszom/rethink](https://github.com/anszom/rethink). The model files for all
other appliances come from its per-model decoders; each names its source.
Released under the GNU General Public License v2, the same as rethink ([LICENSE](LICENSE)).

This project isn't affiliated with or endorsed by LG Electronics. LG and ThinQ are trademarks of LG Electronics.
Use it with your own appliances, at your own risk.
