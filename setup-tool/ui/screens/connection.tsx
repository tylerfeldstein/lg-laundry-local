import { useState } from 'react'
import caddy from '../../../examples/own-servers/Caddyfile?raw'
import acl from '../../../examples/own-servers/mosquitto/acl?raw'
import mosquitto from '../../../examples/own-servers/mosquitto/lg-thinq.conf?raw'
import nginx from '../../../examples/own-servers/nginx.conf?raw'
import traefik from '../../../examples/own-servers/traefik.yaml?raw'
import type { Candidate, State } from '../../src/web/state.ts'
import type { Go } from '../app.tsx'
import { rows } from '../checks.ts'
import {
  Actions,
  Button,
  Choices,
  More,
  Notice,
  Rows,
  Screen,
  Section,
  Snippet,
  Steps,
  TextField,
} from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { Logo, type LogoName } from '../components/logo.tsx'
import { PORTS } from '../help.tsx'
import { useJob, useSetup } from '../setup.ts'

type Way = 'built-in' | 'proxy' | 'broker'
const PROXIES = {
  nginx: ['nginx, or the NGINX app of Home Assistant', nginx, 'nginx'],
  caddy: ['Caddy', caddy, 'caddy'],
  traefik: ['Traefik', traefik, 'traefik'],
  other: ['Another one', '', 'server'],
} as const satisfies Record<string, [string, string, LogoName]>
type Proxy = keyof typeof PROXIES
const OTHER = 'other'
const MQTT_NAME = 'lg-mqtt.home.arpa'

/** What Home Assistant's settings say, or null while nobody has decided anything. */
function wayNow(s: State): Way | null {
  const now = s.home?.settings
  if (now?.mqtt_server && !now.mqtt_server.includes('common.lgthinq.com')) return 'broker'
  if (now?.https_port === 0) return 'proxy'
  return s.address ? 'built-in' : null
}

const WHY: Record<Candidate['why'], (name: string) => string> = {
  announced: (name) => `Home Assistant announces this address on your network${name ? `, as “${name}”` : ''}.`,
  opened: () => 'You opened Home Assistant with this address.',
  'opened-by-name': (name) =>
    `${name} leads here. If a reverse proxy answers to that name, this is the proxy’s address.`,
  reported: () =>
    'Home Assistant says that it has this address. In a container with a network of its own, it is the container’s, which your machines can’t reach.',
}

export function Connection({ go }: { go: Go }) {
  const state = useSetup()
  const { home, records, connection, address, candidates, error } = state
  const settings = home?.settings
  const test = useJob('connection')
  const save = useJob('settings')
  const trust = useJob('trust')
  const saved = wayNow(state)

  const [way, setWay] = useState<Way | null>(saved)
  const [broker, setBroker] = useState(settings?.mqtt_server?.replace(/^\w+:\/\//, '') ?? '')
  const [brokerAddress, setBrokerAddress] = useState(
    records.find((r) => settings?.mqtt_server?.includes(r.name))?.address ?? '',
  )
  const [port443, setPort443] = useState<'home' | 'proxy' | null>(
    saved === 'broker' ? (settings?.https_port === 0 ? 'proxy' : 'home') : null,
  )
  const [picked, setPicked] = useState<string | null>(
    address ? (candidates.some((c) => c.address === address) ? address : OTHER) : null,
  )
  const [typed, setTyped] = useState(address)
  const [front, setFront] = useState(settings?.https_port === 0 ? (records[0]?.address ?? '') : '')
  const [proxy, setProxy] = useState<Proxy | null>(null)
  const [problem, setProblem] = useState('')
  const [open, setOpen] = useState(false)

  const isProxy = way === 'proxy' || (way === 'broker' && port443 === 'proxy')
  const own = (candidates.length === 0 || picked === OTHER ? typed : (picked ?? '')).trim()
  const second = way === 'proxy' && !!front && !!own && front !== own
  const yaml = settings?.yaml ?? false
  const changed =
    way !== null &&
    (way !== (saved ?? 'built-in') ||
      (way === 'broker' &&
        (`ssl://${broker}` !== settings?.mqtt_server || (port443 === 'proxy') !== (settings?.https_port === 0))) ||
      (way === 'proxy' && second !== !!settings?.mqtt_host))
  const ok = connection.ok && !changed && !open
  const started = connection.checks.some((c) => c.state !== 'waiting')

  const missing = !way
    ? 'Choose what your machines should connect to.'
    : way === 'broker' && !broker
      ? 'Enter the name and port of your broker.'
      : way === 'broker' && !brokerAddress
        ? 'Enter the address of your broker.'
        : way === 'broker' && !port443
          ? 'Choose what has port 443.'
          : isProxy && !front
            ? 'Enter the address of your proxy.'
            : !own
              ? 'Choose the address of Home Assistant, or enter it.'
              : ''
  const input = { own, front: isProxy ? front : '', brokerAddress: way === 'broker' ? brokerAddress : '' }
  const run = async (saving: boolean) => {
    setProblem(missing)
    if (missing) return
    const answer = saving
      ? await save.start({ ...input, proxy: isProxy, broker: way === 'broker' ? broker : '' })
      : await test.start(input)
    if (answer.ok) setOpen(false)
  }

  if (save.busy || trust.busy)
    return (
      <Screen
        title="Saving in Home Assistant"
        lead="It restarts once, which takes a minute or two. Leave this page open."
      >
        <Rows rows={[{ state: 'running', name: `${state.doing}…` }]} />
      </Screen>
    )

  if (ok)
    return (
      <Screen
        title="Your machines can get in"
        lead="This computer connected like a washer or dryer does: to port 443 for its setup, then to the MQTT broker."
      >
        <Rows rows={rows(connection.checks)} />
        <Actions main>
          <Button kind="main" onClick={() => go('dns')}>
            Continue
          </Button>
          <Button kind="quiet" busy={test.busy} onClick={() => run(false)}>
            Test again
          </Button>
          <Button kind="quiet" onClick={() => setOpen(true)}>
            Change the connection
          </Button>
        </Actions>
      </Screen>
    )

  return (
    <Screen
      title="How your machines get in"
      lead="A washer or dryer connects like it would to LG: to port 443 for its setup, then to an MQTT broker. Say what they find there, and the setup tests it."
    >
      <Choices
        label="What should your machines connect to?"
        value={way}
        onPick={setWay}
        options={[
          {
            key: 'built-in',
            logo: <Logo name="home" />,
            name: 'Home Assistant itself',
            about:
              'LG Laundry brings its own MQTT server for them. It works without a broker, and next to the Mosquitto app or any other. Port 443 has to be free on Home Assistant’s computer.',
          },
          {
            key: 'proxy',
            logo: <Logo name="server" />,
            name: 'A reverse proxy',
            about: 'If nginx, Caddy, Traefik or the like already has port 443. MQTT still goes to Home Assistant.',
          },
          {
            key: 'broker',
            logo: <Logo name="mosquitto" />,
            name: 'My own MQTT broker',
            about:
              'Only one whose configuration you can change. The Mosquitto app of Home Assistant can’t be used for this.',
          },
        ]}
      />
      {way === 'broker' && (
        <>
          {home?.supervised && (
            <Notice title="The Mosquitto app of Home Assistant doesn’t work for this">
              <p>
                It turns away anything without a user name, and the machines have none. Choose{' '}
                <b className="font-strong">Home Assistant itself</b> instead: LG Laundry takes the machines, and the app
                stays as it is for your other devices.
              </p>
            </Notice>
          )}
          {!home?.mqtt && (
            <Notice tone="bad" title="Home Assistant isn’t connected to a broker yet">
              <p>Add the MQTT integration with your broker first, under Settings &gt; Devices &amp; services.</p>
            </Notice>
          )}
          <TextField
            label="Name and port of the broker"
            hint={`A name, not an address, such as ${MQTT_NAME}:8883. It can be a new one: it gets a DNS record in the next step.`}
            code
            value={broker}
            onChange={(e) => setBroker(e.target.value.trim())}
          />
          <TextField
            label="Address of the broker"
            hint="The IP address of the computer it runs on. That can be another one than Home Assistant’s."
            code
            inputMode="decimal"
            value={brokerAddress}
            onChange={(e) => setBrokerAddress(e.target.value.trim())}
          />
          <Choices
            label="What has port 443?"
            value={port443}
            onPick={setPort443}
            options={[
              { key: 'home', logo: <Logo name="home" />, name: 'Nothing yet, so LG Laundry can take it' },
              { key: 'proxy', logo: <Logo name="server" />, name: 'My reverse proxy' },
            ]}
          />
        </>
      )}
      {isProxy && (
        <TextField
          label="Address of the proxy"
          hint="The IP address of the computer it runs on. That can be another one than Home Assistant’s."
          code
          inputMode="decimal"
          value={front}
          onChange={(e) => setFront(e.target.value.trim())}
        />
      )}
      {way && candidates.length > 0 && (
        <Choices
          label="Which address does Home Assistant have in your network?"
          value={picked}
          onPick={setPicked}
          options={[
            ...candidates.map((c) => ({ key: c.address, name: c.address, about: WHY[c.why](c.name) })),
            { key: OTHER, name: 'Another address' },
          ]}
        />
      )}
      {way && (candidates.length === 0 || picked === OTHER) && (
        <TextField
          label={candidates.length > 0 ? 'The other address' : 'Address of Home Assistant'}
          hint="The IP address of the computer it runs on."
          code
          inputMode="decimal"
          value={typed}
          onChange={(e) => setTyped(e.target.value.trim())}
        />
      )}

      {way !== null && way !== 'built-in' && !changed && (
        <OwnServer {...{ isProxy, proxy, setProxy, own, isBroker: way === 'broker' }} />
      )}
      {changed && yaml && (
        <Notice title="These settings are in your configuration.yaml">
          <p>Change them there, restart Home Assistant, sign in again in the first step, then test.</p>
          <Snippet
            about="configuration.yaml"
            text={[
              'lg_laundry:',
              ...(way === 'broker' ? [`  mqtt_server: ssl://${broker}`] : []),
              ...(second ? [`  mqtt_host: ${MQTT_NAME}`] : []),
              isProxy
                ? '  https_port: 0'
                : way === 'broker'
                  ? '  https_port: 443'
                  : '  # neither mqtt_server, mqtt_host nor https_port',
            ].join('\n')}
          />
        </Notice>
      )}

      {started && !changed && <Rows rows={rows(connection.checks)} />}
      <Failure
        of={['connection', 'settings', 'trust']}
        problem={problem || test.problem || save.problem || trust.problem}
      />
      <Actions main>
        {state.untrusted?.here && !changed && (
          <Button kind="main" disabled={trust.blocked} onClick={() => trust.start()}>
            Trust {state.untrusted.address} and restart
          </Button>
        )}
        {changed ? (
          !yaml && (
            <Button kind="main" disabled={save.blocked} onClick={() => run(true)}>
              Save and restart Home Assistant
            </Button>
          )
        ) : (
          <Button
            kind={state.untrusted?.here ? 'plain' : 'main'}
            busy={test.busy}
            disabled={test.blocked}
            onClick={() => run(false)}
          >
            {error?.job === 'connection' ? 'Test again' : 'Test it'}
          </Button>
        )}
        {open && (
          <Button kind="quiet" onClick={() => setOpen(false)}>
            Leave it as it is
          </Button>
        )}
      </Actions>

      <div>
        {!home?.supervised && (
          <More title="Home Assistant runs in Docker">
            <p>
              With <span className="font-code">network_mode: host</span> there is nothing to do. With a network of its
              own, the container has to publish two more ports. Add them, and create the container again.
            </p>
            <Snippet about="compose.yaml, without network_mode: host" text={PORTS} />
          </More>
        )}
        <More title="The address has to stay the same">
          <p>
            Reserve it in your router’s DHCP settings. If it changes, the machines don’t find Home Assistant any more
            until the DNS record is corrected.
          </p>
        </More>
        <More title="My machines are on a separate network">
          <p>
            On an IoT or guest network with a firewall in between, let them reach{' '}
            {(isProxy ? front : own) || 'Home Assistant'} on port 443, and{' '}
            {way === 'broker'
              ? `your broker on ${broker.split(':')[1] || 'its port'}`
              : `${own || 'Home Assistant'} on port 8886`}
            . They also need your DNS server, on port 53. They need nothing else, not even the internet. This computer
            can’t test that from here: it shows when the first machine appears.
          </p>
        </More>
      </div>
    </Screen>
  )
}

function OwnServer({
  isProxy,
  isBroker,
  proxy,
  setProxy,
  own,
}: {
  isProxy: boolean
  isBroker: boolean
  proxy: Proxy | null
  setProxy: (proxy: Proxy) => void
  own: string
}) {
  return (
    <Section title="Now your own server">
      <p className="max-w-text">
        This part is on a system that the setup can’t reach. Do these steps there, then test it.
      </p>
      <Steps>
        <li>
          Copy <span className="font-code">server.crt</span> and <span className="font-code">server.key</span> from the
          folder <span className="font-code">lg_laundry_ca</span>, next to configuration.yaml. Do it after the restart,
          because they are made for the names you chose. The key is a secret, so keep it readable for that server only.
        </li>
        <li>Add the settings below, with your own paths.</li>
        <li>Restart or reload that server.</li>
      </Steps>
      {isProxy && (
        <Choices
          label="Which proxy is it?"
          value={proxy}
          onPick={setProxy}
          tiles
          options={Object.entries(PROXIES).map(([key, [name, , logo]]) => ({
            key: key as Proxy,
            name,
            logo: <Logo name={logo} />,
          }))}
        />
      )}
      {isProxy && proxy === 'other' && (
        <div className="grid max-w-text gap-2">
          <p>It has to do this:</p>
          <ul className="grid list-disc gap-2 pl-5">
            <li>
              Answer https://common.lgthinq.com on port 443, with TLS 1.2 allowed and with those two certificate files.
              A certificate from Let’s Encrypt doesn’t work.
            </li>
            <li>
              Pass <span className="font-code">/route</span>, <span className="font-code">/route/certificate</span> and{' '}
              <span className="font-code">/device/</span> to {own || 'Home Assistant'} on port 8123, and keep the name
              common.lgthinq.com in the Host header.
            </li>
            <li>
              Leave X-Forwarded-For out, or be one of Home Assistant’s trusted proxies. Not redirect, and not ask for a
              login.
            </li>
          </ul>
        </div>
      )}
      {isProxy && proxy && proxy !== 'other' && (
        <Snippet
          about={`For ${PROXIES[proxy][0]}`}
          text={PROXIES[proxy][1].replaceAll('192.168.1.20', own || '192.168.1.20')}
        />
      )}
      {isBroker && (
        <>
          <Snippet about="mosquitto.conf, for version 2.1 and later" text={mosquitto} />
          <Snippet about="Mosquitto’s ACL file" text={acl} />
          <Notice title="No ACL file yet?">
            <p>
              With one, every user loses all topics that aren’t listed in it. First add{' '}
              <span className="font-code">user</span> and <span className="font-code">topic readwrite #</span> for each
              user you have.
            </p>
          </Notice>
          <p className="max-w-text text-small text-ink-soft">
            The test can’t see the ACL. Whether it is right shows when the first machine appears in Home Assistant.
          </p>
        </>
      )}
    </Section>
  )
}
