# Keep your machines off the internet

With the [DNS record](dns.md), your washer and dryer send their status to Home Assistant instead of LG. The record only covers
`common.lgthinq.com`, though. The machines can still reach the internet, and they may look up other servers of LG, such as
`aic-common.lgthinq.com`.

If you want to be sure that they don't talk to anything outside your home, do one of these as well:

- [Give them no way out](#give-them-no-way-out), with a network that has no default route, or with a firewall rule. This stops
  everything, whatever a machine tries to reach.
- [Block LG's names](#block-lgs-names) in your DNS server. This is often easier, but it only stops connections that start with a
  name. A machine that already knows an address, or asks another DNS server, still gets out.

You can also do both. LG Laundry works the same either way, because everything the machines need is in your home.

Set up the machines first, and check that they show up in Home Assistant. If something stops working afterwards, you know that it's
the block. The LG ThinQ app can't reach the machines any more, and they don't get updates from LG.

## Give them no way out

### With a firewall rule

If your router can block internet access for a device or a whole network, use that. Many routers have a switch for it on the page
of the device, often under parental controls or access control. Give the machines a fixed address first if the rule goes by address.

They still need your DNS server, Home Assistant, and your proxy or broker if you have one.
[Machines on a separate network](separate-network.md#open-the-firewall) lists the ports.

### Without a default route

A device learns from DHCP which router leads out of its network. This is the default route, also called the gateway. If your DHCP
server leaves it out, the machine can only reach devices in its own network.

Your DNS server, Home Assistant, and your proxy or broker then have to be in the same network as the machines, because there's no
way to any other. If they aren't, use a firewall rule.

Look for the gateway or router option (DHCP option 3) in the DHCP settings of the network the machines are on. It must be left out,
and not only empty on the page, because some servers then fill in their own address. If your other devices share that network, they
need the option to get online, so you can only leave it out for the machines themselves. dnsmasq can do that, with the MAC
address of each machine:

```
dhcp-host=02:11:22:33:44:55,set:laundry
dhcp-option=tag:laundry,option:router
```

The second line has no address on purpose, and that's what leaves the option out. Restart dnsmasq, then unplug
the machine for a moment, so that it asks for its settings again.

If your network has IPv6, turn it off for the machines' network or block it in the firewall too. Routers announce the way out for
IPv6 separately from DHCP.

## Block LG's names

Block these domains with everything under them, and keep `common.lgthinq.com` leading to your Home Assistant:

- `lgthinq.com`
- `lge.com`
- `lgeapi.com`

If you block them for your whole network, the LG ThinQ app stops working at home, and so do the store and the updates of an LG TV.
AdGuard Home can block them for the machines alone, and then it's better to block every name instead of only these three. LG
may use other domains that aren't on this list.

The examples use `192.168.1.20` for Home Assistant.

<details>
<summary><b>AdGuard Home</b></summary>

Keep the DNS rewrite for `common.lgthinq.com`. It wins over the rules below.

To block every name for the machines alone, give them fixed addresses, open **Filters** > **Custom filtering rules**, and add this
line with the addresses of your washer and dryer:

```
*$client=192.168.1.31|192.168.1.32,important
```

To block LG for your whole network, add these instead:

```
||lgthinq.com^
||lge.com^
||lgeapi.com^
```

</details>

<details>
<summary><b>Pi-hole</b></summary>

Pi-hole also blocks your own record, so you have to allow that name. In a terminal on your Pi-hole, run both commands:

```bash
pihole --regex '(\.|^)(lgthinq|lge|lgeapi)\.com$'
```

```bash
pihole allow common.lgthinq.com
```

For Pi-hole in Docker, put `docker exec` and the name of the container in front.

</details>

<details>
<summary><b>dnsmasq</b></summary>

Add the second line next to the record you already have, and restart dnsmasq:

```
address=/common.lgthinq.com/192.168.1.20
address=/lgthinq.com/lge.com/lgeapi.com/#
```

</details>

<details>
<summary><b>Unbound</b></summary>

Add these lines to the `server:` section, and restart Unbound. They include the record for `common.lgthinq.com`, so remove the one you
already have:

```
local-zone: "lgthinq.com." always_null
local-zone: "lge.com." always_null
local-zone: "lgeapi.com." always_null
local-zone: "common.lgthinq.com." static
local-data: "common.lgthinq.com. 300 IN A 192.168.1.20"
```

</details>

If your DNS server isn't here, look for a way to block a domain together with everything under it. If it only knows single names, use a
firewall rule instead.

To keep a machine from asking another DNS server, block port 53 to the internet in your router, except for your own DNS server.

## Check that it works

Look up two names on a computer in the same network:

```bash
nslookup common.lgthinq.com
```

```bash
nslookup aic-common.lgthinq.com
```

The first one should give you the address of your Home Assistant or proxy, and the second one `0.0.0.0` or no address. If you blocked
the names for the machines alone, your computer still gets a normal answer, so look at the query log of your DNS server
instead.

Then turn the machine off and on, and see that Home Assistant still shows its status.

If you want to set up a machine again and it doesn't connect, lift the block until it's done.
