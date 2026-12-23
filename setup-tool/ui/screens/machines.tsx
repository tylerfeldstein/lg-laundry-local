import { useState } from 'react'
import type { Security } from '../../src/args.ts'
import type { Kind, Machine, NewMachine } from '../../src/web/home.ts'
import type { Stage, State } from '../../src/web/state.ts'
import type { Go } from '../app.tsx'
import {
  Actions,
  Button,
  Choices,
  More,
  Notice,
  type Row,
  Rows,
  Screen,
  SelectField,
  Steps,
  TextField,
  Values,
} from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { MachinePicture } from '../components/machine.tsx'
import { Panel } from '../components/panel.tsx'
import { send, useAtOnce, useJob, useSetup } from '../setup.ts'

const OTHER = ' other'
const SECURITY: readonly (readonly [Security, string])[] = [
  ['WPA2_PSK', 'WPA2, or WPA2 and WPA3'],
  ['WPA3_SAE', 'Only WPA3'],
  ['WPA_PSK', 'WPA'],
  ['OPEN', 'No password'],
]

type Wifi = { ssid: string; password: string; security: Security }
// Kept while the page is open, for the second machine.
let remembered: Wifi | null = null

export function Machines({ go }: { go: Go }) {
  const state = useSetup()
  const { machines, arrivals, stage, job } = state
  const [wifi, setWifi] = useState<Wifi | null>(remembered)
  const [another, setAnother] = useState(false)
  // The one that gets a name: a new one, or one that gets another name.
  const [naming, setNaming] = useState<string | null>(null)
  const known = machines.length + arrivals.length > 0

  if (job === 'machine' || stage === 'arriving') return <Progress state={state} />
  const id = naming ?? (stage === 'arrived' ? arrivals[0]?.id : undefined)
  const named = machines.find((m) => m.id === id)
  const machine = named ?? arrivals.find((a) => a.id === id)
  const list = () => {
    if (stage) void send('cancel')
    setNaming(null)
    setAnother(false)
  }
  if (machine) return <Name key={machine.id} machine={machine} now={named?.name ?? null} onDone={list} />
  if (known && !another) return <Overview onMore={() => setAnother(true)} onName={setNaming} go={go} />
  if (!wifi)
    return (
      <HomeWifi
        onDone={(w) => {
          remembered = w
          setWifi(w)
        }}
        onBack={known ? list : null}
      />
    )
  return <Connect wifi={wifi} onWifi={() => setWifi(null)} onBack={known ? list : null} />
}

const minutes = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m} min`)
function about(m: Machine): string {
  if (!m.connected) return 'Not connected. It connects as soon as it has power and Wi-Fi.'
  const status = m.state
    ? m.state.charAt(0).toUpperCase() + m.state.slice(1).replaceAll('_', ' ')
    : 'Connected. Turn it on to see its status.'
  return m.remaining ? `${status}, ${minutes(m.remaining)} left` : status
}

function Overview({ onMore, onName, go }: { onMore: () => void; onName: (id: string) => void; go: Go }) {
  const { machines, arrivals, home } = useSetup()
  const remove = useJob('remove')
  const [sure, setSure] = useState<string | null>(null)
  return (
    <Screen
      title={
        machines.length === 0
          ? 'A machine is waiting'
          : machines.length === 1
            ? `${machines[0]?.name} is in Home Assistant`
            : 'Your machines are in Home Assistant'
      }
      lead={
        machines.length === 0
          ? 'It has reached Home Assistant, but isn’t added yet.'
          : 'This is what they report now. Turn a dial, and it changes here.'
      }
    >
      <ul className="divide-y divide-line">
        {machines.map((m) => (
          <li key={m.id} className="flex items-center gap-4 py-4">
            <MachinePicture kind={m.type} className="h-24 w-auto shrink-0" />
            <div className="grid min-w-0 gap-1">
              <p className="font-strong">{m.name}</p>
              <p className="text-small text-ink-soft">{about(m)}</p>
              {!m.added_here ? (
                <p className="text-small text-ink-soft">
                  It is in your configuration.yaml. Change its name there, or take it out there.
                </p>
              ) : sure === m.id ? (
                <div className="flex flex-wrap items-center gap-x-5">
                  <p className="text-small">Take it out of Home Assistant, with its entities?</p>
                  <Button
                    kind="quiet"
                    busy={remove.busy}
                    onClick={async () => {
                      await remove.start({ id: m.id })
                      setSure(null)
                    }}
                  >
                    Remove {m.name}
                  </Button>
                  <Button kind="quiet" onClick={() => setSure(null)}>
                    Keep it
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-x-5">
                  <Button kind="quiet" aria-label={`Rename ${m.name}`} onClick={() => onName(m.id)}>
                    Rename
                  </Button>
                  <Button kind="quiet" aria-label={`Remove ${m.name}`} onClick={() => setSure(m.id)}>
                    Remove
                  </Button>
                </div>
              )}
            </div>
          </li>
        ))}
        {arrivals.map((a) => (
          <li key={a.id} className="flex items-center gap-4 py-4">
            {a.type && <MachinePicture kind={a.type} className="h-24 w-auto shrink-0" />}
            <div className="grid min-w-0 justify-items-start gap-1">
              <p className="font-strong">
                A {a.type ?? 'machine'} that isn’t added{a.model ? `, ${a.model}` : ''}
              </p>
              <Button kind="quiet" onClick={() => onName(a.id)}>
                Add it
              </Button>
            </div>
          </li>
        ))}
      </ul>
      <Failure of={['remove']} problem={remove.problem} />
      {home && !home.reachable && <Notice tone="bad" title="Home Assistant doesn’t answer right now" />}
      <Actions main>
        {machines.length > 0 && (
          <Button kind="main" onClick={() => go('finish')}>
            Continue
          </Button>
        )}
        <Button onClick={onMore}>Set up another machine, or one again</Button>
      </Actions>
      <More title="Many values are missing">
        <p>
          Then your model isn’t fully known yet. It still works, and you can teach it the rest: docs/new-model.md says
          how.
        </p>
      </More>
    </Screen>
  )
}

function HomeWifi({ onDone, onBack }: { onDone: (wifi: Wifi) => void; onBack: (() => void) | null }) {
  const { networks } = useSetup()
  const scan = useJob('networks')
  const around = networks?.around ?? []
  const [picked, setPicked] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [password, setPassword] = useState('')
  const [chosen, setChosen] = useState<Security | null>(null)
  const [problem, setProblem] = useState('')
  const [tried, setTried] = useState(false)
  useAtOnce('networks', networks === null && !tried)

  const other = around.length === 0 || picked === OTHER
  const ssid = other ? typed : (picked ?? '')
  const network = around.find((n) => n.ssid === ssid)
  // What the network itself says, if this computer sees it.
  const security = chosen ?? network?.security ?? null

  return (
    <Screen
      title="Your Wi-Fi"
      lead="The machine joins it to reach Home Assistant. Washers and dryers use 2.4 GHz only."
    >
      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault()
          if (!ssid) setProblem('Choose your Wi-Fi.')
          else if (!security) setProblem('Choose the security of your Wi-Fi. Your router shows it.')
          else if (security !== 'OPEN' && password.length < 8) setProblem('A Wi-Fi password has at least 8 characters.')
          else onDone({ ssid, password: security === 'OPEN' ? '' : password, security })
        }}
      >
        {scan.busy ? (
          <Rows rows={[{ state: 'running', name: 'Looking for Wi-Fi networks…' }]} />
        ) : (
          around.length > 0 && (
            <SelectField
              label="Network"
              value={picked}
              onPick={(v) => {
                setPicked(v)
                setChosen(null)
              }}
              options={[
                ...around.map((n) => [n.ssid, n.on24 === false ? `${n.ssid} (5 GHz only here)` : n.ssid] as const),
                [OTHER, 'Another network'],
              ]}
            />
          )
        )}
        {other && !scan.busy && (
          <TextField
            label="Name of your Wi-Fi"
            hint="Exactly as it is written, with capitals."
            required
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        )}
        {network?.on24 === false && (
          <Notice title="This network was only seen on 5 GHz">
            <p>The machine can’t join that. Turn on 2.4 GHz in your router, or choose another network.</p>
          </Notice>
        )}
        {security !== 'OPEN' && (
          <TextField
            label="Password"
            secret
            value={password}
            hint="It goes straight to the machine and isn’t saved."
            onChange={(e) => setPassword(e.target.value)}
          />
        )}
        <SelectField
          label="Security"
          hint={!chosen && network?.security ? 'This is what the network says.' : 'Your router shows it.'}
          value={security}
          onPick={setChosen}
          options={SECURITY}
        />
        {security === 'WPA3_SAE' && (
          <Notice title="Many machines can’t do WPA3">
            <p>If yours doesn’t connect, set this Wi-Fi to WPA2 and WPA3 in your router.</p>
          </Notice>
        )}
        <Failure of={['networks']} problem={problem || scan.problem} />
        <Actions main>
          <Button kind="main" type="submit" disabled={scan.busy}>
            Use this Wi-Fi
          </Button>
          <Button
            kind="quiet"
            disabled={scan.busy}
            onClick={() => {
              setTried(true)
              void scan.start()
            }}
          >
            Search again
          </Button>
          {onBack && (
            <Button kind="quiet" onClick={onBack}>
              Back to my machines
            </Button>
          )}
        </Actions>
      </form>
    </Screen>
  )
}

function Connect({ wifi, onWifi, onBack }: { wifi: Wifi; onWifi: () => void; onBack: (() => void) | null }) {
  const { networks, error } = useSetup()
  const scan = useJob('networks')
  const start = useJob('machine')
  const [looked, setLooked] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const found = networks?.appliances ?? []
  const network = picked && found.includes(picked) ? picked : ''
  return (
    <Screen
      title="Wake up the machine’s Wi-Fi"
      lead="Go to the washer or dryer and take this computer along. It has to be close to the machine for a minute."
    >
      <Failure of={['machine', 'networks']} problem={start.problem || scan.problem} />
      <Panel />
      <Steps>
        <li>Turn the machine on, without starting a cycle.</li>
        <li>
          Hold the button with the Wi-Fi symbol for about 3 seconds, until the Wi-Fi symbol on the display blinks. The
          symbol is often in small print below a button with another job, such as Remote Start.
        </li>
      </Steps>
      {looked && !scan.busy && found.length > 0 && (
        <>
          <Choices
            label={found.length > 1 ? 'More than one was found. Which is it?' : 'Is this the one?'}
            value={network}
            onPick={setPicked}
            options={found.map((name) => ({
              key: name,
              name,
              about: 'An LG machine in setup mode. It can be a neighbour’s, so look at the name.',
            }))}
          />
          <p className="max-w-text text-small text-ink-soft">
            This computer leaves your Wi-Fi for a moment, joins the machine’s, and comes back. This page keeps working.
          </p>
        </>
      )}
      {looked && !scan.busy && found.length === 0 && (
        <Notice
          title={networks ? 'No machine in setup mode was found' : 'This computer can’t search for Wi-Fi networks'}
        >
          {networks ? (
            <p>
              Is the symbol still blinking? It stops after a few minutes, then hold the button again. Then search again,
              or join its network yourself.
            </p>
          ) : (
            <p>Join the machine’s network yourself. The setup notices when you’re on it.</p>
          )}
        </Notice>
      )}
      <Actions main>
        {looked && !scan.busy && found.length > 0 ? (
          <Button kind="main" disabled={!network} onClick={() => start.start({ ...wifi, network })}>
            Set this machine up
          </Button>
        ) : (
          <Button
            kind="main"
            busy={scan.busy}
            disabled={scan.blocked}
            onClick={async () => {
              await scan.start()
              setLooked(true)
            }}
          >
            {looked ? 'Search again' : 'It blinks, look for it'}
          </Button>
        )}
        {(looked || error?.job === 'machine') && !scan.busy && (
          <Button onClick={() => start.start({ ...wifi, network: '' })}>I join its network myself</Button>
        )}
        {onBack && (
          <Button kind="quiet" onClick={onBack}>
            Back to my machines
          </Button>
        )}
      </Actions>
      <p className="text-small text-ink-soft">
        It will join <b className="font-strong text-ink">{wifi.ssid}</b>.{' '}
        <button type="button" onClick={onWifi} className="font-strong text-ink underline underline-offset-4">
          Change the Wi-Fi
        </button>
      </p>
    </Screen>
  )
}

const ORDER: Stage[] = ['joining', 'waiting', 'connected', 'sending', 'left', 'arriving', 'arrived']
function Progress({ state }: { state: State }) {
  const { stage, job, networks } = state
  const [name, setName] = useState(networks?.appliances.length === 1 ? (networks.appliances[0] ?? '') : '')
  const at = ORDER.indexOf(stage ?? 'joining')
  const row = (from: Stage, to: Stage, text: string, more?: string): Row => {
    const now: Row['state'] =
      at > ORDER.indexOf(to) ? 'ok' : at >= ORDER.indexOf(from) ? (job ? 'running' : 'failed') : 'waiting'
    return { state: now, name: text, ...(more && now === 'running' ? { about: more } : {}) }
  }
  const last = name.trim().slice(-4)
  return (
    <Screen
      title={
        stage === 'waiting'
          ? 'Join the machine’s Wi-Fi'
          : at >= ORDER.indexOf('arriving')
            ? 'The machine is on its way'
            : 'Setting the machine up'
      }
      lead={
        stage === 'waiting'
          ? 'Choose it in this computer’s Wi-Fi menu. The setup goes on by itself as soon as you’re on it.'
          : 'Leave this page open and the machine on.'
      }
    >
      {stage === 'waiting' && (
        <>
          <Values
            rows={[
              { name: 'Network', value: name || 'LGE_…' },
              {
                name: 'Password',
                value: last.length === 4 ? last.repeat(2) : 'The last four characters of its name, twice',
              },
            ]}
          />
          <TextField
            label="Name of the machine’s network"
            hint="Enter it to see its password. For LGE_Washer_1a2b it is 1a2b1a2b."
            code
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <p className="max-w-text">Your computer may warn that this network has no internet. Stay on it.</p>
        </>
      )}
      <Rows
        rows={[
          row('joining', 'waiting', 'Connect to the machine'),
          row('connected', 'connected', 'Clear its registration with LG'),
          row('sending', 'sending', 'Give it your Wi-Fi'),
          row(
            'left',
            'arriving',
            'Wait for it in Home Assistant',
            'This takes a minute or two. The Wi-Fi symbol on the machine stops blinking and stays lit.',
          ),
        ]}
      />
      <Failure of={['machine']} />
      {state.keepsRegistration && (
        <Notice title="The machine still has an earlier registration">
          <p>If it doesn’t appear, delete it in the LG ThinQ app and set it up again.</p>
        </Notice>
      )}
      <Actions main>
        {job ? (
          (stage === 'joining' || stage === 'waiting' || stage === 'arriving') && (
            <Button kind="quiet" onClick={() => send('cancel')}>
              Cancel
            </Button>
          )
        ) : (
          <Button kind="main" onClick={() => send('cancel')}>
            Set it up again
          </Button>
        )}
      </Actions>
    </Screen>
  )
}

function Name({ machine, now, onDone }: { machine: NewMachine; now: string | null; onDone: () => void }) {
  const add = useJob('add')
  const [type, setType] = useState<Kind | null>(machine.type)
  const [name, setName] = useState(now ?? '')
  const [problem, setProblem] = useState('')
  return (
    <Screen
      title={now ? `Rename ${now}` : 'Your machine is here'}
      lead={
        now
          ? 'Its entities keep their ids and their history.'
          : `It has reached Home Assistant${machine.model ? ` and says that it is a ${machine.model}` : ''}. Give it a name.`
      }
    >
      {machine.type && <MachinePicture kind={machine.type} className="h-48 w-auto justify-self-start" />}
      <form
        className="grid gap-5"
        onSubmit={async (e) => {
          e.preventDefault()
          setProblem(type ? '' : 'Choose whether it is a washer or a dryer.')
          if (type && (await add.start({ id: machine.id, name, type })).ok) onDone()
        }}
      >
        <TextField
          label="Name"
          hint={now ? undefined : 'Such as Washer. Its entities start with it: sensor.washer_status.'}
          required
          maxLength={40}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {!machine.type && (
          <SelectField
            label="What is it?"
            hint="It doesn’t say so itself."
            value={type}
            onPick={setType}
            options={[
              ['washer', 'Washer'],
              ['dryer', 'Dryer'],
            ]}
          />
        )}
        <Failure of={['add']} problem={problem || add.problem} />
        <Actions main>
          <Button kind="main" type="submit" busy={add.busy}>
            {now ? 'Save the name' : 'Add it to Home Assistant'}
          </Button>
          <Button kind="quiet" onClick={onDone}>
            {now ? 'Leave it as it is' : 'Not now'}
          </Button>
        </Actions>
      </form>
    </Screen>
  )
}
