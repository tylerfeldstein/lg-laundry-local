# Server setup: the local stand-in for LG's cloud

Do this once, before you set up any appliance. When you're done, your network answers the two things an LG ThinQ2
appliance looks for after Wi-Fi setup:

```
appliance ── DNS: common.lgthinq.com ──▶ reverse proxy :443 (certificate from your CA) ──▶ Home Assistant :8123
              │                                                                        (lg_laundry: /route, /device/…)
              └─ DNS: your MQTT name ───▶ Mosquitto :8883 TLS (certificate from your CA) ◀── Home Assistant (MQTT :1883)
```

1. The appliance always asks `https://common.lgthinq.com/route` for its servers. Your DNS sends that name to a reverse
   proxy, which passes `/route` and `/device/` to Home Assistant, where `lg_laundry` answers.
2. `lg_laundry` hands out your CA, signs the appliance's client certificate and names your MQTT server.
3. The appliance connects to Mosquitto over TLS. It registers there, and from then on reports its status.
   `lg_laundry` reads those reports through Home Assistant's MQTT integration.

## What you need

- Home Assistant 2026.7 or later, with the MQTT integration connected to a Mosquitto broker whose config you can edit.
  This guide is for Mosquitto 2.1+. For 2.0, see "Mosquitto 2.0" below.
- A DNS server for your network where you can add your own records, such as your router, Pi-hole or AdGuard Home.
- Something that can serve HTTPS on port 443 on your network: the NGINX SSL proxy add-on, nginx, Caddy or Traefik.
- `openssl` on any computer.

## 1. Make your own CA

The appliances have to trust this CA. Each appliance downloads and keeps it during Wi-Fi setup, so **if you ever
replace it, you have to set every appliance up again**. Give it a long life, and keep the key safe.

Use RSA keys. These Wi-Fi modules (Beken BK7234) were only seen using ECDHE-RSA.

```bash
mkdir lg-ca && cd lg-ca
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
openssl req -x509 -newkey rsa:2048 -nodes -keyout tls.key -out tls.crt -days 7300 -config ca.cnf
```

### If you made your CA before 2026-12-23

This guide used to pass the extensions with `-addext`. OpenSSL 1.1.1 then writes `basicConstraints` into the
certificate twice, which makes it invalid. Count it:

```bash
openssl x509 -in tls.crt -noout -text | grep -c "X509v3 Basic Constraints"
```

`1` is right. If it prints `2`, save the `ca.cnf` above next to your CA, with the `CN` your CA has now
(`openssl x509 -in tls.crt -noout -subject`), and make the certificate again from the same key:

```bash
cp tls.crt tls.crt.old
openssl req -x509 -new -key tls.key -config ca.cnf -days 7300 -out tls.crt
```

The key and name stay the same, so your server certificates stay valid. Copy the new `tls.crt` to `ca_dir`, restart
Home Assistant, and set up again any appliance that didn't finish setup.

## 2. Make the two server certificates

Choose the name the appliances will use for your MQTT broker, such as `lg-mqtt.home.arpa`. Any name your DNS can
answer works. This guide calls it `MQTT_NAME`.

```bash
MQTT_NAME=lg-mqtt.home.arpa
for NAME in common.lgthinq.com "$MQTT_NAME"; do
  openssl req -newkey rsa:2048 -nodes -keyout "$NAME.key" -out "$NAME.csr" -subj "/CN=$NAME"
  openssl x509 -req -in "$NAME.csr" -CA tls.crt -CAkey tls.key -CAcreateserial -days 3650 -out "$NAME.crt" \
    -extfile <(printf "subjectAltName=DNS:%s\nextendedKeyUsage=serverAuth\nkeyUsage=digitalSignature,keyEncipherment" "$NAME")
done
openssl verify -CAfile tls.crt common.lgthinq.com.crt "$MQTT_NAME.crt"
```

The last command should print `OK` for both. Don't go on until it does: an appliance that can't verify these
certificates never gets past setup.

## 3. Give the CA to Home Assistant

`lg_laundry` serves the CA and signs each appliance's client certificate with it. Copy `tls.crt` and `tls.key` into
a folder in your Home Assistant config, such as `/config/lg_laundry_ca/`, and set `ca_dir` to that folder
([install.md](install.md), step 2). Keep that folder out of any backup you share.

## 4. DNS

Add two records to your local DNS:

| Name | Points at |
|---|---|
| `common.lgthinq.com` | the reverse proxy from step 5 |
| `MQTT_NAME` | your Mosquitto broker |

**The answers need a TTL above 0.** Some LG Wi-Fi modules ignore an answer with a TTL of 0, which is what dnsmasq (used
in many routers) gives for local records unless you set, for example, `local-ttl=300`. The TTL is the number in the
second column here:

```bash
dig +noall +answer common.lgthinq.com
dig +noall +answer <MQTT_NAME>
```

`common.lgthinq.com` is LG's real server name. With this record, every device in the house that asks for it gets your
server instead: other LG appliances, and the ThinQ app while your phone is on home Wi-Fi. If you want to keep those on
LG's cloud, use your DNS server's per-client rules (AdGuard Home and Pi-hole both have them) to answer this record
only for the appliances' addresses. Give the appliances fixed DHCP addresses first.

## 5. Reverse proxy for `common.lgthinq.com`

The proxy serves HTTPS on port 443 with the `common.lgthinq.com` certificate from step 2. It passes `/route` and
`/device/` to Home Assistant **with the Host header `common.lgthinq.com`**: `lg_laundry` answers only for that host
name, and returns 404 for anything else. Any other path can be refused.

nginx ([examples/nginx/common-lgthinq.conf](../examples/nginx/common-lgthinq.conf)):

```nginx
server {
    listen 443 ssl;
    server_name common.lgthinq.com;
    ssl_certificate     /ssl/lgthinq/common.lgthinq.com.crt;
    ssl_certificate_key /ssl/lgthinq/common.lgthinq.com.key;
    ssl_protocols TLSv1.2 TLSv1.3;

    location ~ ^/(route|device/) {
        proxy_pass http://homeassistant.local:8123;    # your Home Assistant; https:// if it serves TLS itself
        proxy_set_header Host common.lgthinq.com;
    }
    location / { return 404; }
}
```

- **Home Assistant OS, with the NGINX Home Assistant SSL proxy add-on:** turn on its `customize` option, put the
  server block above in `/share/nginx_proxy/common-lgthinq.conf` (set `proxy_pass` to `http://homeassistant:8123`),
  and put the certificate and key in `/ssl/lgthinq/`.
- **Don't add `X-Forwarded-For`.** Home Assistant refuses requests that carry it unless the proxy is in
  `http: trusted_proxies`. Caddy and Traefik add it by default: either list the proxy in `trusted_proxies` with
  `use_x_forwarded_for: true`, or remove the header in the proxy.

Check it from any computer, using your proxy's address. You should get `"resultCode":"0000"` with your servers in it,
once `lg_laundry` is installed ([install.md](install.md)):

```bash
curl --cacert lg-ca/tls.crt --resolve common.lgthinq.com:443:<proxy address> https://common.lgthinq.com/route
```

## 6. Mosquitto's TLS listener

The appliances connect to a TLS listener on port 8883 **without a user name**. They connect as MQTT 3.1 clients,
using their 36-character uuid as the client id.

You can't use client certificates to identify them, because some appliances (the dryer here) keep LG's own
certificate, which your CA can't verify. Instead, this listener alone allows anonymous clients, and the ACL limits
each client to the topics named after its own client id.

Add to `mosquitto.conf` ([examples/mosquitto/](../examples/mosquitto/)):

```conf
listener 8883
listener_allow_anonymous true
certfile /etc/mosquitto/certs/lg-mqtt.crt   # MQTT_NAME's certificate from step 2
keyfile /etc/mosquitto/certs/lg-mqtt.key
```

Add to the ACL file (`acl_file`):

```conf
# Each appliance (client id = its uuid) may register, report and read its own commands, nothing else.
pattern write clip/provisioning/devices/%c
pattern write $aws/rules/clip_provisioning_rule/clip/provisioning/devices/%c
pattern write $aws/rules/clip_http_action_rule/clip/devices/%c/message
pattern read lime/devices/%c
```

Home Assistant's MQTT user needs to read the appliances' topics and write their command topics. `#` doesn't match
topics that start with `$`, so add the `$aws` line even if that user already has `#`:

```conf
user homeassistant
topic read clip/provisioning/devices/#
topic read $aws/rules/#
topic write lime/devices/#
```

Keep your existing listener (1883, with passwords) as it is. Restart Mosquitto, then check the certificate:

```bash
openssl s_client -connect <MQTT_NAME>:8883 -CAfile lg-ca/tls.crt -servername <MQTT_NAME> </dev/null | grep Verify
```

It should print `Verify return code: 0 (ok)`.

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
certfile /etc/mosquitto/certs/lg-mqtt.crt
keyfile /etc/mosquitto/certs/lg-mqtt.key
```

The Mosquitto add-on for Home Assistant OS loads extra `.conf` files and an ACL from `/share/mosquitto` when its
`customize` option is on. Check the add-on's documentation for the version it ships and how it combines its own
logins with your ACL.

## Security notes

- Anyone on your network can connect to port 8883 using an appliance's uuid as the client id. They could read that
  appliance's commands and publish fake status for it, but reach no other topic. If your network has an IoT VLAN, put
  the appliances on it and let only that VLAN reach 8883.
- The CA key can sign certificates for any name, and every device in the house that trusts the CA trusts those
  certificates. Only the appliances should trust it, so never install it anywhere else.
- `lg_laundry` answers `/route` and `/device/` to anyone who can reach the proxy. These hand out only your CA
  certificate and client certificates the broker doesn't check.
