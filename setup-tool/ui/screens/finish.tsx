import { useState } from 'react'
import dryerLockDark from '../../../docs/images/live-activity/dryer-drying-dark.png'
import dryerLockLight from '../../../docs/images/live-activity/dryer-drying-light.png'
import washerLockDark from '../../../docs/images/live-activity/washer-washing-dark.png'
import washerLockLight from '../../../docs/images/live-activity/washer-washing-light.png'
import type { Kind, Machine } from '../../src/web/home.ts'
import type { Go } from '../app.tsx'
import {
  Actions,
  Button,
  Choices,
  Help,
  Link,
  More,
  Notice,
  Picture,
  Rows,
  Screen,
  Section,
  SelectField,
  Snippet,
} from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { Logo } from '../components/logo.tsx'
import dryerDark from '../pictures/card-dryer-dark.webp'
import dryerLight from '../pictures/card-dryer-light.webp'
import washerDark from '../pictures/card-washer-dark.webp'
import washerLight from '../pictures/card-washer-light.webp'
import { send, useJob, useSetup } from '../setup.ts'

const card = (m: Machine) =>
  `type: custom:laundry-machine-card\nkind: ${m.type}\nprefix: ${m.prefix}\nname: ${JSON.stringify(m.name)}`

type Pictures = Record<Kind, readonly [light: string, dark: string]>
// Taken from the card and from an iPhone, so this is what the user gets.
const CARDS: Pictures = { washer: [washerLight, washerDark], dryer: [dryerLight, dryerDark] }
const LOCK_SCREEN: Pictures = { washer: [washerLockLight, washerLockDark], dryer: [dryerLockLight, dryerLockDark] }

/** What it looks like for the machines the user has. */
const Look = ({ of, kinds, about }: { of: Pictures; kinds: Kind[]; about: string }) => (
  <div className="grid gap-3 sm:grid-cols-2">
    {kinds.map((kind) => (
      <Picture key={kind} src={of[kind][0]} dark={of[kind][1]} alt={`A running ${kind} ${about}`} />
    ))}
  </div>
)

export function Finish({ go, onClose }: { go: Go; onClose: () => void }) {
  const { machines, dashboard, finished, address, home, liveActivity, error } = useSetup()
  const make = useJob('finish')
  const play = useJob('preview')
  const phones = home?.phones ?? []
  const kinds = [...new Set(machines.map((m) => m.type))].sort().reverse()
  const [page, setPage] = useState<'page' | 'own' | null>(null)
  const [live, setLive] = useState<'on' | 'off' | null>(null)
  const [phone, setPhone] = useState<string | null>(null)
  const [played, setPlayed] = useState(false)
  const [problem, setProblem] = useState('')
  const [again, setAgain] = useState(false)

  if (!finished || again)
    return (
      <Screen
        title="Choose where to see your machines"
        lead="Each machine has a card that shows what it’s doing. If you have an iOS device, you can also follow a running cycle on its Lock Screen."
      >
        <Choices
          label="On a dashboard"
          picture={
            <Look of={CARDS} kinds={kinds} about="as a card on a dashboard, with its cycle and the time that is left" />
          }
          value={page}
          onPick={setPage}
          options={[
            {
              key: 'page',
              logo: <Logo name="home" />,
              name: 'Make a page called Laundry',
              about: 'It appears in the sidebar and has a card for each machine. Your other dashboards aren’t changed.',
            },
            {
              key: 'own',
              logo: <Logo name="terminal" />,
              name: 'I’ll add the cards to my own dashboard',
              about: 'The next page has the YAML for each card.',
            },
          ]}
        />
        <Choices
          label="On the Lock Screen of iOS devices"
          picture={<Look of={LOCK_SCREEN} kinds={kinds} about="on the Lock Screen, with its finish time and stages" />}
          value={live}
          onPick={setLive}
          options={[
            {
              key: 'on',
              logo: <Logo name="apple" />,
              name: 'Show running cycles',
              about:
                phones.length > 0
                  ? `On every iOS device with the Home Assistant app: ${phones.map((p) => p.name).join(', ')}.`
                  : 'Home Assistant doesn’t know an iOS device yet. If you add one later, it works there too.',
            },
            { key: 'off', logo: <Logo name="unknown" />, name: 'Don’t show them' },
          ]}
        />
        <Actions main>
          <Button
            kind="main"
            busy={make.busy}
            disabled={make.blocked}
            onClick={async () => {
              setProblem(page && live ? '' : 'Choose one for the dashboard and one for the Lock Screen.')
              if (!page || !live) return
              const answer = await make.start({ dashboard: page === 'page', liveActivity: live === 'on' })
              if (answer.ok) setAgain(false)
            }}
          >
            Finish
          </Button>
          {again && (
            <Button kind="quiet" onClick={() => setAgain(false)}>
              Leave it as it is
            </Button>
          )}
        </Actions>
        <Failure of={['finish']} problem={problem || make.problem} />
      </Screen>
    )

  return (
    <Screen
      title="Setup is complete"
      lead="Your machines now report to Home Assistant. You can close this app, and come back to it when you want to change something."
    >
      <Rows
        rows={[
          ...machines.map((m) => ({
            state: m.connected ? ('ok' as const) : ('waiting' as const),
            name: m.name,
            about: m.connected ? 'Connected' : 'Not connected right now',
          })),
          ...(dashboard ? [{ state: 'ok' as const, name: 'The page Laundry', about: dashboard }] : []),
          ...(liveActivity ? [{ state: 'ok' as const, name: 'Cycles on the Lock Screen' }] : []),
        ]}
      />
      <Actions>
        {dashboard && (
          <Link button="plain" href={dashboard}>
            Open the page
          </Link>
        )}
        <Button kind="quiet" onClick={() => setAgain(true)}>
          Change what is shown
        </Button>
      </Actions>
      {!dashboard && (
        <Section title="The cards for your dashboard">
          <p className="max-w-text">
            On your dashboard choose Edit &gt; Add card &gt; Manual, and paste one of these for each machine.
          </p>
          {machines.map((m) => (
            <Snippet key={m.id} about={m.name} text={card(m)} />
          ))}
        </Section>
      )}
      {liveActivity && phones.length > 0 && (
        <Section title="Try it on an iOS device">
          <SelectField
            label="iOS device"
            value={phone}
            onPick={setPhone}
            options={phones.map((p) => [p.id, p.name] as const)}
            hint="This plays a sample cycle that takes about a minute. Lock the device to see it."
          />
          <Actions>
            <Button
              busy={play.busy}
              disabled={!phone || play.blocked}
              onClick={async () => {
                await play.start({ phone, type: machines[0]?.type ?? 'washer' })
                setPlayed(true)
              }}
            >
              Play a sample cycle
            </Button>
          </Actions>
          <Failure of={['preview']} problem={play.problem} />
          {played && !play.busy && !error && (
            <Notice
              tone="good"
              title="The sample cycle was sent. It should appear on the Lock Screen in a few seconds."
            />
          )}
        </Section>
      )}
      {problem && <Notice tone="bad" title={problem} />}
      <Actions main note="Closing the setup also signs the app out of Home Assistant.">
        <Button
          kind="main"
          onClick={async () => {
            const answer = await send('quit')
            if (answer.ok) onClose()
            else setProblem(answer.message)
          }}
        >
          Close the setup
        </Button>
        <Button kind="quiet" onClick={() => go('machines')}>
          Set up another machine
        </Button>
      </Actions>
      <Help title="Keep it working">
        <More title="Keep Home Assistant’s address">
          <p>
            Reserve {address || 'it'} in your router’s DHCP settings. If the address ever changes, your machines can’t
            find Home Assistant until you correct the DNS record.
          </p>
        </More>
        <More title="Keep the folder lg_laundry_ca">
          <p>
            It’s next to configuration.yaml and holds the certificates your machines now trust. If you lose it, you have
            to set up each machine again.
          </p>
        </More>
        <More title="When to run this setup again">
          <p>
            Run it again after you change your Wi-Fi’s name or password, or after you reset a machine. You keep the
            history in Home Assistant.
          </p>
        </More>
      </Help>
    </Screen>
  )
}
