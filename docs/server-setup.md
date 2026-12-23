# Your own proxy or broker

[The setup in the browser](install.md) asks about both in its step *Connection*, gives you the settings with your own addresses in
them, and checks the result. This page has the whole of it, for reading and for doing it by hand:

- **Something else already has port 443** on the machine that runs Home Assistant: the next section.
- **You want the appliances on your own Mosquitto**: [Your own broker](#your-own-broker).

```
appliance -- common.lgthinq.com:443 --> lg_laundry, or your reverse proxy --> Home Assistant :8123 (/route, /device/)
          \- your MQTT name:8883 -----> your Mosquitto, TLS <-- Home Assistant's MQTT integration
```

## The certificates

`lg_laundry` makes them at its first start, in `ca_dir` (default `/config/lg_laundry_ca/`):

| File | What |
|---|---|
| `tls.crt`, `tls.key` | Your CA. Every appliance trusts the one it was set up with, so keep it |
| `server.crt`, `server.key` | The certificate for `common.lgthinq.com` and for the name in `mqtt_server` or `mqtt_host`. Your proxy and your broker both use this one |

After you change the name in `mqtt_server` or `mqtt_host`, restart Home Assistant and copy `server.crt` and `server.key` again. If you
bring your own CA, put it there as `tls.crt` and `tls.key`, with an RSA key: the appliances were only seen using
ECDHE-RSA. `lg_laundry` never replaces it.

## Port 443 is taken

Let what has the port pass two paths on to Home Assistant: `/route` and `/device/`, for the name `common.lgthinq.com`,
with `server.crt` and `server.key` as the certificate. The MQTT part of the built-in server stays as it is.

```yaml
lg_laundry:
  https_port: 0
```

**If the proxy runs on another machine than Home Assistant,** the appliances need a second name for MQTT, because
`common.lgthinq.com` then leads to the proxy. Add `mqtt_host: lg-mqtt.home.arpa` below `https_port`, and a DNS record that
points that name at Home Assistant. Restart, and only then copy the certificate.

There is an example for [nginx](../examples/own-servers/nginx.conf), [Caddy](../examples/own-servers/Caddyfile) and
[Traefik](../examples/own-servers/traefik.yaml). This is the one for nginx; replace `192.168.1.20` with Home Assistant's
address:

```nginx
server {
    listen 443 ssl;
    server_name common.lgthinq.com;
    ssl_certificate     /ssl/lgthinq/server.crt;
    ssl_certificate_key /ssl/lgthinq/server.key;
    ssl_protocols TLSv1.2 TLSv1.3;

    location ~ ^/(route|device/) {
        proxy_pass http://192.168.1.20:8123;    # your Home Assistant; https:// if it serves TLS itself
        proxy_set_header Host common.lgthinq.com;
    }
    location / { return 404; }
}
```

- **The Host header has to stay `common.lgthinq.com`.** `lg_laundry` answers 404 for any other.
- **`X-Forwarded-For`:** Home Assistant refuses requests that carry it unless it trusts the proxy. The examples for nginx and
  Caddy don't send it. Traefik does: the setup finds that out and, with Home
  Assistant 2026.12 or later, adds the proxy with one button. By hand, set Settings > System > Network > HTTP server > *Reverse proxy*: turn on
  *Trust X-Forwarded-For* and add the proxy's address. In versions without that page it is `use_x_forwarded_for: true` and
  `trusted_proxies` under `http:` in `configuration.yaml`, which stops working in 2027.2.
- **The proxy has to offer TLS 1.2 with ECDHE-RSA.** Most do.
- **Home Assistant OS with the NGINX Home Assistant SSL proxy app:** turn on its `customize` option, put the server block
  in `/share/nginx_proxy/common-lgthinq.conf` (with `proxy_pass http://homeassistant:8123`), and the certificate and key
  in `/ssl/lgthinq/`.

Then point `common.lgthinq.com` in your DNS at the proxy, and run the check ([by-hand.md](by-hand.md#3-check-it)).

## Your own broker

**Home Assistant's own Mosquitto app can't be used for this.** It refuses clients without a user name, even on a
listener of your own that allows them, and the appliances have none. Keep it for your other devices and let the appliances
use the built-in server. If you want their status on that broker too, Home Assistant's
[MQTT Statestream](https://www.home-assistant.io/integrations/mqtt_statestream) publishes entities to it.

With a Mosquitto you configure yourself:

1. **Home Assistant.** Set up the MQTT integration with your broker, choose a name for the broker, and set:

   ```yaml
   lg_laundry:
     mqtt_server: ssl://lg-mqtt.home.arpa:8883
     https_port: 443
   ```

   Restart. The appliances still need an answer on `https://common.lgthinq.com`, and with `https_port: 443` Home Assistant
   gives it. If a proxy of yours has that port, leave the line out and set the proxy up as in
   [Port 443 is taken](#port-443-is-taken).
2. **DNS.** Point `common.lgthinq.com` at Home Assistant (or your proxy) and the broker's name at your broker, both with a
   TTL above 0.
3. **Mosquitto 2.1 or later** ([examples/own-servers/mosquitto/](../examples/own-servers/mosquitto/)). Your existing listener stays as it is. Add
   one for the appliances, with `server.crt` and `server.key`:

   ```conf
   listener 8883
   listener_allow_anonymous true
   certfile /etc/mosquitto/certs/server.crt
   keyfile /etc/mosquitto/certs/server.key
   ```

   The key has to be readable by the user Mosquitto runs as.
4. **The ACL** (`acl_file`). **If your Mosquitto has no `acl_file` yet,** adding one shuts every user out of all topics it
   doesn't list. First give each user you have, Home Assistant's included, everything they had:

   ```conf
   user <name>
   topic readwrite #
   ```

   Then add the appliances. Some appliances keep a client certificate from LG, which your CA can't verify, so they can't
   be told apart by certificate. This limits each to the topics with its own client id, its uuid:

   ```conf
   pattern write clip/provisioning/devices/%c
   pattern write $aws/rules/clip_provisioning_rule/clip/provisioning/devices/%c
   pattern write $aws/rules/clip_http_action_rule/clip/devices/%c/message
   pattern read lime/devices/%c
   ```

   Home Assistant's own user (here `homeassistant`; use yours) needs these. `#` doesn't match topics that start with `$`, so add the `$aws` line even if
   that user already has `#`:

   ```conf
   user homeassistant
   topic read clip/provisioning/devices/#
   topic read $aws/rules/#
   topic write lime/devices/#
   ```
5. **Run the check** ([by-hand.md](by-hand.md#3-check-it)). It can't see the ACL: if an appliance connects but Home
   Assistant never logs that it registered, look there.

### Mosquitto 2.0

`listener_allow_anonymous` is new in Mosquitto 2.1. On 2.0, use `per_listener_settings true`. Each listener then
needs its own settings:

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

## If you made your CA before 2026-12-23

From version 1.1.0, `lg_laundry` finds this fault and hands out a corrected CA by itself, so updating is enough. With an
older version, repair it by hand as follows.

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

## Security notes

- Anyone on your network can connect to the appliances' MQTT port with an appliance's uuid as the client id. They could
  read that appliance's commands and send a fake status for it, but reach nothing else. If you have an IoT network, put
  the appliances there and let only that network reach the port.
- The CA key can sign a certificate for any name. Only the appliances should trust this CA: never install it on a phone
  or computer.
- `/route` and `/device/` answer anyone who can reach them. They hand out only the CA certificate and client certificates
  that nothing checks.
