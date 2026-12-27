# Add the DNS record

LG's machines always look for a server called `common.lgthinq.com`. You add one record to the DNS server in your home, so that
this name leads to your Home Assistant:

| Name | Type | Address |
|---|---|---|
| `common.lgthinq.com` | A | The address of your Home Assistant, such as `192.168.1.20` |

If a [reverse proxy](server-setup.md#port-443-is-taken) handles port 443, use the address of the proxy instead. The setup app
shows you the exact values, including a second record if you need one.

This only changes what devices in your own network see. If you delete the record, everything goes back to the way it was.

The record covers this one name. To block the rest of LG's servers too, see
[Keep your machines off the internet](no-internet.md).

## Find out what handles your DNS

If you've never changed anything about DNS, it's your router. If you once installed AdGuard Home or Pi-hole to block ads, it's
probably that. It can run on any system in your network, or as an app in Home Assistant.

In the fourth step of the [setup app](install.md#step-4-add-the-dns-record), select yours under **Not sure where to add it?**. The
app marks the one it recognizes and shows you where to add the record. For AdGuard Home and Pi-hole, it can also add it for you:

<img src="images/setup/dns-by-hand.webp" width="720" alt="Not sure where to add it? UniFi was found and is selected, with the steps to take there and the button Check the record.">

## Add it yourself

Open the section for your DNS server. The examples use `192.168.1.20` for Home Assistant.

<details>
<summary><b>AdGuard Home</b></summary>

1. Open **Filters** > **DNS rewrites**.
2. Select **Add DNS rewrite**, enter the name and the address, and select **Add**.

   <img src="images/servers/adguard-home-add.webp" width="460" alt="The dialog Add DNS rewrite, with common.lgthinq.com as the domain name and 192.168.1.20 as the result.">

The record is then in the list, and it works right away:

<img src="images/servers/adguard-home.webp" width="720" alt="DNS rewrites in AdGuard Home, with common.lgthinq.com leading to 192.168.1.20.">

</details>

<details>
<summary><b>Pi-hole</b></summary>

1. Open **Settings** > **Local DNS Records**.
2. Enter the name and the address, and select the green **+**.

   <img src="images/servers/pi-hole-add.webp" width="620" alt="Local DNS records in Pi-hole, with the name and the address filled in next to a green plus.">

The record is then in the list:

<img src="images/servers/pi-hole.webp" width="620" alt="Local DNS records in Pi-hole, with common.lgthinq.com leading to 192.168.1.20.">

Then [give it a lifetime](#give-the-record-a-lifetime).

</details>

<details>
<summary><b>UniFi</b></summary>

1. Open **Settings** > **Policy Table** > **Create New Policy** > **DNS**. In Network 9.3, it's **Settings** > **Policy Engine** >
   **DNS**.
2. Choose the type **Host (A)**, and enter the name and the address.

</details>

<details>
<summary><b>OPNsense</b></summary>

1. Open **Services** > **Unbound DNS** > **Overrides**.
2. Add a host override with the host `common`, the domain `lgthinq.com`, and the address.
3. Apply the change.

</details>

<details>
<summary><b>pfSense</b></summary>

1. Open **Services** > **DNS Resolver** > **Host Overrides**.
2. Add an override with the host `common`, the domain `lgthinq.com`, and the address.
3. Save and apply the change.

</details>

<details>
<summary><b>OpenWrt</b></summary>

1. Open **Network** > **DNS**. In older versions, it's **Network** > **DHCP and DNS**.
2. On the **General** tab, find **Addresses**. Enter `/common.lgthinq.com/192.168.1.20`, and select the **+** next to it.
3. Select **Save & Apply**.

<img src="images/servers/openwrt.webp" width="720" alt="The DNS page of OpenWrt, with /common.lgthinq.com/192.168.1.20 under Addresses.">

Then [give it a lifetime](#give-the-record-a-lifetime). That setting isn't on the page, so you need SSH for it. If you use SSH
anyway, these commands do everything at once:

```bash
uci add_list dhcp.@dnsmasq[0].address='/common.lgthinq.com/192.168.1.20'
uci set dhcp.@dnsmasq[0].local_ttl='300'
uci commit dhcp
/etc/init.d/dnsmasq restart
```

</details>

<details>
<summary><b>MikroTik</b></summary>

Open the terminal in WinBox or connect with SSH, and run:

```text
/ip dns static add name=common.lgthinq.com address=192.168.1.20 ttl=5m
```

</details>

<details>
<summary><b>Technitium DNS</b></summary>

1. Open **Zones** > **Add Zone**. Enter `common.lgthinq.com`, and choose **Primary Zone**.
2. In that zone, select **Add Record**. Use the name `@`, the type **A**, a TTL of 300, and the address.

<img src="images/servers/technitium.webp" width="560" alt="The dialog Add Record in Technitium, with the name @, the type A, a TTL of 300, and the address 192.168.1.20.">

</details>

<details>
<summary><b>dnsmasq</b></summary>

Add these lines to its configuration, and restart it:

```conf
address=/common.lgthinq.com/192.168.1.20
local-ttl=300
```

</details>

<details>
<summary><b>Unbound</b></summary>

Add these lines to its configuration, and reload it:

```conf
server:
  local-data: "common.lgthinq.com. 300 IN A 192.168.1.20"
```

</details>

<details>
<summary><b>Another router</b></summary>

Look for a setting called local DNS, host names, static DNS, or DNS override. If you find one, enter the name and the address.

</details>

## If your router can't do this

Many mesh systems and routers from internet providers don't have a setting for DNS records. You can run your own DNS server
instead, and tell your router to use it:

1. Install AdGuard Home. On Home Assistant OS, it's available as an app. Otherwise, run AdGuard Home or Pi-hole on a system
   that's always on, because your whole network will depend on it.
2. In the DHCP settings of your router, enter the address of that system as the only DNS server.
3. Reconnect your computer to the network, so that it gets the new setting.
4. Add the record as shown above.

## Check that it works

The fourth step of the setup app checks the record, and everything the machine needs after that:

<img src="images/setup/dns-works.webp" width="720" alt="The DNS record works. The name, port 443, the certificate, and MQTT each have a check mark.">

You can also look up the name in a terminal:

```bash
nslookup common.lgthinq.com
```

You should see the address of your Home Assistant or proxy. If you see a different address, that's LG's own server, and one of
these is usually the reason:

- Your computer still remembers the old answer. Wait five minutes and try again.
- A VPN, iCloud Private Relay, or a "secure DNS" setting bypasses your DNS server. Turn it off while you test.
- Your router hands out two DNS servers. A device may ask either of them, so add the record to both, or hand out only one.

If you get no answer at all, although the record is there, your router may block private addresses in DNS answers. This is
called DNS rebind protection. Add `lgthinq.com` to its exceptions.

## Give the record a lifetime

Every DNS record has a lifetime, called TTL, that says how long it may be remembered. Pi-hole, dnsmasq, and OpenWrt use 0 for
their own records, and some LG machines ignore a record like that. The setup app tells you if yours has this problem.

| On | Do this |
|---|---|
| Pi-hole | Run `pihole-FTL --config misc.dnsmasq_lines '["local-ttl=300"]'` in a terminal on it. For Pi-hole in Docker, put `docker exec` and the name of the container in front. This replaces other lines you may have in that setting. |
| dnsmasq | Add `local-ttl=300` to its configuration, and restart it. |
| OpenWrt | Run `uci set dhcp.@dnsmasq[0].local_ttl='300'` and `uci commit dhcp`, and then restart dnsmasq. |

## If you have other LG appliances

A fridge or an air conditioner from LG may use the same name. The record then sends it to Home Assistant too, where it can't do
anything, and the LG ThinQ app has the same problem while your phone is on your Wi-Fi.

To avoid that, limit the record to your washer and dryer. AdGuard Home and Pi-hole have rules for single clients, and so do some
routers. Do this after you've set up the machines, when you know their addresses.
