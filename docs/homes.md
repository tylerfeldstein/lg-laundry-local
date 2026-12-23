# Find the setup that fits your home

Your machines need three things: a DNS server that sends them to you, something that answers on port 443, and an MQTT broker.
In the smallest setup, Home Assistant is the last two. If you already run other services, they can take over some of it.

These questions lead you to the right one:

```mermaid
flowchart TD
    docker{"Does Home Assistant<br/>run in Docker?"} -->|Yes| ports["Check the two ports first<br/>(Home Assistant in Docker)"]
    docker -->|No| proxy
    ports --> proxy{"Does something else already<br/>use port 443 there?"}
    proxy -->|No, or not sure| broker{"Do you want the machines<br/>on your own Mosquitto?"}
    proxy -->|Yes| own1["Use your own reverse proxy"]
    broker -->|No| direct["Connect straight<br/>to Home Assistant"]
    broker -->|Yes| own2["Use your own broker"]
```

You choose one of these in the third step of the [setup app](install.md#step-3-choose-the-connection), and you can switch later.

## Straight to Home Assistant

<img src="images/setup/diagram-direct.webp" width="820" alt="The washer and dryer connect to Home Assistant on ports 443 and 8886.">

LG Laundry answers on port 443 and has its own MQTT server on port 8886. You don't need any other software. Choose this if
nothing else uses port 443 on the system that runs Home Assistant. If you don't know, choose it anyway and let the test find out.

It also works alongside the Mosquitto app of Home Assistant OS. That app only accepts clients with a user name, and LG's
machines don't send one, so they use the server in LG Laundry while your other devices stay on Mosquitto:

<img src="images/setup/diagram-app.webp" width="820" alt="The washer and dryer connect to Home Assistant on port 8886, without a user name.">

[Set up your washer and dryer](install.md) uses this setup as its example.

## Home Assistant in Docker

<img src="images/setup/diagram-docker.webp" width="820" alt="The washer and dryer connect to Home Assistant in Docker, which publishes ports 443 and 8886.">

A container on Docker's own network has to publish both ports. With `network_mode: host` there's nothing to change.
[Home Assistant in Docker](docker.md) shows both.

## Behind your own reverse proxy

<img src="images/setup/diagram-proxy.webp" width="820" alt="Port 443 goes to the reverse proxy and on to Home Assistant on port 8123. Port 8886 goes straight to Home Assistant.">

If nginx, Caddy, Traefik, or another proxy already uses port 443, it can pass LG's requests on to Home Assistant. The proxy may
run on the same system as Home Assistant or on another one. See
[Use your own reverse proxy](server-setup.md#port-443-is-taken).

## On your own MQTT broker

<img src="images/setup/diagram-broker.webp" width="820" alt="Port 443 goes to Home Assistant. MQTT goes to your broker on port 8883, and from there to Home Assistant.">

Choose this if you want the machines on a Mosquitto you manage yourself, for example because you want to see their messages
there. You need to be able to add a listener to its configuration. See [Use your own broker](server-setup.md#your-own-broker).

## Everything on its own system

<img src="images/setup/diagram-apart.webp" width="820" alt="The DNS server, the reverse proxy, the MQTT broker, and Home Assistant each have their own address.">

Your DNS server, proxy, broker, and Home Assistant can all run on different systems. The setup app asks for the address of each
one you use. What matters is that the machines can reach the ports in the picture.

## Machines on an IoT or guest network

<img src="images/setup/diagram-network.webp" width="820" alt="The firewall lets the washer and dryer reach the DNS server on port 53, and Home Assistant on ports 443 and 8886.">

The firewall between the networks has to let a few connections through.
[Machines on a separate network](separate-network.md) lists them.
