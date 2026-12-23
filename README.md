# LG Laundry (local) for Home Assistant

<a href="https://buymeacoffee.com/tylerfeldstein" target="_blank" rel="noopener"><img src="https://img.shields.io/badge/Buy%20me%20a-coffee-ffdd00?logo=buymeacoffee&amp;logoColor=black" alt="Buy me a coffee"></a>
<a href="https://tylerfeldstein.us/?tip=1" target="_blank" rel="noopener"><img src="https://img.shields.io/badge/Donate-Bitcoin-f7931a?logo=bitcoin&amp;logoColor=white" alt="Donate with Bitcoin"></a>
[![Hire me](https://img.shields.io/badge/hire-me-0a7ea4)](https://tylerfeldstein.us)

See what your LG ThinQ washer and dryer are doing in Home Assistant, without LG's cloud or an LG account. The machines connect
straight to your Home Assistant, so you get the status, the time that's left, the course, and every setting on the display as soon as
they change.

<p align="center"><img src="docs/images/card.png" width="620" alt="Two cards in Home Assistant. The washer is washing and has 56 minutes left, and the dryer is drying and has 34 minutes left."></p>

- **A card for your dashboard** shows the machine in 3D and moves the way the real one does.
- **The Lock Screen of your iOS devices** can show a running cycle with its finish time and stages.
- **Entities for everything on the display** let you build your own automations and dashboards.
- **You don't need any other software.** If you already have a reverse proxy or your own Mosquitto, you can use those.

You can only watch the machines. Starting or stopping a cycle isn't supported.

> [!IMPORTANT]
> A machine can only report to one place, so it stops working with the LG ThinQ app once you set it up here. You can
> [go back to the app](docs/maintenance.md#go-back-to-the-lg-app) at any time.

## Set it up

A small web app on your computer takes you through the whole setup in about 15 minutes. It finds your Home Assistant, installs the
integration, helps you with the DNS record, connects your machines to your Wi-Fi, and makes a dashboard. After each step, it tests the
result the way a machine would use it.

<img src="docs/images/setup/window.webp" width="820" alt="The setup app. The washer and the six steps are on the left, and the current step, adding the DNS record, is on the right.">

**[Set up your washer and dryer](docs/install.md)** shows every step with pictures. You need Home Assistant 2026.7 or later, a
computer with Wi-Fi and [Node.js](https://nodejs.org) 22.18 or later, and access to your router or DNS server. If you've done this
kind of thing before, download the project and run:

```bash
cd setup-tool
npx pnpm install
npx pnpm start
```

It works in many kinds of homes: with Home Assistant OS or Docker, with AdGuard Home, Pi-hole, or the DNS server in your router, and
with everything on one system or spread over several. [Find the setup that fits your home](docs/homes.md) helps if you aren't sure.

## Does it work with my machine?

| Machine | ThinQ model | Tested |
|---|---|---|
| LG WM8900HBA front-load washer | `FATIU21019` | On the machine, with every setting |
| LG 27-inch dryer | `UDV_TI4441_US` | On the machine, with every setting |
| 28 more washers, washer-dryers, and dryers | [See the list](docs/other-models.md#models-with-a-file) | With recordings from another project, but not on a machine |

Other machines use the same setup if they open a Wi-Fi network that starts with `LG`. Their values may not be known yet, but there's
a tool that [works them out with you](docs/other-models.md), and you don't have to write any code.

## Guides

| Guide | What it's for |
|---|---|
| [Set up your washer and dryer](docs/install.md) | The whole setup, with a picture of every step |
| [Find the setup that fits your home](docs/homes.md) | Docker, a reverse proxy, your own broker, or a separate network |
| [Add the DNS record](docs/dns.md) | Instructions for each router and DNS server |
| [The laundry card](docs/card.md) | Adding the cards to a dashboard, and changing how they look |
| [Lock Screen and notifications](docs/iphone.md) | Following a cycle on your phone |
| [Look after your setup](docs/maintenance.md) | Updates, changes in your home, and going back to LG |
| [Troubleshooting](docs/troubleshooting.md) | When something doesn't work |

[All guides](docs/README.md) has the rest, including the setup by hand and the list of entities.

## How it works

A ThinQ machine always asks `common.lgthinq.com` where to send its status. With one DNS record in your own network, that name leads to
Home Assistant instead of LG:

<img src="docs/images/setup/diagram-after.webp" width="820" alt="The washer and dryer ask your DNS server where common.lgthinq.com is, ask Home Assistant on port 443 for the broker, and send their status to it on port 8886. Nothing goes to LG's cloud.">

[How it works](docs/how-it-works.md) explains this in more detail, along with what it means for your security.

## Repository

| Path | What |
|---|---|
| `custom_components/lg_laundry/` | The integration |
| `custom_components/lg_laundry/appliances/` | What the machines say: the messages, and in `models/` one file per model with what its status bytes mean |
| `custom_components/lg_laundry/server/` | What takes the place of LG's cloud: certificates, HTTPS and MQTT |
| `custom_components/lg_laundry/frontend/` | The card and the machine drawings |
| `setup-tool/` | The setup app, the same steps for the terminal, and the decoding tool (TypeScript, Node.js; Mac, Linux, Windows) |
| `docs/` | The guides above; `docs/developers/` has the protocol and the model files |
| `examples/` | `home-assistant/`: configuration, a dashboard, the "finished" notification. `own-servers/`: nginx, Caddy, Traefik and Mosquitto |
| `tests/` | `unit/` (`pip install pytest cryptography aiohttp && pytest tests/unit`), `end-to-end/` (a real Home Assistant in Docker), the `simulator/` both use, and `recordings/` of real cycles |
| `dev/` | `record.py` records an appliance's frames from your own broker; `show.py` decodes a recording, byte by byte; `states.html` shows the card in every state, `pictures.mjs` makes the still pictures from it, and `screenshots.mjs` takes the pictures of the setup app for the guides |

## Donate

It's free, and it stays that way. My bank account is open source too: anyone can look, and there's not much to see. If this keeps your laundry out of LG's cloud, buy me a coffee, or toss a few sats my way. It keeps me fed, and it keeps me tinkering until someone hires me.

Better yet, hire me. My washer has steady work; I'd like some too. I taught my washer and dryer to talk to Home Assistant without LG's cloud for fun, so imagine what I'd do for a salary: [tylerfeldstein.us](https://tylerfeldstein.us).

<table>
  <tr>
    <td align="center" valign="top" width="50%">
      <a href="https://buymeacoffee.com/tylerfeldstein" target="_blank" rel="noopener"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" alt="Buy me a coffee" height="50"></a><br>
      <b>By card</b><br>
      <sub>No account needed</sub>
    </td>
    <td align="center" valign="top" width="50%">
      <a href="https://tylerfeldstein.us/?tip=1" target="_blank" rel="noopener"><img src=".github/donate-bitcoin.svg" alt="Donate Bitcoin" height="50"></a><br>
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
