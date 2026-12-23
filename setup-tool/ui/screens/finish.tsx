import { useState } from 'react'
import type { Machine } from '../../src/web/home.ts'
import type { Go } from '../app.tsx'
import {
  Actions,
  Button,
  Choices,
  Link,
  More,
  Notice,
  Rows,
  Screen,
  Section,
  SelectField,
  Snippet,
} from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { Logo } from '../components/logo.tsx'
import { send, useJob, useSetup } from '../setup.ts'

const card = (m: Machine) =>
  `type: custom:laundry-machine-card\nkind: ${m.type}\nprefix: ${m.prefix}\nname: ${JSON.stringify(m.name)}`

export function Finish({ go, onClose }: { go: Go; onClose: () => void }) {
  const { machines, dashboard, finished, address, home, liveActivity, error } = useSetup()
  const make = useJob('finish')
  const play = useJob('preview')
  const phones = home?.phones ?? []
  const [page, setPage] = useState<'page' | 'own' | null>(null)
  const [live, setLive] = useState<'on' | 'off' | null>(null)
  const [phone, setPhone] = useState<string | null>(null)
  const [played, setPlayed] = useState(false)
  const [problem, setProblem] = useState('')
  const [again, setAgain] = useState(false)

  if (!finished || again)
    return (
      <Screen
        title="Where do you want to see them?"
        lead="Each machine has a card that shows what it is doing. On an iPhone, a running cycle can also be on the Lock Screen."
      >
        <Choices
          label="On a dashboard"
          value={page}
          onPick={setPage}
          options={[
            {
              key: 'page',
              logo: <Logo name="home" />,
              name: 'Make a page called Laundry',
              about: 'In the side bar, with a card for each machine. Your other dashboards stay as they are.',
            },
            {
              key: 'own',
              logo: <Logo name="terminal" />,
              name: 'I add the cards to a dashboard of mine',
              about: 'You get the text for them.',
            },
          ]}
        />
        <Choices
          label="On the Lock Screen of iPhones"
          value={live}
          onPick={setLive}
          options={[
            {
              key: 'on',
              logo: <Logo name="apple" />,
              name: 'Show running cycles',
              about:
                phones.length > 0
                  ? `On every iPhone with the Home Assistant app: ${phones.map((p) => p.name).join(', ')}.`
                  : 'No iPhone with the Home Assistant app was found. One that you add later gets them too.',
            },
            { key: 'off', logo: <Logo name="unknown" />, name: 'Don’t show them' },
          ]}
        />
        <Failure of={['finish']} problem={problem || make.problem} />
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
      </Screen>
    )

  return (
    <Screen
      title="Your laundry is at home"
      lead="Your machines talk to Home Assistant only, and keep doing so when this setup is closed."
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
        {dashboard && <Link href={dashboard}>Open the page</Link>}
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
        <Section title="Try it on an iPhone">
          <SelectField
            label="iPhone"
            value={phone}
            onPick={setPhone}
            options={phones.map((p) => [p.id, p.name] as const)}
            hint="It plays a made-up cycle of about a minute. Lock the phone to see it."
          />
          <Failure of={['preview']} problem={play.problem} />
          {played && !play.busy && !error && (
            <Notice tone="good" title="Sent. The card is on the phone’s Lock Screen in a few seconds." />
          )}
          <Actions>
            <Button
              busy={play.busy}
              disabled={!phone || play.blocked}
              onClick={async () => {
                await play.start({ phone, type: machines[0]?.type ?? 'washer' })
                setPlayed(true)
              }}
            >
              Play a cycle
            </Button>
          </Actions>
        </Section>
      )}
      <Section title="So that it stays this way">
        <More title="Keep Home Assistant’s address">
          <p>
            Reserve {address || 'it'} in your router’s DHCP settings. If it changes, the machines don’t find Home
            Assistant any more until the DNS record is corrected.
          </p>
        </More>
        <More title="Keep the folder lg_laundry_ca">
          <p>
            It is next to configuration.yaml, and has the certificates that your machines now trust. Without it, each
            machine has to be set up again.
          </p>
        </More>
        <More title="When to run this setup again">
          <p>
            After you change your Wi-Fi’s name or password, or after a machine was reset. Its history in Home Assistant
            stays.
          </p>
        </More>
      </Section>
      {problem && <Notice tone="bad" title={problem} />}
      <Actions main>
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
        <p className="text-small text-ink-soft">Closing also signs the setup out of Home Assistant.</p>
      </Actions>
    </Screen>
  )
}
