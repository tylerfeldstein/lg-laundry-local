# LG Laundry (local) for Home Assistant

[![Buy me a coffee](https://img.shields.io/badge/Buy%20me%20a-coffee-ffdd00?logo=buymeacoffee&logoColor=black)](https://buymeacoffee.com/tylerfeldstein)
[![Donate with Bitcoin](https://img.shields.io/badge/Donate-Bitcoin-f7931a?logo=bitcoin&logoColor=white)](https://donate.tylerfeldstein.us)
[![Hire me](https://img.shields.io/badge/hire-me-0a7ea4)](https://tylerfeldstein.us)

Your LG ThinQ washer and dryer report to Home Assistant over your own network, with no LG cloud and no LG account.
Status, time left, the course and every setting the panel shows become Home Assistant entities, updated as they
change. An animated card draws what each machine is doing.

<p align="center"><img src="www/laundry/washer.png" width="200" alt="Washer"> <img src="www/laundry/dryer.png" width="200" alt="Dryer"></p>

- **Local push:** the appliances connect to your Mosquitto broker over TLS; nothing leaves the house.
- **Everything the panel shows:**
  - status and phase (detecting, filling, washing, rinsing, spinning, drying, cooling, done…)
  - time remaining, finish time and progress
  - course, temperature, spin, soil level, dry level, Extra Rinse and rinses left, Delay Wash, cycle energy
  - options (TurboWash, Steam, Wrinkle Care…), child lock, error codes
- **A card** that animates each phase. It comes with an example automation for an iPhone Live Activity and a single
  "finished" alert.
- **Monitoring only.** Starting or stopping a cycle isn't supported.

## Tested appliances

| Appliance | ThinQ model | Status |
|---|---|---|
| LG WM8900HBA front-load washer | `FATIU21019` (type 201) | Every setting decoded; Normal, Towels, Spin Only cycles checked |
| LG dryer | `UDV_TI4441_US` (type 202) | Every setting decoded |

Other ThinQ2 washers and dryers (the ones that set up through an `LGE_…` Wi-Fi network) use the same setup and MQTT
protocol, but may lay out their status record differently. If yours shows `unknown`, see
[Mapping a new model or code](docs/protocol.md#mapping-a-new-model-or-code). Recordings from other models are welcome.

## How it works

After Wi-Fi setup, a ThinQ2 appliance always asks `https://common.lgthinq.com/route` where its servers are. A DNS
record on your network sends that name to your own reverse proxy and on to this integration. The integration:
- answers with your MQTT broker;
- hands out your own CA;
- signs the appliance's client certificate.

The appliance then connects to Mosquitto, registers, and streams status frames, which the integration decodes
([docs/protocol.md](docs/protocol.md)).

**The appliance stops working with the LG ThinQ app.** To go back, reset its Wi-Fi and add it in the app again.

## Setting it up

You need:
- Home Assistant 2026.7+ with the MQTT integration;
- a Mosquitto broker you can configure;
- a DNS server you control (router, Pi-hole, AdGuard Home);
- a way to serve HTTPS on port 443 (for example the NGINX SSL proxy add-on);
- a Mac with Wi-Fi for the one-time appliance setup.

1. **[Server setup](docs/server-setup.md):** make a CA and two certificates, then add the DNS records, the reverse
   proxy and Mosquitto's TLS listener.
2. **[Install and configure](docs/install.md)** the integration.
3. **[Put each appliance on your Wi-Fi](setup-tool/README.md)** with the setup tool, and add its uuid to the config.
4. **[Add the card](docs/card.md)**, and optionally the Live Activity and "finished" alert.

## Repository

| Path | What |
|---|---|
| `custom_components/lg_laundry/` | The integration. `protocol.py` is the decoder, with no Home Assistant imports. |
| `www/laundry/` | The card (`laundry-machine-card.js`) and the machine drawings (SVG, and PNG for notifications) |
| `setup-tool/` | The Wi-Fi setup CLI (TypeScript, Bun, macOS) |
| `docs/` | Server setup, install, card, protocol notes |
| `examples/` | `configuration.yaml`, a dashboard view, the Live Activity automation, nginx and Mosquitto snippets |
| `tools/` | `record.py` (record an appliance's frames from MQTT) and `show.py` (decode a recording, byte by byte) |
| `tests/` | Decoder tests against recorded cycles (`pip install pytest && pytest`) |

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
      <a href="https://donate.tylerfeldstein.us"><img src=".github/donate-bitcoin.svg" alt="Donate Bitcoin" height="50"></a><br>
      <b>With Bitcoin</b><br>
      <sub>Anonymous. Any wallet or exchange, Coinbase included</sub>
    </td>
  </tr>
</table>

## Credits and license

The status records were decoded from these appliances, guided by
[anszom/rethink](https://github.com/anszom/rethink). Its per-model decoders (WM4000HWA, RV13 dryers) share many of
these offsets and codes, which are credited inline in `protocol.py` and [docs/protocol.md](docs/protocol.md).
Released under the GNU General Public License v2, the same as rethink ([LICENSE](LICENSE)).

This project isn't affiliated with or endorsed by LG Electronics. LG and ThinQ are trademarks of LG Electronics.
Use it with your own appliances, at your own risk.
