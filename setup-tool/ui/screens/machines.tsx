import { useState } from 'react'
import type { Security } from '../../src/args.ts'
import type { Kind, Machine, NewMachine } from '../../src/web/home.ts'
import type { Stage, State } from '../../src/web/state.ts'
import type { Go } from '../app.tsx'
import {
  Actions,
  Button,
  Choices,
  Fields,
  Form,
  Help,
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
          ? 'A machine is ready to be added'
          : machines.length === 1
            ? `${machines[0]?.name} is in Home Assistant`
            : 'Your machines are in Home Assistant'
      }
      lead={
        machines.length === 0
          ? 'It’s connected to Home Assistant. Add it to see what it’s doing.'
          : 'This is what Home Assistant knows about them right now. If you want to see it change, turn on a machine and move the dial.'
      }
    >
      <ul className="-my-4 divide-y divide-line">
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
                  <p className="w-full text-small">Remove it and its entities from Home Assistant?</p>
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
        <Button onClick={onMore}>Set up another machine</Button>
      </Actions>
      <Help>
        <More title="Some values are missing">
          <p>
            Your model may not be on the list of known models yet. docs/other-models.md, in the folder you downloaded,
            explains how to work out its values.
          </p>
        </More>
      </Help>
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
      title="Choose your Wi-Fi"
      lead="This is the network your washer or dryer will join. It has to be a 2.4 GHz network, because the machines can’t use 5 GHz."
    >
      <Form
        onSubmit={(e) => {
          e.preventDefault()
          if (!ssid) setProblem('Choose your Wi-Fi.')
          else if (!security) setProblem('Choose the security of your Wi-Fi. Your router shows it.')
          else if (security !== 'OPEN' && password.length < 8) setProblem('A Wi-Fi password has at least 8 characters.')
          else onDone({ ssid, password: security === 'OPEN' ? '' : password, security })
        }}
      >
        <Fields>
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
              hint="Type it exactly as it’s written, including capitals."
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
              hint="The setup sends it to the machine and doesn’t save it."
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          <SelectField
            label="Security"
            hint={
              !chosen && network?.security
                ? 'Detected from the network.'
                : 'You can find this in your router’s settings.'
            }
            value={security}
            onPick={setChosen}
            options={SECURITY}
          />
          {security === 'WPA3_SAE' && (
            <Notice title="Many machines don’t support WPA3">
              <p>If yours doesn’t connect, set this Wi-Fi to WPA2 and WPA3 in your router.</p>
            </Notice>
          )}
        </Fields>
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
        <Failure of={['networks']} problem={problem || scan.problem} />
      </Form>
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
      title="Put the machine in Wi-Fi setup mode"
      lead="Take this computer to the washer or dryer. The two have to be close to each other for about a minute."
    >
      <div className="rounded-field bg-frame p-4 sm:p-6">
        <Panel />
      </div>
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
            label={found.length > 1 ? 'Which machine do you want to set up?' : 'Is this your machine?'}
            value={network}
            onPick={setPicked}
            options={found.map((name) => ({
              key: name,
              name,
              about: 'An LG machine in setup mode. It could be a neighbor’s, so check the name.',
            }))}
          />
          <p className="max-w-text text-small text-ink-soft">
            Your computer leaves your Wi-Fi for a moment to join the machine’s, and then switches back. You can keep
            this page open.
          </p>
        </>
      )}
      {looked && !scan.busy && found.length === 0 && (
        <Notice
          title={networks ? 'No machine in setup mode was found' : 'This computer can’t search for Wi-Fi networks'}
        >
          {networks ? (
            <p>
              Check that the symbol is still blinking. Setup mode ends after a few minutes, and holding the button
              starts it again. Then search again, or join the machine’s network yourself.
            </p>
          ) : (
            <p>You can join the machine’s network yourself, and the setup continues when you’re connected.</p>
          )}
        </Notice>
      )}
      <Actions
        main
        note={
          <>
            The machine will join <b className="font-strong text-ink">{wifi.ssid}</b>.{' '}
            <button
              type="button"
              onClick={onWifi}
              className="font-strong text-ink underline decoration-edge underline-offset-4 hover:decoration-ink"
            >
              Change the Wi-Fi
            </button>
          </>
        }
      >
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
              await scan.start({ appliance: true })
              setLooked(true)
            }}
          >
            {looked ? 'Search again' : 'It’s blinking, search for it'}
          </Button>
        )}
        {(looked || error?.job === 'machine') && !scan.busy && (
          <Button onClick={() => start.start({ ...wifi, network: '' })}>I’ll join its network myself</Button>
        )}
        {onBack && (
          <Button kind="quiet" onClick={onBack}>
            Back to my machines
          </Button>
        )}
      </Actions>
      <Failure of={['machine', 'networks']} problem={start.problem || scan.problem} />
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
            ? 'Waiting for the machine'
            : 'Setting the machine up'
      }
      lead={
        stage === 'waiting'
          ? 'Choose it in this computer’s Wi-Fi menu. The setup continues when you’re connected.'
          : 'Keep this page open, and leave the machine turned on.'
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
          <p className="max-w-text">
            Your computer may warn you that this network has no internet. That’s expected, so stay connected.
          </p>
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
      {(!job || stage === 'joining' || stage === 'waiting' || stage === 'arriving') && (
        <Actions main>
          <Button kind={job ? 'plain' : 'main'} onClick={() => send('cancel')}>
            {job ? 'Cancel' : 'Set it up again'}
          </Button>
        </Actions>
      )}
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
      title={now ? `Rename ${now}` : 'Name your machine'}
      lead={
        now
          ? 'The entities keep their ids and history.'
          : `It’s connected to Home Assistant${machine.model ? `, and its model is ${machine.model}` : ''}. What do you want to call it?`
      }
    >
      <Form
        onSubmit={async (e) => {
          e.preventDefault()
          setProblem(type ? '' : 'Choose whether it is a washer or a dryer.')
          if (type && (await add.start({ id: machine.id, name, type })).ok) onDone()
        }}
      >
        <div className="flex items-start gap-6">
          {machine.type && <MachinePicture kind={machine.type} className="h-24 w-auto shrink-0 sm:h-32" />}
          <div className="min-w-0 flex-1">
            <Fields>
              <TextField
                label="Name"
                hint={
                  now
                    ? undefined
                    : 'The entities are named after it. Washer, for example, gives you sensor.washer_status.'
                }
                required
                maxLength={40}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              {!machine.type && (
                <SelectField
                  label="What is it?"
                  hint="The machine didn’t say."
                  value={type}
                  onPick={setType}
                  options={[
                    ['washer', 'Washer'],
                    ['dryer', 'Dryer'],
                  ]}
                />
              )}
            </Fields>
          </div>
        </div>
        <Actions main>
          <Button kind="main" type="submit" busy={add.busy}>
            {now ? 'Save the name' : 'Add it to Home Assistant'}
          </Button>
          <Button kind="quiet" onClick={onDone}>
            {now ? 'Leave it as it is' : 'Not now'}
          </Button>
        </Actions>
        <Failure of={['add']} problem={problem || add.problem} />
      </Form>
    </Screen>
  )
}
