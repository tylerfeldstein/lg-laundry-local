# Security policy

## Which version gets fixes

The newest one, which is what is on the `main` branch. Update first and see whether the problem is still there. [Look after your
setup](docs/maintenance.md#update-lg-laundry) shows how, for the integration and for the setup app.

## Report a problem

Please don't open an issue for a security problem, because everybody could read it before there is a fix.
[Report it privately on GitHub](https://github.com/tylerfeldstein/lg-laundry-local/security/advisories/new) instead. If you have no GitHub
account, use the Contact page of [tylerfeldstein.us](https://tylerfeldstein.us).

It helps to know:

- the versions of Home Assistant and LG Laundry (local)
- whether the machines connect to the built-in server, your own proxy, or your own Mosquitto
- what somebody could do, and what they need for it, such as being in your network
- the steps that show it

Leave out your passwords, and the keys in `lg_laundry_ca`. I don't need them.

I look after this in my spare time. I'll answer you there, work out the fix with you, and publish it with a security advisory. The advisory
names you if you'd like that.

## What belongs here

- Someone in your network can get further than the machines' own messages, for example into Home Assistant.
- A message to the built-in server makes the integration or Home Assistant stop.
- Another computer, or a website that is open in your browser, can use the setup app.
- A password, a token, a complete machine id or the name of your Wi-Fi ends up in a log or a diagnostics file.
- A key of the certificate authority can be read by somebody who shouldn't.

Two limits are known, and [How it works](docs/how-it-works.md#limitations-and-security) describes them. The machines connect without a
password, so somebody in your network who knows a machine's id could send a false status for it. And whoever has the key of the certificate
authority could sign certificates with it, which is why you shouldn't install that authority on a phone or computer.

Report a problem in Home Assistant itself [to Home Assistant](https://www.home-assistant.io/security/), and one in the machines or the ThinQ
app to LG.
