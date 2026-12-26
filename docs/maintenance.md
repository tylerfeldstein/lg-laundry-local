# Look after your setup

Once your machines are connected, they don't need much attention. This page covers what to keep, and what to do when something in
your home changes.

## Keep two things

- The folder `lg_laundry_ca`, next to `configuration.yaml` in Home Assistant. Your machines trust the certificates in it. If it's
  lost, you have to set up each machine again. The file `tls.key` is private, so don't share it.
- The address of your Home Assistant. Reserve it in the DHCP settings of your router.

## Update LG Laundry

Update it in **Settings** > **Updates**, or in HACS if you installed it there, and restart Home Assistant. If you copied the files
yourself, open the second step of the [setup app](install.md#start-the-app) and select **Install it again**.

Your machines stay connected to the same setup, so you don't have to set them up again.

<details>
<summary>Updating from a version before 1.1.0</summary>

- If you set it up with your own Mosquitto and proxy, keep both of them and `mqtt_server`. If you'd rather use the server in LG
  Laundry, remove `mqtt_server`, point the DNS record at Home Assistant, and set up each machine again.
- If your certificates are in `/etc/lg-laundry-ca`, they're still used from there.
- If you copied the card into `config/www/laundry/`, [remove that copy](card.md#install).
- If you use the automation _Laundry Live Activity_, [replace it](phones.md#coming-from-the-automation-of-version-10).

</details>

## Update the setup app

The setup app doesn't update itself. [Download it again](install.md#start-the-app), unzip it into a new folder, and install what it needs there.

If you entered names under **Check its codes**, copy the folder `captures` from the old `setup-tool` folder into the new one before you
start it. Everything you entered is in there. Home Assistant has the names in any case, but without that folder the app no longer knows
which of them you checked at the machine.

## Add another machine

Start the setup app, open the **Machines** step, and select **Set up another machine**. The other steps stay as they are.

## Rename or remove a machine

You'll find **Rename** and **Remove** in the same step:

<img src="images/setup/machines.webp" width="720" alt="The Machines step, with a washer that has 42 minutes left and the buttons Rename and Remove.">

A renamed machine keeps its entities and their history. If you added a
machine in `configuration.yaml`, change it there instead.

## When something changes

| You changed | Do this |
|---|---|
| The name or password of your Wi-Fi | Set up each machine again, starting at the **Machines** step. |
| The address of Home Assistant | Correct the DNS record. You don't have to touch the machines. |
| Your DNS server or router | Add the [DNS record](dns.md) to the new one. |
| The proxy or broker | Go through the **Connection** step again. If the name or port of the broker is different, set up each machine again, because it remembers what it was told. |
| You reset a machine | Set up that machine again. |

You keep the entities and their history in all of these cases. If a machine works, leave it alone, because setting it up again
clears its registration first.

## Go back to the LG app

1. Delete the DNS record.
2. Add the machine to the LG ThinQ app as if it were new. The app explains how to put it in setup mode.
3. In the setup app, open the **Machines** step and select **Remove**. If the machine is in `configuration.yaml`, delete its lines
   there and restart Home Assistant.

If you don't want to use LG Laundry any more, delete it in **Settings** > **Devices & services**. If you have `lg_laundry:` in
`configuration.yaml`, remove that as well and restart. Then uninstall the integration where you installed it.
