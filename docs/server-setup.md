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

In the third step, select **A reverse proxy**. Enter the address of the system it runs on, and select the address of Home
Assistant. Then select **Save and restart Home Assistant**.

If the two addresses are different, LG Laundry uses a second name for MQTT, `lg-mqtt.home.arpa`. You'll add a DNS record for it in
the next step, and the app shows you both records.

### 2. Copy the certificate

Copy `server.crt` and `server.key` from the folder `lg_laundry_ca`, next to `configuration.yaml`, to your proxy. Wait until Home
Assistant has restarted, because it makes the certificate for the names you chose. The key is private, so only the proxy should be
able to read it.

A certificate from Let's Encrypt doesn't work here. The machines only trust the certificate authority they got from LG Laundry.

### 3. Add the settings to your proxy

<img src="images/setup/proxy-settings.webp" width="720" alt="Set up your own server. nginx is selected, and its settings are shown with the address of Home Assistant filled in.">

Select your proxy on the page, and copy the settings. They already have the address of your Home Assistant in them. Change the
paths of the certificate to where you put it, and reload the proxy.

You can also find the settings in this repository, for [nginx](../examples/own-servers/nginx.conf),
[Caddy](../examples/own-servers/Caddyfile), and [Traefik](../examples/own-servers/traefik.yaml).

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

Copy `server.crt` and `server.key` from the folder `lg_laundry_ca` to your broker. The user that Mosquitto runs as has to be able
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

### 4. Test it

Select **Test it** in the setup, and continue with [the DNS record](dns.md). The test can't check the ACL. If a machine joins your
Wi-Fi later but doesn't appear in Home Assistant, the log of Mosquitto shows what it refused.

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

To trust a proxy, open **Settings** > **System** > **Network** > **HTTP server** > **Reverse proxy**, turn on **Trust
X-Forwarded-For**, and add its address. In versions without that page, add `use_x_forwarded_for: true` and `trusted_proxies` under
`http:` in `configuration.yaml`. Home Assistant stops reading those in version 2027.2.

## The certificates

LG Laundry makes these when it first starts, in the folder `lg_laundry_ca`:

| File | Purpose |
|---|---|
| `tls.crt`, `tls.key` | The certificate authority. Every machine trusts the one it was set up with, so keep it. |
| `server.crt`, `server.key` | The certificate for `common.lgthinq.com` and for the name of your broker. Your proxy and your broker both use this one. |

If you change the name of the broker, restart Home Assistant and copy `server.crt` and `server.key` again.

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
