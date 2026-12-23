# Home Assistant in Docker

Your machines reach LG Laundry on ports 443 and 8886 of the system that runs Docker. Whether you have to change anything depends
on the network of your container. Look for `network_mode` in your compose file.

## With `network_mode: host`

You don't have to change anything. LG Laundry opens the two ports directly on the system.

If something else already uses port 443 there, see [Use your own reverse proxy](server-setup.md#port-443-is-taken).

## With Docker's own network

If there is no `network_mode` in the file, the container has to publish the ports:

1. Add the two ports to your compose file, next to the one you already have:

   ```yaml
   services:
     homeassistant:
       ports:
         - "8123:8123"
         - "443:443"
         - "8886:8886"
   ```

2. Recreate the container. A restart isn't enough for new ports:

   ```bash
   docker compose up -d
   ```

3. In the third step of the [setup app](install.md#step-3-choose-the-connection), select the address of the system that runs
   Docker, and then **Test it**.

You may also see an address such as `172.18.0.5` in that list. It belongs to the container and only works inside Docker, so your
machines can't use it.

The setup app also may not find your Home Assistant by itself, because a container on its own network can't announce itself.
Select **Another one** in the first step and type its address.

## Keep the certificates

LG Laundry creates a folder called `lg_laundry_ca` next to `configuration.yaml`. Your machines trust the certificates in it, so
your `/config` folder has to be a volume or a folder on the system. That's already the case if your settings survive an update
of the container.

## If the test fails

| The test says | Check |
|---|---|
| Nothing answers on port 443 | Did you recreate the container after adding the ports? `docker ps` lists the ports of each container. |
| Something else answers on port 443 | Another container or program has the port. `docker ps` often shows which one. If it's a reverse proxy, [use it](server-setup.md#port-443-is-taken). |
| The MQTT connection can't be made | Port 8886 isn't published, or a firewall on the system blocks it. |

[Troubleshooting](troubleshooting.md) has more.
