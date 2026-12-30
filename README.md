# LG Laundry (local) for Home Assistant

<a href="https://tylerfeldstein.us/?tip=1" target="_blank" rel="noopener"><img src="https://img.shields.io/badge/Donate-Bitcoin%20%C2%B7%20Lightning%20%C2%B7%20Ethereum%20%C2%B7%20Zcash%20%C2%B7%20Monero-f7931a?logo=bitcoin&amp;logoColor=white" alt="Donate with Bitcoin, Lightning, Ethereum, Zcash or Monero"></a>
<a href="https://buymeacoffee.com/tylerfeldstein" target="_blank" rel="noopener"><img src="https://img.shields.io/badge/Buy%20me%20a-coffee-ffdd00?logo=buymeacoffee&amp;logoColor=black" alt="Buy me a coffee"></a>
[![Hire me](https://img.shields.io/badge/hire-me-0a7ea4)](https://tylerfeldstein.us)

See what your LG ThinQ washer and dryer are doing in Home Assistant, without LG's cloud or an LG account. The machines connect
straight to your Home Assistant, so you get the status, the time that's left, the course, and every setting on the display as soon as
they change.

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/images/card.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/cards-moving-dark.webp">
    <img src="docs/images/cards-moving.webp" width="820" alt="The cards of a washer and a dryer in Home Assistant, going through a cycle. The washer washes, rinses, and spins, the dryer dries and cools, and then both are done.">
  </picture>
</p>

You can only watch the machines. Starting or stopping a cycle isn't supported.

> [!IMPORTANT]
> A machine can only report to one place, so it stops working with the LG ThinQ app once you set it up here. You can
> [go back to the app](docs/maintenance.md#go-back-to-the-lg-app) at any time.

## What you get

### Cards for your dashboard

The cards show your machines in 3D, and they move the way the real ones do. The clothes tumble with the drum, the water rises and
drains, and the light around the window fills as the cycle goes on. You also see the course, its settings, and the time that's left.
[The laundry card](docs/card.md) tells you how to add one and change how it looks.

### Your laundry on your phone

If you turn it on in the setup, a running cycle appears on your phone, and you can see how far the load is without opening an app. On an
iPhone it's on the Lock Screen and in the Dynamic Island, with a countdown and the time it will be done:

<table>
  <tr>
    <td><img src="docs/images/live-activity/washer-running.png" width="390" alt="The washer has 41:59 left and is done at 6:42 PM. The bar is blue."></td>
    <td><img src="docs/images/live-activity/dryer-running.png" width="390" alt="The dryer has 1:34:59 left and is done at 7:35 PM. The bar is amber."></td>
  </tr>
  <tr>
    <td><img src="docs/images/live-activity/washer-paused.png" width="390" alt="The washer is paused, with 42 minutes left. The bar is gray."></td>
    <td><img src="docs/images/live-activity/washer-done.png" width="390" alt="The washer is done. It finished at 6:42 PM, and the bar is green."></td>
  </tr>
</table>

On Android the bar also has the stages, each in its own color, and the small washer or dryer shows where the cycle is now:

<table>
  <tr>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/live-update/washer-rinsing.dark.webp"><img src="docs/images/live-update/washer-rinsing.webp" width="390" alt="Washer: rinsing, done at 2:36 PM. The bar has a blue, a teal and a violet part, and the marker is in the teal one."></picture></td>
    <td><picture><source media="(prefers-color-scheme: dark)" srcset="docs/images/live-update/dryer-drying.dark.webp"><img src="docs/images/live-update/dryer-drying.webp" width="390" alt="Dryer: drying, done at 2:34 PM. The bar has a long orange part and a short blue one."></picture></td>
  </tr>
</table>

This needs the free Home Assistant app. If you'd like a notification with a picture when a load is done, there's an automation you can
copy. Both are in [Your laundry on your phone](docs/phones.md).

### Everything on the display, for your automations

Each setting on the machine's display is an entity in Home Assistant: the status, the finish time, the course, the temperature, the
spin speed, the options that are on, error codes, and more. You could turn on a light when the dryer is done, or get a reminder to
run Tub Clean. [Options, entities, and states](docs/reference.md) has the whole list.

### An app that does the setup with you

You don't have to edit configuration files. A small web app finds your Home Assistant, installs the integration, connects your
machines, and tests every step.

<img src="docs/images/setup/window.webp" width="820" alt="The setup app. The washer and the six steps are on the left, and the current step, adding the DNS record, is on the right.">

### A way to add a model it doesn't know

If your washer reports something that LG Laundry doesn't know yet, the setup app shows you the code. You type in what the machine's
display says, and Home Assistant uses that name from then on. It can also work out a whole new model with you, one button at a time,
and make a file that you can offer to everyone else with the same machine. [Add your model](docs/other-models.md) shows how.

<img src="docs/images/setup/codes-name.webp" width="720" alt="The page for the codes of a washer. The course on the dial has the code 0x7B and no name yet, and while someone types its name, the page suggests known ones.">

## Set it up

The setup app runs on your computer and takes about 15 minutes. It also helps you with the DNS record, puts your machines on your Wi-Fi,
and can make a dashboard page for them. After each step, it tests the result the way a machine would use it.

**[Set up your washer and dryer](docs/install.md)** shows every step with pictures. You need Home Assistant 2026.7 or later, a
computer with Wi-Fi and [Node.js](https://nodejs.org) 22.18 or later, and access to your router or DNS server. If you've done this
kind of thing before, download the project and run:

```bash
cd setup-tool
npx pnpm install
npx pnpm start
```

It works in many kinds of homes: with Home Assistant OS or Docker, with AdGuard Home, Pi-hole, or the DNS server in your router, and
with everything on one system or spread over several. You don't need any other software, but if you already have a reverse proxy or your
own Mosquitto, you can use those. [Find the setup that fits your home](docs/homes.md) helps if you aren't sure.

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
| [Keep your machines off the internet](docs/no-internet.md) | Making sure that nothing gets out to LG |
| [The laundry card](docs/card.md) | Adding the cards to a dashboard, and changing how they look |
| [Your laundry on your phone](docs/phones.md) | Following a cycle on your phone |
| [Look after your setup](docs/maintenance.md) | Updates, changes in your home, and going back to LG |
| [Troubleshooting](docs/troubleshooting.md) | When something doesn't work |

[All guides](docs/README.md) has the rest, including the setup by hand and the list of entities.

## How it works

A ThinQ machine always asks `common.lgthinq.com` where to send its status. With one DNS record in your own network, that name leads to
Home Assistant instead of LG:

<img src="docs/images/setup/diagram-after.webp" width="820" alt="The washer and dryer ask your DNS server where common.lgthinq.com is, ask Home Assistant on port 443 for the broker, and send their status to it on port 8886. Nothing goes to LG's cloud.">

The record changes where the machines send their status, but it doesn't take them off the internet. If you want to be sure that they
never talk to LG, either give them no default route, or block all of LG's domains in your DNS server.
[Keep your machines off the internet](docs/no-internet.md) shows you how.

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
| `dev/` | `record.py` records an appliance's frames from your own broker; `show.py` decodes a recording, byte by byte; `states.html` shows the card in every state, `pictures.mjs` makes the still pictures from it, `moving.mjs` the moving one above, and `screenshots.mjs` takes the pictures of the setup app for the guides |

## Contributing

Problems, files for other machines, and code are all welcome. [Contributing](CONTRIBUTING.md) shows how, and everybody who takes part
follows the [Code of Conduct](CODE_OF_CONDUCT.md). [Accessibility](ACCESSIBILITY.md) says what there is for screen readers and
keyboards. If you've found a security problem, please [report it privately](SECURITY.md) and not in an issue.

## Donate

It's free, and it stays that way. My bank account is open source too: anyone can look, and there's not much to see. If this keeps your laundry out of LG's cloud, toss a few sats my way. It keeps me fed, and it keeps me tinkering until someone hires me.

Better yet, hire me. My washer has steady work; I'd like some too. I taught my washer and dryer to talk to Home Assistant without LG's cloud for fun, so imagine what I'd do for a salary: [tylerfeldstein.us](https://tylerfeldstein.us).

<table>
  <tbody>
  <tr>
    <td align="center" width="33%">
      <a href="https://tylerfeldstein.us/?tip=bitcoin"><picture>
        <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/bitcoin.png">
        <img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/bitcoin.webp" width="130" alt="A gold Bitcoin that turns">
      </picture></a><br>
      <a href="https://tylerfeldstein.us/?tip=bitcoin"><img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/bitcoin-button.png" width="130" alt="Donate Bitcoin"></a><br>
      <sub>On-chain</sub>
    </td>
    <td align="center" width="33%">
      <a href="https://tylerfeldstein.us/?tip=lightning"><picture>
        <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/lightning.png">
        <img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/lightning.webp" width="130" alt="A violet and gold Lightning coin that turns">
      </picture></a><br>
      <a href="https://tylerfeldstein.us/?tip=lightning"><img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/lightning-button.png" width="130" alt="Donate Lightning"></a><br>
      <sub>Instant</sub>
    </td>
    <td align="center" width="33%">
      <a href="https://tylerfeldstein.us/?tip=ethereum"><picture>
        <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/ethereum.png">
        <img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/ethereum.webp" width="130" alt="A blue and silver Ethereum coin that turns">
      </picture></a><br>
      <a href="https://tylerfeldstein.us/?tip=ethereum"><img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/ethereum-button.png" width="130" alt="Donate Ethereum"></a><br>
      <sub>On-chain</sub>
    </td>
  </tr>
  </tbody>
  <tbody>
  <tr>
    <td align="center" width="33%">
      <a href="https://tylerfeldstein.us/?tip=zcash"><picture>
        <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/zcash.png">
        <img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/zcash.webp" width="130" alt="A black and gold Zcash coin that turns">
      </picture></a><br>
      <a href="https://tylerfeldstein.us/?tip=zcash"><img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/zcash-button.png" width="130" alt="Donate Zcash"></a><br>
      <sub>Shielded</sub>
    </td>
    <td align="center" width="33%">
      <a href="https://tylerfeldstein.us/?tip=monero"><picture>
        <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/monero.png">
        <img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/monero.webp" width="130" alt="A copper and silver Monero coin that turns">
      </picture></a><br>
      <a href="https://tylerfeldstein.us/?tip=monero"><img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/monero-button.png" width="130" alt="Donate Monero"></a><br>
      <sub>Private</sub>
    </td>
    <td align="center" width="33%">
      <a href="https://buymeacoffee.com/tylerfeldstein"><picture>
        <source media="(prefers-reduced-motion: reduce)" srcset="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/latte.png">
        <img src="https://raw.githubusercontent.com/tylerfeldstein/tylerfeldstein/main/images/donate/latte.webp" width="130" alt="A latte in a double-walled glass that turns">
      </picture></a><br>
      <a href="https://buymeacoffee.com/tylerfeldstein"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" width="130" alt="Buy me a coffee"></a><br>
      <sub>Card</sub>
    </td>
  </tr>
  <tr>
    <td align="center" colspan="3">Pick a coin to get its payment details and QR code.</td>
  </tr>
  </tbody>
</table>

## Credits and license

The status records were decoded from these appliances, guided by
[anszom/rethink](https://github.com/anszom/rethink). The model files for all
other appliances come from its per-model decoders; each names its source.
Released under the GNU General Public License v2, the same as rethink ([LICENSE](LICENSE)).

This project isn't affiliated with or endorsed by LG Electronics. LG and ThinQ are trademarks of LG Electronics.
Use it with your own appliances, at your own risk.
