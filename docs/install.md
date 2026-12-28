# Set up your washer and dryer

In this guide you'll connect an LG washer or dryer to Home Assistant. A small web app on your computer takes you through it
in six steps. By the end, your machine shows up on a dashboard like this one:

<img src="images/card.png" width="620" alt="Two cards in Home Assistant. The washer is washing and has 38 minutes left, and the dryer is drying and has 23 minutes left.">

It takes about 15 minutes, plus a few more for each extra machine.

> [!IMPORTANT]
> A machine can only report to one place, so it stops working with the LG ThinQ app once you set it up here. If you change
> your mind, you can [go back to the app](maintenance.md#go-back-to-the-lg-app).

## Before you start

You need:

- A ThinQ washer or dryer that opens its own Wi-Fi network for the setup, with a name that starts with `LG`. Check
  [the list of known models](other-models.md#models-with-a-file) to see if yours is on it. An unlisted model connects too, but
  you may have to help Home Assistant understand its values.
- Home Assistant 2026.7 or later, and the login of an administrator.
- A computer with Wi-Fi that you can carry to the machine, so a laptop is best. The setup has been used on a Mac and tested on
  Linux. It's written for Windows as well, but nobody has tried it with a real machine there yet.
- The password of your Wi-Fi. The machines can only use a 2.4 GHz network.
- Access to your router, or to whatever handles DNS in your home, such as AdGuard Home or Pi-hole.

Your Home Assistant needs an address that doesn't change, because the machines will look for it there. You can reserve its
current address in the DHCP settings of your router.

If you use a reverse proxy, your own MQTT broker, or a separate network for smart devices, have a quick look at
[Find the setup that fits your home](homes.md) first.

## Start the app

1. Install [Node.js](https://nodejs.org), version 22.18 or later.
2. [Download this project](https://github.com/tylerfeldstein/lg-laundry-local/archive/refs/heads/main.zip) and unzip it.
3. Open a terminal in the `setup-tool` folder. On a Mac, right-click the folder and select **New Terminal at Folder**. On
   Windows, open the folder, right-click inside it, and select **Open in Terminal**.
4. Install what the app needs. You only do this once:

   ```bash
   npx pnpm install
   ```

5. Start the app:

   ```bash
   npx pnpm start
   ```

Your browser opens the first page. If it doesn't, copy the address from the terminal into your browser.

<img src="images/setup/window.webp" width="820" alt="The setup app. The washer and the six steps are on the left, and the current step is on the right.">

The washer on the left fills up as you get further, and the list below it shows which steps are done. You can select a finished
step to change something, and **Guide** at the top explains what's going on behind the scenes.

## Step 1: Sign in to Home Assistant

<img src="images/setup/sign-in.webp" width="720" alt="The step Sign in to Home Assistant, with a Home Assistant that was found on the network.">

1. Select your Home Assistant. If it isn't listed, select **Another one** and type the address you use in your browser.
2. Select **Sign in**, and log in as an administrator on the page that opens.

You come back to the setup afterwards.

## Step 2: Install LG Laundry

LG Laundry is the integration that your machines will talk to. The app offers the ways that work with your Home Assistant.

<img src="images/setup/install.webp" width="720" alt="The step Install LG Laundry, with the Marketplace selected.">

1. Choose how you want to install it. The Marketplace is the most convenient if you have it, because Home Assistant then tells
   you about updates.
2. Select **Install and restart**.

The first time you use the Marketplace, it asks for your permission on GitHub. Select **Open GitHub**, sign in, and enter the
code from the setup page:

<img src="images/setup/install-github.webp" width="720" alt="The setup page with a code to enter on GitHub.">

Home Assistant then restarts, which takes a minute or two. Wait until the page says **LG Laundry is installed**, and select
**Continue**.

## Step 3: Choose the connection

Here you choose what your machines connect to. If you don't have a reverse proxy or a broker for them, or don't know what those
are, select **Home Assistant itself**.

This step comes before DNS because the DNS record has to point to what you choose here. The test in this step goes straight to the
addresses you enter, so it works without the record.

<img src="images/setup/connection.webp" width="720" alt="The step Choose what your machines connect to, with Home Assistant itself and its address selected.">

1. Select what your machines should connect to.
2. Select the address of your Home Assistant. If you see more than one, each has a note that tells you where it came from.
3. Select **Test it**.

The app now connects the way a washer would, and you should see three check marks:

<img src="images/setup/connection-works.webp" width="720" alt="The connection works. Port 443, the certificate, and MQTT each have a check mark.">

If the test fails, the page tells you what to try. The usual reasons are Docker without the two ports
([Home Assistant in Docker](docker.md)), or another program that already uses port 443
([Use your own reverse proxy or broker](server-setup.md)).

## Step 4: Add the DNS record

Your machines look for a server called `common.lgthinq.com`. With one DNS record, that name leads to your Home Assistant.

<img src="images/setup/dns.webp" width="720" alt="The step Add the DNS record, with the name common.lgthinq.com and the address 192.168.1.20 to copy, and the button Check the record.">

1. Open the settings of your router or DNS server, and add the name and the address that the page shows.
2. Come back to the page and select **Check the record**.

If you don't know where to add it, select your DNS server under **Not sure where to add it?**, and the page shows you the way. For
AdGuard Home and Pi-hole, you can also enter your login there, and the app adds the record for you:

<img src="images/setup/dns-add.webp" width="720" alt="The steps for AdGuard Home, and below them fields for its address, user name, and password, with the button Add the record.">

Wait for four check marks and the title **The DNS record works**. A new record can take a few minutes to reach your computer.

[Add the DNS record](dns.md) has more detail for each router and DNS server, and explains what to do if your router can't do
this.

## Step 5: Connect the machine

First enter the name and password of the Wi-Fi that the machine should join, and choose its security. If you don't want to type the
name, select **Search for networks instead** and choose yours from the list. The page then fills in the security as well.

<img src="images/setup/wifi.webp" width="720" alt="The step Enter your Wi-Fi, with fields for its name, its password, and its security, and a button to search for networks.">

Now take your computer to the machine:

<img src="images/setup/setup-mode.webp" width="720" alt="The step Connect your washer or dryer. A drawing shows the button to hold for 3 seconds and the Wi-Fi symbol that starts to blink.">

1. Turn the machine on, but don't start a cycle.
2. Hold the button with the Wi-Fi symbol for about three seconds, until the symbol on the display blinks. The symbol can be hard
   to spot. It's often printed small below a button that does something else, such as **Remote Start**.
3. Wait a few seconds. The page keeps looking, and your machine appears on it by itself.
4. Select your machine, and then **Set this machine up**.

<img src="images/setup/found.webp" width="720" alt="Choose your machine. The network LGE_Washer_1a2b was found and is selected.">

Your computer switches to the machine's Wi-Fi for a moment and then back to yours. If it can't do that by itself, the page shows
you which network to join and what the password is.

The machine then joins your Wi-Fi and looks for Home Assistant. This takes a minute or two, and you don't have to do anything. The
drum on the page turns while it waits, and the page goes on by itself when the machine is there. The symbol on the machine's display
stops blinking and stays lit.

<img src="images/setup/waiting.webp" width="720" alt="Waiting for the machine. The first three steps are done, and the page waits for it in Home Assistant.">

When the machine has connected, give it a name:

<img src="images/setup/name.webp" width="720" alt="The step Name your machine, with the name Washer.">

The page now shows what the machine is doing. If it says **Waiting for**, the machine isn't online yet. It appears by itself, or you
can select **Check now**. If you have another one, select **Set up another machine**.

Turn the dial once and see whether the values are right. If one is wrong or missing, select **Check its codes**, where you can
[name the codes that LG Laundry doesn't know](other-models.md).

## Step 6: Choose where to see it

<img src="images/setup/finish.webp" width="720" alt="The step Choose where to see your machines, with a dashboard page and running cycles on phones selected.">

1. Choose whether you want a new dashboard page called **Laundry**, or would rather add the cards to a dashboard you already have.
2. Choose whether running cycles should appear on your phones.
3. Select **Finish**.

<img src="images/setup/complete.webp" width="720" alt="Setup is complete. The washer is connected, and there is a link to its dashboard page.">

If you chose your phones, you can try it here. Choose one, select **Play a sample cycle**, and lock the device. Your
machines don't do anything, and you decide when the sample goes on to the next stage and when it's done.

<img src="images/setup/sample.webp" width="720" alt="A sample cycle on My iPhone, with its four stages. The buttons say Go to the next stage and Finish the cycle.">

You can now select **Close the setup**, and press Ctrl+C in the terminal. Start the app again whenever you want to change
something.

## What's next

- [Look after your setup](maintenance.md) covers updates and explains which folder in Home Assistant you should keep.
- [Keep your machines off the internet](no-internet.md) shows how to make sure that nothing gets out to LG.
- [The laundry card](card.md) shows how to change the look of the cards.
- [Your laundry on your phone](phones.md) explains what your phone shows, and has an automation that tells you when a load is done.
- [Troubleshooting](troubleshooting.md) can help if the machine doesn't show up.
