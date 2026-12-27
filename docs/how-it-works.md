# How it works

You don't have to read this to use LG Laundry. It's here if you want to know what changes in your network, or need to find out why
something doesn't connect.

## What a machine does out of the box

<img src="images/setup/diagram-before.webp" width="820" alt="The washer and dryer in your home send their status to LG's cloud.">

When you set up a washer with the LG ThinQ app, it joins your Wi-Fi and contacts `common.lgthinq.com`. That server tells it which
MQTT broker to use. From then on, the machine keeps a connection to LG's broker and reports its status there. Home Assistant can
get it from LG over the internet, if LG passes it on.

The name `common.lgthinq.com` is built into the machine. It doesn't change during setup, and that's what makes this project
possible.

## What changes

<img src="images/setup/diagram-after.webp" width="820" alt="The washer and dryer ask your DNS server where common.lgthinq.com is, ask Home Assistant on port 443 for the broker, and send their status to it on port 8886. Nothing goes to LG's cloud.">

With a DNS record in your own network, the same name leads to Home Assistant:

1. The machine asks your DNS server for `common.lgthinq.com` and gets the address of Home Assistant.
2. It connects there on port 443 and asks where its broker is. LG Laundry answers with its own name and port, gives the machine a
   certificate authority to trust, and signs a certificate for it.
3. The machine connects to the MQTT server in LG Laundry on port 8886, registers, and sends its status whenever something changes.

The DNS record only changes where `common.lgthinq.com` leads. A machine that can reach the internet may still look up other servers of
LG. To rule that out, [keep it off the internet](no-internet.md).

The status is a block of bytes that's laid out differently from model to model. A [model file](developers/model-files.md) describes
what each byte means, and LG Laundry turns it into entities.

## What the setup does at the machine

<img src="images/setup/diagram-machine.webp" width="820" alt="This computer sends your Wi-Fi's name and password to the washer and dryer.">

In setup mode, the machine opens a Wi-Fi network of its own, with a name such as `LG_Smart_Dryer2_open` or `LGE_Washer_1a2b`. Your computer joins it,
clears the registration with LG, and sends the name and password of your Wi-Fi. This is the same thing the LG ThinQ app does.
Nothing is installed on the machine, so you can go back to the app at any time.

## Which ports are used

| Port | On | For |
|---|---|---|
| 443 | Home Assistant, or your reverse proxy | The first contact. The machines always use this port. |
| 8886 | Home Assistant | MQTT, unless you use your own broker |
| 5500 | The machine, only in setup mode | Passing on your Wi-Fi |

## Limitations and security

- LG Laundry only reads. You can't start or stop a cycle with it.
- The machines connect without a password. Anyone in your network who knows the id of a machine could send a false status for it.
  They can't get to anything else in Home Assistant that way. If that concerns you, put the machines on
  [a separate network](separate-network.md).
- The certificate authority in `lg_laundry_ca` is meant for your machines only. Don't install it on a phone or computer, because
  whoever has its key could sign a certificate for any website.
- The setup app only accepts connections from the computer it runs on, and it needs the key at the end of its address. It doesn't
  save your passwords.

The [protocol notes](developers/protocol.md) have the messages in detail.
