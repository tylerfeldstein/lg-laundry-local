# Use your own reverse proxy or broker

LG Laundry can do everything your machines need, so most people don't need this page. It's for you if one of these is true:

- Another program already uses port 443 on the system that runs Home Assistant. Continue with
  [Port 443 is taken](#port-443-is-taken).
- You want the machines on a Mosquitto that you manage yourself. Continue with [Your own broker](#your-own-broker).

The proxy, the broker, and Home Assistant can run on the same system or on different ones. In both cases, you use the
[setup app](install.md) as usual, and make a different choice in its third step.

## Port 443 is taken

<img src="images/setup/diagram-proxy.webp" width="820" alt="Port 443 goes to the reverse proxy and on to Home Assistant on port 8123. Port 8886 goes straight to Home Assistant.">

Your proxy passes the requests for `common.lgthinq.com` on to Home Assistant, and uses the certificate that LG Laundry made for
that name. MQTT goes straight to Home Assistant on port 8886.

### 1. Tell the setup about your proxy

<img src="images/setup/proxy.webp" width="720" alt="The step Choose what your machines connect to. A reverse proxy is selected, with the address of the proxy and of Home Assistant.">

In the third step, select **A reverse proxy**. Enter the IP address or the name of the system it runs on, and select the
address of Home Assistant. Then select **Save and restart Home Assistant**.

If the two addresses are different, LG Laundry uses a second name for MQTT, `lg-mqtt.home.arpa`. You'll add a DNS record for it in
the next step, and the app shows you both records.

### 2. Copy the certificate

When Home Assistant has restarted, the page shows **Set up your proxy**. Select your proxy, download **server.crt** and **server.key**
with the two buttons, and put both files where your proxy can read them. The key is private, so only the proxy should be able to
read it.

Home Assistant also keeps both files in the folder `lg_laundry_ca`, next to `configuration.yaml`.

A certificate from Let's Encrypt doesn't work here. The machines only trust the certificate authority they got from LG Laundry.

### 3. Add the settings to your proxy

<img src="images/setup/proxy-settings.webp" width="720" alt="Set up your proxy. nginx is selected, with the steps to take there and its settings below, which have the address of Home Assistant filled in.">

This happens in your proxy, not in the setup app. Copy the settings below the steps on the page. They already have the address of
your Home Assistant in them. Change the paths of the certificate to where you put it, and reload the proxy.

You can also find the settings in this repository, for [nginx](../examples/own-servers/nginx.conf),
[Caddy](../examples/own-servers/Caddyfile), and [Traefik](../examples/own-servers/traefik.yaml).

<details>
<summary>Nginx Proxy Manager</summary>

You can do everything on its pages, without a configuration file.

1. Open **Certificates**, and select **Add Certificate** > **Custom Certificate**. Give it a name, choose `server.key` as the
   **Certificate Key** and `server.crt` as the **Certificate**, and save it.

   <img src="images/servers/nginx-proxy-manager-certificate.webp" width="400" alt="The dialog Add Custom Certificate, with server.key and server.crt chosen.">

2. Open **Hosts** > **Proxy Hosts**, and select **Add Proxy Host**. Enter `common.lgthinq.com` as the domain name, and forward it to
   the address of your Home Assistant on port 8123. Leave the options off.

   <img src="images/servers/nginx-proxy-manager.webp" width="400" alt="The dialog Add Proxy Host, with common.lgthinq.com forwarded to http, 192.168.1.20, port 8123.">

3. On the **SSL** tab, choose the certificate from step 1. Leave **Force SSL** off, and save the host.

   <img src="images/servers/nginx-proxy-manager-ssl.webp" width="400" alt="The SSL tab of the proxy host, with the certificate LG Laundry chosen and the other options off.">

Home Assistant has to trust Nginx Proxy Manager, which is the next step.

</details>

<details>
<summary>Check it in the dashboard of Traefik</summary>

If you have the dashboard turned on, open **HTTP** > **Routers** and select `lg-laundry@file`. It should show the status **Success**,
your entry point for port 443, and the rule for `common.lgthinq.com`:

<img src="images/servers/traefik.webp" width="720" alt="The router lg-laundry in the dashboard of Traefik. Port 443 leads through the rule for common.lgthinq.com to the service lg-laundry.">

</details>

<details>
<summary>The NGINX app of Home Assistant OS</summary>

1. In the settings of the app, turn on `customize`.
2. Save the settings for nginx as `/share/nginx_proxy/common-lgthinq.conf`, and change the address in it to
   `http://homeassistant:8123`.
3. Put the certificate and the key in `/ssl/lgthinq/`, and restart the app.

</details>

<details>
<summary>Another proxy</summary>

It needs to do the following:

- Answer `https://common.lgthinq.com` on port 443 with the certificate from LG Laundry. TLS 1.2 with an ECDHE-RSA cipher has to be
  allowed, which is the default in most proxies.
- Pass `/route`, `/route/certificate`, and everything under `/device/` on to Home Assistant on port 8123.
- Keep `common.lgthinq.com` in the `Host` header. LG Laundry answers 404 for any other name.
- Not redirect these requests, and not ask for a login.

</details>

### 4. Test it

Select **Test it** in the setup. If Home Assistant doesn't trust your proxy yet, you'll see this:

<img src="images/setup/proxy-trust.webp" width="720" alt="Home Assistant doesn't trust your proxy. A button offers to trust 192.168.1.30 and restart.">

Many proxies add a header called `X-Forwarded-For`, and Home Assistant only accepts it from proxies on its list. If the address on
the page is the one of your proxy, select **Trust** and the setup adds it. This button needs Home Assistant 2026.12 or later. With
an older version, the page shows the lines to add to `configuration.yaml`.

When the test passes, continue with [the DNS record](dns.md). It has to lead to your proxy, and the app shows you the right
address.

## Your own broker

<img src="images/setup/diagram-broker.webp" width="820" alt="Port 443 goes to Home Assistant. MQTT goes to your broker on port 8883, and from there to Home Assistant.">

> [!NOTE]
> The Mosquitto app of Home Assistant OS doesn't work for this. It only accepts clients with a user name, and LG's machines don't
> send one. Keep it for your other devices, and select **Home Assistant itself** for the machines.

You need a Mosquitto whose configuration you can edit, and the MQTT integration of Home Assistant has to be connected to it.

### 1. Tell the setup about your broker

<img src="images/setup/broker.webp" width="720" alt="The step Choose what your machines connect to. My own MQTT broker is selected, with its name and port, its address, and what uses port 443.">

In the third step, select **My own MQTT broker**, and fill in the page:

- Choose a name for the broker, such as `lg-mqtt.home.arpa`, and add its port, such as `:8883`. The name can be new, because you'll
  add a DNS record for it.
- Enter the address of the system the broker runs on.
- Choose what answers on port 443. The machines always ask there first, even with your own broker. If nothing uses the port yet,
  LG Laundry can take it. Otherwise, use your [proxy](#port-443-is-taken).

Then select **Save and restart Home Assistant**.

### 2. Add a listener to Mosquitto

Download **server.crt** and **server.key** with the two buttons under **Set up your broker**, and copy both to your broker. The user that Mosquitto runs as has to be able
to read them. Then add a listener for the machines. Your existing one stays as it is:

```conf
listener 8883
listener_allow_anonymous true
certfile /etc/mosquitto/certs/server.crt
keyfile /etc/mosquitto/certs/server.key
```

<details>
<summary>Mosquitto 2.0</summary>

The setting `listener_allow_anonymous` is new in Mosquitto 2.1. In 2.0, turn on `per_listener_settings`, and give each listener its
own settings:

```conf
per_listener_settings true

listener 1883
allow_anonymous false
password_file /etc/mosquitto/passwords
acl_file /etc/mosquitto/acl

listener 8883
allow_anonymous true
acl_file /etc/mosquitto/acl
certfile /etc/mosquitto/certs/server.crt
keyfile /etc/mosquitto/certs/server.key
```

</details>

### 3. Limit what the machines can use

The machines connect without a user name, so an ACL file should limit each one to its own topics.

> [!WARNING]
> If your Mosquitto has no `acl_file` yet, adding one takes away every topic that isn't listed in it, for all your users. Give each
> user you already have full access first, including the one Home Assistant uses:
>
> ```conf
> user YOUR_USER
> topic readwrite #
> ```

Then add the rules for the machines. `%c` stands for the client id, which is different for each machine:

```conf
pattern write clip/provisioning/devices/%c
pattern write $aws/rules/clip_provisioning_rule/clip/provisioning/devices/%c
pattern write $aws/rules/clip_http_action_rule/clip/devices/%c/message
pattern read lime/devices/%c
```

Home Assistant's user needs these rules. Change `homeassistant` to the name you use. The `$aws` line is necessary even if the user
already has access to `#`, because that doesn't include topics that start with `$`:

```conf
user homeassistant
topic read clip/provisioning/devices/#
topic read $aws/rules/#
topic write lime/devices/#
```

Restart Mosquitto. Both files are also in [examples/own-servers/mosquitto](../examples/own-servers/mosquitto/).

If Home Assistant is still connected, **Settings** > **Devices & services** > **MQTT** > **MQTT settings** shows **Online** at the
top. If it doesn't, look at the login and the new ACL first.

### 4. Test it

Select **Test it** in the setup, and continue with [the DNS record](dns.md).

The test can't check the ACL, so you'll only know for sure once a machine is connected. There are two places to look then.

**In the log of Mosquitto,** a machine that gets in looks like this. The long number is its id, and it has no user name:

```text
New client connected from 192.168.1.51:41568 as 00000001-0000-4000-8000-000000001a2b (p3, c1, k60).
```

If a machine connects but doesn't appear in Home Assistant, add `log_type all` to `mosquitto.conf` and restart it. The log then also
has a line that starts with `Denied PUBLISH` for each message that the ACL refused.

**In Home Assistant,** you can watch the messages arrive. Open **Settings** > **Devices & services** > **MQTT** > **MQTT settings**.
Under **Listen to a topic**, enter `$aws/rules/#`, select **Start listening**, and turn the machine on:

<img src="images/servers/mqtt-listen.webp" width="620" alt="Listen to a topic in Home Assistant, listening to $aws/rules/#, with a message from a dryer.">

These messages have the full id of your machine in them, so don't share them. The [log of LG Laundry](logs.md) is safe to share.

## Without the setup app

You can put the same choices in `configuration.yaml`. Restart Home Assistant after a change, copy the certificate again, and run
the [check](by-hand.md#3-check-it).

For a proxy:

```yaml
lg_laundry:
  https_port: 0
  mqtt_host: lg-mqtt.home.arpa   # only if the proxy runs on a different system
```

For a broker:

```yaml
lg_laundry:
  mqtt_server: ssl://lg-mqtt.home.arpa:8883
  https_port: 443   # leave this out if your proxy uses port 443
```

To trust a proxy, open **Settings** > **System** > **Network**. Under **HTTP server** > **Reverse proxy**, turn on **Trust
X-Forwarded-For**, and add the address of the proxy:

<img src="images/servers/reverse-proxy.webp" width="620" alt="The HTTP server settings of Home Assistant. Trust X-Forwarded-For is on, and 192.168.1.30 is a trusted proxy.">

Select **Save**. After the restart, Home Assistant asks you to confirm the change. Select **Confirm** within five minutes, or it goes
back to the old settings.

In versions without that page, add `use_x_forwarded_for: true` and `trusted_proxies` under `http:` in `configuration.yaml`. Home
Assistant stops reading those in version 2027.2.

## The certificates

LG Laundry makes these when it first starts, in the folder `lg_laundry_ca`:

| File | Purpose |
|---|---|
| `tls.crt`, `tls.key` | The certificate authority. Every machine trusts the one it was set up with, so keep it. |
| `server.crt`, `server.key` | The certificate for `common.lgthinq.com` and for the name of your broker. Your proxy and your broker both use this one. |

If you change the name of the broker, restart Home Assistant and download `server.crt` and `server.key` again.

You can also use a certificate authority of your own. Save it as `tls.crt` and `tls.key` in that folder, with an RSA key, because
we've only seen the machines use ECDHE-RSA. LG Laundry never replaces it.

## If you made your CA before 2026-12-23

Since version 1.1.0, LG Laundry notices this fault and hands out a corrected CA, so you only need to update. With an older
version, you can repair it by hand.

This guide used to pass the extensions with `-addext`. OpenSSL 1.1.1 then writes `basicConstraints` into the
certificate twice, which makes it invalid. Count it:

```bash
openssl x509 -in tls.crt -noout -text | grep -c "X509v3 Basic Constraints"
```

`1` is right. If it prints `2`, make the certificate again from the same key. Put the `CN` that your CA has now
(`openssl x509 -in tls.crt -noout -subject`) in `ca.cnf`:

```bash
cat > ca.cnf <<'EOF'
[req]
distinguished_name = dn
x509_extensions = v3_ca
prompt = no
[dn]
CN = LG ThinQ local CA
[v3_ca]
basicConstraints = critical,CA:TRUE
keyUsage = critical,keyCertSign,cRLSign
subjectKeyIdentifier = hash
EOF
cp tls.crt tls.crt.old
openssl req -x509 -new -key tls.key -config ca.cnf -days 7300 -out tls.crt
```

The key and name stay the same, so your server certificates stay valid. Copy the new `tls.crt` to `ca_dir`, restart
Home Assistant, and set up again any appliance that didn't finish setup.
