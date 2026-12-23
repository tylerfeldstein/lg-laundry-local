// What to do about each thing that can go wrong. The keys are the `help` of a Problem (src/check.ts) and the `code` of a
// Refused (src/web/home.ts).
import type { ReactNode } from 'react'
import type { State } from '../src/web/state.ts'
import { Snippet, Steps } from './components/basics.tsx'

type Help = { title: string; body?: (s: State) => ReactNode }

const address = (s: State) => s.records[0]?.address || 'Home Assistant’s address'
export const PORTS = `services:
  homeassistant:
    ports:
      - "443:443"
      - "8886:8886"
      # and the ones you have, such as 8123:8123`

export const HELP: Record<string, Help> = {
  'no-address': {
    title: 'This computer doesn’t get the record',
    body: () => (
      <Steps>
        <li>Check that the record is saved and turned on in your DNS server.</li>
        <li>
          Turn off a VPN, iCloud Private Relay, and private or secure DNS on this computer. These can bypass your DNS
          server.
        </li>
        <li>Check again. Your computer may remember the old answer for up to five minutes.</li>
      </Steps>
    ),
  },
  'not-home': {
    title: 'The name still leads to LG',
    body: () => (
      <Steps>
        <li>Check that the record is saved and turned on in your DNS server.</li>
        <li>
          Turn off a VPN, iCloud Private Relay, and private or secure DNS on this computer. These can bypass your DNS
          server.
        </li>
        <li>If your router hands out two DNS servers, both need the record. A device may ask either of them.</li>
        <li>Check again. Your computer may remember the old answer for up to five minutes.</li>
      </Steps>
    ),
  },
  'other-dns': {
    title: 'The record is right, but this computer asks another DNS server',
    body: () => (
      <Steps>
        <li>In your router’s DHCP settings, enter the server with the record as the only DNS server.</li>
        <li>Disconnect this computer from the network and connect it again, so that it gets the new setting.</li>
        <li>Check again.</li>
      </Steps>
    ),
  },
  ttl: {
    title: 'The record is right, but has a lifetime of 0',
    body: () => (
      <>
        <p>
          Some machines ignore a record without a lifetime. Pi-hole, dnsmasq, and OpenWrt create them that way by
          default. You can set a lifetime and check again, or continue and come back here if the machine doesn’t appear.
        </p>
        <Snippet
          about="Pi-hole, in a terminal on it. In Docker, put docker exec and the container’s name in front"
          text={'pihole-FTL --config misc.dnsmasq_lines \'["local-ttl=300"]\''}
        />
        <Snippet about="dnsmasq.conf" text="local-ttl=300" />
        <Snippet
          about="OpenWrt, in a terminal on the router"
          text={"uci set dhcp.@dnsmasq[0].local_ttl='300'\nuci commit dhcp\n/etc/init.d/dnsmasq restart"}
        />
      </>
    ),
  },
  port: {
    title: 'Nothing answers on port 443',
    body: (s) => (
      <>
        <p>
          Your machines always use port 443. Check <span className="font-code">{address(s)}</span>: it has to be the
          system that runs Home Assistant, or your proxy.
        </p>
        {s.home?.supervised ? (
          <p>
            Another app in Home Assistant may have the port, such as NGINX or Caddy. The log under Settings &gt; System
            &gt; Logs then says that LG Laundry couldn’t open it. If so, choose{' '}
            <b className="font-strong">A reverse proxy</b> on this page.
          </p>
        ) : (
          <>
            <p>
              With Home Assistant in Docker, the container has to use the host’s network, or publish both ports. If
              something else has port 443 there, choose <b className="font-strong">A reverse proxy</b> on this page.
            </p>
            <Snippet about="compose.yaml, without network_mode: host" text={PORTS} />
          </>
        )}
        <p>A firewall between this computer and Home Assistant can also cause this.</p>
      </>
    ),
  },
  'mac-permission': {
    title: 'macOS keeps this app off your network',
    body: () => (
      <Steps>
        <li>Open System Settings &gt; Privacy &amp; Security &gt; Local Network.</li>
        <li>Turn it on for the app you started the setup from, such as Terminal.</li>
        <li>Check again. If it still fails, quit that app and start the setup again.</li>
      </Steps>
    ),
  },
  certificate: {
    title: 'The certificate isn’t the one LG Laundry made',
    body: () => (
      <p>
        Copy <span className="font-code">server.crt</span> and <span className="font-code">server.key</span> again from
        the folder <span className="font-code">lg_laundry_ca</span>, next to configuration.yaml, and restart what uses
        them.
      </p>
    ),
  },
  'other-server': {
    title: 'Something else answers on port 443',
    body: () => (
      <p>
        This is probably a reverse proxy or another website. Choose <b className="font-strong">A reverse proxy</b> on
        this page to get the settings for it. If you did already, it doesn’t pass the name common.lgthinq.com on yet.
      </p>
    ),
  },
  forwarded: {
    title: 'Home Assistant doesn’t trust your proxy',
    body: ({ untrusted }) =>
      untrusted?.here ? (
        <p>
          Your proxy adds an X-Forwarded-For header. Home Assistant only accepts that from proxies on its list, and{' '}
          <span className="font-code">{untrusted.address}</span> isn’t on it. If that is your proxy, the setup can add
          it.
        </p>
      ) : (
        <>
          <p>
            Your proxy adds an X-Forwarded-For header. Home Assistant only accepts that from proxies on its list. Add
            yours as shown below, restart Home Assistant, and test again. You can also configure the proxy to leave the
            header out.
          </p>
          <Snippet
            about="configuration.yaml"
            text={`http:\n  use_x_forwarded_for: true\n  trusted_proxies:\n    - ${untrusted?.address ?? 'address of your proxy'}`}
          />
        </>
      ),
  },
  mqtt: {
    title: 'The MQTT connection can’t be made',
    body: (s) =>
      s.home?.settings?.mqtt_server ? (
        <p>
          Check that your broker listens on that port with TLS, and that it uses{' '}
          <span className="font-code">server.crt</span> and <span className="font-code">server.key</span> from the
          folder lg_laundry_ca.
        </p>
      ) : (
        <>
          <p>Port 8886 on Home Assistant has to be reachable. A firewall may block it.</p>
          {!s.home?.supervised && <Snippet about="compose.yaml, without network_mode: host" text={PORTS} />}
        </>
      ),
  },
  'mqtt-refused': {
    title: 'The broker refused the connection',
    body: () => (
      <p>
        Your machines connect without a user name, so their listener has to allow that. The settings for it are on this
        page. The Mosquitto app of Home Assistant doesn’t have this option. If that’s your broker, choose{' '}
        <b className="font-strong">Home Assistant itself</b>.
      </p>
    ),
  },
  'not-arrived': {
    title: 'The machine hasn’t reached Home Assistant',
    body: (s) => (
      <>
        <p>The Wi-Fi symbol on the machine tells you where to look.</p>
        <Steps>
          <li>
            <b className="font-strong">It still blinks, or it is off:</b> the machine isn’t on your Wi-Fi. Check the
            password, and that the Wi-Fi has 2.4 GHz and WPA2. Then set it up again.
          </li>
          <li>
            <b className="font-strong">It is lit:</b> the machine is on your Wi-Fi but doesn’t find Home Assistant. It
            may get another DNS server than this computer, for example on a guest or IoT network. Look at that network’s
            DHCP settings.
          </li>
          <li>
            <b className="font-strong">On a network of its own:</b> the firewall has to let it reach{' '}
            <span className="font-code">{address(s)}</span> on port 443, and the MQTT port (
            {s.home?.settings?.mqtt_server ? 'your broker’s' : '8886'}).
          </li>
          {s.home?.settings?.mqtt_server && (
            <li>
              <b className="font-strong">With your own broker:</b> its ACL can’t be checked from here. Its log shows
              whether the machine connected.
            </li>
          )}
        </Steps>
        <p>You can leave this page open. The machine appears here when it connects.</p>
      </>
    ),
  },
  offline: {
    title: 'This computer isn’t back on your network',
    body: () => <p>Join your own Wi-Fi again, and the machine will appear here.</p>,
  },
  'signed-out': {
    title: 'Home Assistant ended the sign-in',
    body: () => <p>Go back to the first step and sign in again.</p>,
  },
  config: {
    title: 'Home Assistant’s configuration has an error',
    body: () => (
      <p>
        Home Assistant is still running, because the setup checks the configuration before a restart. Correct the file,
        then try again.
      </p>
    ),
  },
  'not-started': {
    title: 'LG Laundry didn’t start',
    body: () => <p>Settings &gt; Devices &amp; services in Home Assistant shows the reason next to LG Laundry.</p>,
  },
}
