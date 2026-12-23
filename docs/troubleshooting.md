# Troubleshooting

Run the check first. It finds most problems and says how to fix them:

```bash
node setup-tool/src/setup.ts --check
```

## The check in step 3

| It says | Do this |
|---|---|
| `common.lgthinq.com has no address here` | The DNS server doesn't answer for the name. Check the spelling of the record. If the record is right, your router may throw away answers with a private address (*DNS rebind protection*): add `lgthinq.com` to its exceptions, or let your devices ask the DNS server directly |
| `common.lgthinq.com is ..., which isn't on your network: that is LG's own server` | This computer doesn't use the DNS server that has the record. Turn off a VPN, iCloud Private Relay and "secure DNS" in the browser or system. Reconnect to the Wi-Fi, so that the computer gets the new DNS server. Look for a second DNS server in the router's settings: devices use either one |
| `has a TTL of 0` | Give the record a TTL: [step 2](install.md#2-dns), "dnsmasq and OpenWrt" |
| `nothing usable answers on ..., port 443` | Is `lg_laundry:` in `configuration.yaml`, and did you restart? In Docker, is `443:443` published? A log line with `https_port_taken` means that something else has the port: [server-setup.md](server-setup.md#port-443-is-taken) |
| `doesn't answer like lg_laundry` or `answers 404` | Another web server or a proxy has port 443: [server-setup.md](server-setup.md#port-443-is-taken) |
| `answers 400` | A proxy sends `X-Forwarded-For` and Home Assistant doesn't trust it: [server-setup.md](server-setup.md#port-443-is-taken) |
| `the certificate ... doesn't verify` | Your proxy serves another certificate. Give it `server.crt` and `server.key` from the folder `lg_laundry_ca` |
| `the MQTT server ... can't be used` | Port 8886 isn't reachable. In Docker, publish `8886:8886`. Look for a firewall on the machine |
| `Unknown file extension ".ts"` or a syntax error | Node.js is too old. `node --version` has to print 22.18 or later |

The check runs on your computer. The appliance has to reach the same DNS server and the same ports, so if it is on a
separate network (IoT or guest), allow DNS and ports 443 and 8886 to Home Assistant from there.

## The tool doesn't find the appliance

| What happens | Do this |
|---|---|
| No `LGE_...` network | The Wi-Fi icon has to blink. Setup mode ends by itself after a few minutes: hold the button again |
| The password is refused | The last four characters of the network's name, twice, in the same upper and lower case |
| You joined, but the tool keeps waiting | The computer went back to your own Wi-Fi because the appliance's has no internet. Join again. Unplug a network cable and turn off a VPN |

## The appliance never connects

Its Wi-Fi icon keeps blinking, or it is lit but nothing appears in Home Assistant.

1. **The Wi-Fi.** Is the name exact and the password right? Is it a 2.4 GHz network with WPA2? Then run the setup again.
2. **DNS, from the appliance.** It gets its DNS server from your router, not from your computer.
3. **The log.** Settings > Devices & services > LG Laundry > the menu with three dots > **Download diagnostics** has the
   last 300 lines, without ids, addresses or your Wi-Fi's name.

A setup that works has these events within a minute: `setup_route`, `setup_ca`, `setup_certificate`, `connected` (not with
your own broker), `registered`. Where it stops tells you what is wrong:

| The log | Do this |
|---|---|
| No `setup_route` | The appliance isn't on your Wi-Fi, or its DNS server doesn't have the record, or it can't reach port 443 |
| `setup_ca` over and over, never `connected` | It doesn't accept the certificate. With your own proxy: does it serve `server.crt`? With a CA you made yourself: [server-setup.md](server-setup.md#if-you-made-your-ca-before-2026-12-23) |
| `setup_route`, but never `connected` | It can't reach the MQTT port, 8886. If the setup tool said that the appliance keeps its earlier registration, delete it in the LG ThinQ app and set it up again |
| `connected`, but never `registered`, with your own broker | The broker's ACL: [server-setup.md](server-setup.md#your-own-broker), step 4 |
| `not_deployed` | The appliance wants something that this version doesn't know. [Open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=problem.yml) |
| `not_started` | Something else uses the MQTT port: set `mqtt_port` to a free one ([reference.md](reference.md#options)), and set the appliance up again |
| `ca`, "Using a corrected copy" | Nothing. A CA made with this guide's old command had a fault, and what the appliances get is now right |

## Connected, but values are missing

| What you see | Do this |
|---|---|
| No device in Home Assistant | Its lines aren't in `configuration.yaml`, or you haven't restarted: [step 5](install.md#5-add-it-to-home-assistant) |
| *Unknown*, or the card says *No report yet* | Turn the machine on. It reports when something changes; right after a restart that can take three minutes |
| The card says *Not found* | The appliance has another name than Washer or Dryer: set the entity prefix in the card's settings |
| Few entities, or wrong values; `unknown_layout` or `unlisted_model` in the log | Your model has no model file yet: [other-models.md](other-models.md) has a tool that makes one |
| `unknown_state` or `unknown_value` in the log | A value that your model's file doesn't list yet. [Report it](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=problem.yml), with what the display showed |
| *Unavailable* | The integration isn't running, or the appliance is no longer in `configuration.yaml`. Settings > Devices & services shows an error if it couldn't start |

## It worked, and now it doesn't

- **Home Assistant has a new IP address:** correct the DNS record, and reserve the address in your router.
- **You changed your Wi-Fi,** or the folder `lg_laundry_ca` is gone: [set the appliances up again](install.md#4-put-each-appliance-on-your-wi-fi).
- **The values don't change any more:** is the appliance's Wi-Fi icon lit? Home Assistant shows the last values it got, also
  when the appliance is off the network.
- **After an update:** reload the dashboard if only the card looks wrong.

## Asking for help

[Open an issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=problem.yml) with the output of the
check and the diagnostics. Or give both to an AI assistant with [logs.md](logs.md), which explains every line.
