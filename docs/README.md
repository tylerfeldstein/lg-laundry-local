# Guides

If this is your first time here, start with [Set up your washer and dryer](install.md). It covers the whole setup with a
picture of every step, and you don't need to know anything about DNS or MQTT beforehand.

## Set it up

| If you... | Read |
|---|---|
| want to be walked through everything | [Set up your washer and dryer](install.md) |
| aren't sure how your network fits in | [Find the setup that fits your home](homes.md) |
| run Home Assistant in Docker | [Home Assistant in Docker](docker.md) |
| need to add a DNS record and haven't done that before | [Add the DNS record](dns.md) |
| already have nginx, Caddy, or Traefik on port 443, or want to use your own Mosquitto | [Use your own reverse proxy or broker](server-setup.md) |
| keep smart devices on an IoT or guest network | [Machines on a separate network](separate-network.md) |
| want to be sure that the machines never talk to LG | [Keep your machines off the internet](no-internet.md) |
| prefer YAML and a terminal | [Set it up by hand](by-hand.md) |

## Use it

| If you want to... | Read |
|---|---|
| put the washer and dryer on a dashboard | [The laundry card](card.md) |
| follow a cycle on your phone, or get a notification when it's done | [Your laundry on your phone](phones.md) |
| write automations | [Options, entities, and states](reference.md) |
| update, change your Wi-Fi, add a machine, or go back to LG | [Look after your setup](maintenance.md) |

## Get help

| If... | Read |
|---|---|
| something doesn't work | [Troubleshooting](troubleshooting.md) |
| your model shows few values, or wrong ones, or you want to help us support it | [Add your model](other-models.md) |
| you want to understand or share the log | [The log](logs.md) |

## Understand it

[How it works](how-it-works.md) explains what changes in your network and what the machines send. If you want to work on the
code, the [protocol](developers/protocol.md) and the [model files](developers/model-files.md) are documented too, and
[Adding a model](developers/adding-a-model.md) is about taking in a file that someone offers.
