# Machines on a separate network

You can keep your washer and dryer on an IoT or guest network. They don't need internet access, so you can block everything
except the connections below. If they share a network with your other devices, see
[Keep your machines off the internet](no-internet.md).

<img src="images/setup/diagram-network.webp" width="820" alt="The firewall lets the washer and dryer reach the DNS server on port 53, and Home Assistant on ports 443 and 8886.">

## Open the firewall

Allow these connections from the network your machines are on:

| To | Port | For |
|---|---|---|
| Your DNS server | 53, UDP and TCP | Looking up `common.lgthinq.com` |
| Home Assistant, or your reverse proxy if you use one | 443, TCP | The first contact, where the machine learns which broker to use |
| Home Assistant | 8886, TCP | The machine's status |

If you use your own broker, open its port on that system instead of 8886.

Home Assistant never connects to the machines, so you don't need a rule in the other direction beyond the replies, which most
firewalls allow already.

## Check the DNS server of that network

Your router may hand out a different DNS server on a guest or IoT network, and that one needs the record as well. Look at the
DHCP settings of that network.

To test it, connect a phone or laptop to the network and look up the name. You should get the address of your Home Assistant or
proxy:

```bash
nslookup common.lgthinq.com
```

## Set up the machine

In the fifth step of the [setup app](install.md#step-5-connect-the-machine), choose the Wi-Fi of the separate network. Your
computer can stay on your normal one.

The app can test everything from your computer, but it can't see your firewall from the machine's side. If the machine joins the
Wi-Fi and doesn't appear in Home Assistant, the firewall or the DNS server of that network is the first place to look. The Wi-Fi
symbol on its display is lit in that case.
