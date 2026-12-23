import { Download } from 'lucide-react'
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
  Fields,
  Help,
  More,
  Notice,
  Rows,
  Screen,
  Section,
  Snippet,
  Steps,
  TextField,
} from '../components/basics.tsx'
import { Failure, Result } from '../components/failure.tsx'
import { Logo, type LogoName } from '../components/logo.tsx'
import { PORTS } from '../help.tsx'
import { download, useJob, useSetup } from '../setup.ts'

type Way = 'built-in' | 'proxy' | 'broker'
const PROXIES = {
  nginx: ['nginx, or the NGINX app of Home Assistant', nginx, 'nginx'],
  caddy: ['Caddy', caddy, 'caddy'],
  traefik: ['Traefik', traefik, 'traefik'],
  other: ['Another one', '', 'server'],
} as const satisfies Record<string, [string, string, LogoName]>
type Proxy = keyof typeof PROXIES
const NAMES = {
  nginx: { name: 'nginx', where: 'to its configuration' },
  caddy: { name: 'Caddy', where: 'to your Caddyfile' },
  traefik: { name: 'Traefik', where: 'to its dynamic configuration, for example as a new file for the file provider' },
} as const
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

const ADDRESS =
  'The IP address or the name of the system it runs on, which doesn’t have to be the one that runs Home Assistant.'

export function Connection({ go }: { go: Go }) {
  const state = useSetup()
  const { home, records, connection, address, names, candidates, error } = state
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
  const at = (entry: string) => names[entry] ?? entry
  const second = way === 'proxy' && !!front && !!own && at(front) !== at(own)
  const leads = (entry: string, hint: string) => (names[entry] ? `${entry} leads to ${names[entry]}.` : hint)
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
        lead="Home Assistant restarts once to use the new settings. That takes a minute or two, so keep this page open."
      >
        <Rows rows={[{ state: 'running', name: `${state.doing}…` }]} />
      </Screen>
    )

  if (ok)
    return (
      <Screen
        title="The connection works"
        lead="This computer went through the same steps as a washer or dryer would. It asked on port 443, and then connected to the MQTT broker."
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
      title="Choose what your machines connect to"
      lead="A washer or dryer first asks a server on port 443 where its MQTT broker is, and then connects to that broker. Choose what should answer in your home. The setup tests it right away, without DNS. The DNS record comes next, because it has to point to what you choose here."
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
              'LG Laundry has an MQTT server built in, so you don’t need a broker, and one you already have can stay as it is. Port 443 has to be free on the system that runs Home Assistant. If you don’t know whether it is, choose this and the test will tell you.',
          },
          {
            key: 'proxy',
            logo: <Logo name="server" />,
            name: 'A reverse proxy',
            about:
              'Choose this if nginx, Caddy, Traefik, or something similar already uses port 443. MQTT still goes to Home Assistant.',
          },
          {
            key: 'broker',
            logo: <Logo name="mosquitto" />,
            name: 'My own MQTT broker',
            about:
              'You need to be able to change its configuration. The Mosquitto app of Home Assistant won’t work, because it refuses clients without a user name.',
          },
        ]}
      />
      {way === 'broker' && (
        <>
          {home?.supervised && (
            <Notice title="The Mosquitto app of Home Assistant doesn’t work for this">
              <p>
                It only accepts clients with a user name, and LG’s machines don’t send one. Choose{' '}
                <b className="font-strong">Home Assistant itself</b> instead. Your other devices can keep using the app.
              </p>
            </Notice>
          )}
          {!home?.mqtt && (
            <Notice tone="bad" title="Home Assistant isn’t connected to a broker yet">
              <p>Add the MQTT integration with your broker first, under Settings &gt; Devices &amp; services.</p>
            </Notice>
          )}
          <Fields>
            <TextField
              label="Name and port of the broker"
              hint={`This has to be a name, such as ${MQTT_NAME}:8883. You can make one up, because you’ll add a DNS record for it in the next step.`}
              code
              value={broker}
              onChange={(e) => setBroker(e.target.value.trim())}
            />
            <TextField
              label="Address of the broker"
              hint={leads(brokerAddress, ADDRESS)}
              code
              inputMode="url"
              value={brokerAddress}
              onChange={(e) => setBrokerAddress(e.target.value.trim())}
            />
          </Fields>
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
          hint={leads(front, ADDRESS)}
          code
          inputMode="url"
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
          hint={leads(own, 'The IP address or the name of the system it runs on.')}
          code
          inputMode="url"
          value={typed}
          onChange={(e) => setTyped(e.target.value.trim())}
        />
      )}

      {way !== null && way !== 'built-in' && !changed && (
        <OwnServer {...{ isProxy, proxy, setProxy, own: at(own), isBroker: way === 'broker' }} />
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
      <Result of={['connection']}>
        {started && !changed && <Rows rows={rows(connection.checks)} />}
        <Failure
          of={['connection', 'settings', 'trust']}
          problem={problem || test.problem || save.problem || trust.problem}
        />
      </Result>

      <Help>
        {!home?.supervised && (
          <More title="Home Assistant runs in Docker">
            <p>
              With <span className="font-code">network_mode: host</span> you can skip this. Otherwise the container has
              to publish two more ports. Add them to your compose file and recreate the container.
            </p>
            <Snippet about="compose.yaml, without network_mode: host" text={PORTS} />
          </More>
        )}
        <More title="The address has to stay the same">
          <p>
            Reserve it in your router’s DHCP settings. If it ever changes, your machines can’t find Home Assistant until
            you correct the DNS record.
          </p>
        </More>
        <More title="My machines are on a separate network">
          <p>
            On an IoT or guest network with a firewall in between, let them reach{' '}
            {(isProxy ? front : own) || 'Home Assistant'} on port 443, and{' '}
            {way === 'broker'
              ? `your broker on ${broker.split(':')[1] || 'its port'}`
              : `${own || 'Home Assistant'} on port 8886`}
            . They also need your DNS server, on port 53. They don’t need internet access. The setup can’t test that
            firewall from this computer, so you’ll find out when you set up the first machine.
          </p>
        </More>
      </Help>
    </Screen>
  )
}

function Files() {
  const [problem, setProblem] = useState('')
  return (
    <>
      <div className="flex flex-wrap gap-3">
        {(['server.crt', 'server.key'] as const).map((file) => (
          <Button key={file} icon={Download} onClick={async () => setProblem(await download(file))}>
            {file}
          </Button>
        ))}
      </div>
      {problem && <Notice tone="bad" title={problem} />}
      <p className="text-small text-ink-soft">
        Home Assistant also has them on its own system, in the folder <span className="font-code">lg_laundry_ca</span>{' '}
        next to configuration.yaml.
      </p>
    </>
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
  const servers = [isProxy && 'proxy', isBroker && 'broker'].filter(Boolean).join(' and your ')
  return (
    <Section
      title={`Set up ${isProxy ? 'your proxy' : ''}${isProxy && isBroker ? ' and ' : ''}${isBroker ? 'your broker' : ''}`}
    >
      <p className="max-w-text">
        This part doesn’t happen on this page. Your {servers} {isProxy && isBroker ? 'need' : 'needs'} two files and a
        few settings, and you add them there yourself. Afterwards, come back here and test it.
      </p>
      {isProxy && (
        <Choices
          label="Which proxy do you use?"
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
      {isProxy && !proxy ? (
        <p className="max-w-text text-small text-ink-soft">Choose one, and you’ll see what to do there.</p>
      ) : (
        <Steps>
          <li>
            <div className="grid justify-items-start gap-3">
              <p>
                Download the certificate and its key, and put both where your {servers} can read them. The key is like a
                password, so don’t share it.
              </p>
              <Files />
            </div>
          </li>
          <li>
            {isProxy &&
              proxy &&
              proxy !== 'other' &&
              `Add the settings for ${NAMES[proxy].name} below ${NAMES[proxy].where}. `}
            {isProxy && proxy === 'other' && 'Set your proxy up as described below. '}
            {isBroker && 'Add the settings for Mosquitto below to its mosquitto.conf and its ACL file. '}
            {proxy === 'other' && !isBroker
              ? ''
              : 'Change the paths of the certificate and the key to where you put the two files.'}
          </li>
          <li>Restart your {servers}, and then select Test it.</li>
        </Steps>
      )}
      {isProxy && proxy === 'other' && (
        <div className="grid max-w-text gap-2">
          <p>Your proxy needs to do the following:</p>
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
          about={`Settings for ${NAMES[proxy].name}`}
          text={PROXIES[proxy][1].replaceAll('192.168.1.20', own || '192.168.1.20')}
        />
      )}
      {isBroker && (
        <>
          <Snippet about="mosquitto.conf, for version 2.1 and later" text={mosquitto} />
          <Snippet about="Mosquitto’s ACL file" text={acl} />
          <Notice title="No ACL file yet?">
            <p>
              Once you add one, your existing users can only use the topics listed in it. To keep them working, first
              add <span className="font-code">user</span> and <span className="font-code">topic readwrite #</span> for
              each user you have.
            </p>
          </Notice>
          <p className="max-w-text text-small text-ink-soft">
            The test can’t check the ACL, so you’ll find out whether it’s right when you set up the first machine.
          </p>
        </>
      )}
    </Section>
  )
}
