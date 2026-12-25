import { useState } from 'react'
import dryerPhone from '../../../docs/images/live-activity/dryer-running.png'
import washerPhone from '../../../docs/images/live-activity/washer-running.png'
import dryerAndroidDark from '../../../docs/images/live-update/dryer-drying.dark.webp'
import dryerAndroid from '../../../docs/images/live-update/dryer-drying.webp'
import washerAndroidDark from '../../../docs/images/live-update/washer-rinsing.dark.webp'
import washerAndroid from '../../../docs/images/live-update/washer-rinsing.webp'
import type { Kind, Machine } from '../../src/web/home.ts'
import type { Sample } from '../../src/web/state.ts'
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
import { send, useJob, useLate, useSetup } from '../setup.ts'

const card = (m: Machine) =>
  `type: custom:laundry-machine-card\nkind: ${m.type}\nprefix: ${m.prefix}\nname: ${JSON.stringify(m.name)}`

type Pictures = Record<Kind, readonly [light: string, dark?: string]>
// Taken from the card and from the phones, so this is what the user gets.
const CARDS: Pictures = { washer: [washerLight, washerDark], dryer: [dryerLight, dryerDark] }
const IPHONE: Pictures = { washer: [washerPhone], dryer: [dryerPhone] }
const ANDROID: Pictures = { washer: [washerAndroid, washerAndroidDark], dryer: [dryerAndroid, dryerAndroidDark] }

/** What it looks like for the machines the user has. */
const Look = ({ of, kinds, about }: { of: Pictures; kinds: Kind[]; about: string }) => (
  <div className="grid gap-3 sm:grid-cols-2">
    {kinds.map((kind) => (
      <Picture key={kind} src={of[kind][0]} dark={of[kind][1]} alt={`A running ${kind} ${about}`} />
    ))}
  </div>
)

const label = ({ state, left }: Sample['steps'][number]) =>
  `${state.charAt(0).toUpperCase()}${state.slice(1)}, ${left} min left`

/** A made-up cycle on a phone, which goes on when the user says so. */
function Try({ phones, kinds }: { phones: { id: string; name: string }[]; kinds: Kind[] }) {
  const { sample, error } = useSetup()
  const play = useJob('preview')
  const next = useJob('preview-step')
  const [phone, setPhone] = useState<string | null>(null)
  const [kind, setKind] = useState<Kind | null>(null)
  const type = kinds.length === 1 ? kinds[0] : kind
  const running = sample !== null && !sample.over
  // Only a newer LG Laundry goes step by step.
  const steps = sample?.steps ?? []
  const now = steps[sample?.step ?? 0]
  const last = sample !== null && sample.step === steps.length - 1
  const silent = useLate(running && !sample.reported, 60_000)
  const name = phones.find((p) => p.id === phone)?.name ?? 'the device'

  return (
    <Section title="Try it on your phone">
      {!running && (
        <>
          <p className="max-w-text">
            This shows a made-up cycle on the device you choose. Your machines don’t do anything.
          </p>
          <SelectField
            label="Phone or tablet"
            value={phone}
            onPick={setPhone}
            options={phones.map((p) => [p.id, p.name] as const)}
          />
          {kinds.length > 1 && (
            <SelectField
              label="Machine"
              value={kind}
              onPick={setKind}
              options={kinds.map((k) => [k, k === 'washer' ? 'Washer' : 'Dryer'] as const)}
            />
          )}
          <Actions>
            <Button
              busy={play.busy}
              disabled={!phone || !type || play.blocked}
              onClick={() => void play.start({ phone, type })}
            >
              {sample?.over ? 'Play it again' : 'Play a sample cycle'}
            </Button>
          </Actions>
        </>
      )}
      {running && !now && (
        <Rows
          rows={[
            {
              state: 'running',
              name: `The sample is playing on ${name}`,
              about: 'Lock the device to see it. It goes through all stages by itself, which takes about two minutes.',
            },
          ]}
        />
      )}
      {running && now && (
        <>
          <Rows
            rows={
              sample.reported
                ? steps.map((step, i) => ({
                    state: i <= sample.step ? ('ok' as const) : ('waiting' as const),
                    name: label(step),
                    about: i === sample.step ? `This is on ${name} now.` : undefined,
                  }))
                : [
                    {
                      state: 'running',
                      name: `Waiting for ${name} to show the card`,
                      about:
                        'Lock the device to see it. You can go on when the device has told Home Assistant about it.',
                    },
                  ]
            }
          />
          {silent && (
            <Notice title={`${name} hasn’t told Home Assistant about the card`}>
              <p>
                Without that, the card can’t change. Open the Home Assistant app on the device once, check that it
                reaches Home Assistant from where it is, and that Live Activities are on for the app in the device’s
                settings.
              </p>
            </Notice>
          )}
          <Actions>
            {sample.reported && !last && (
              <Button busy={next.busy} disabled={next.blocked} onClick={() => void next.start({})}>
                Go to the next stage
              </Button>
            )}
            <Button
              kind={last ? 'plain' : 'quiet'}
              disabled={next.busy || next.blocked}
              onClick={() => void next.start({ finish: true })}
            >
              {sample.reported ? 'Finish the cycle' : 'Stop the sample'}
            </Button>
          </Actions>
        </>
      )}
      <Failure of={['preview', 'preview-step']} problem={play.problem || next.problem} />
      {sample?.over && !error && (
        <Notice tone="good" title="The sample is finished">
          <p>
            If the card is still on the device, it goes away by itself after 15 minutes. You can also swipe it away.
          </p>
        </Notice>
      )}
    </Section>
  )
}

export function Finish({ go, onClose }: { go: Go; onClose: () => void }) {
  const { machines, dashboard, finished, address, home, liveActivity } = useSetup()
  const make = useJob('finish')
  const phones = home?.phones ?? []
  const kinds = [...new Set(machines.map((m) => m.type))].sort().reverse()
  const [page, setPage] = useState<'page' | 'own' | null>(null)
  const [live, setLive] = useState<'on' | 'off' | null>(null)
  const [problem, setProblem] = useState('')
  const [again, setAgain] = useState(false)
  const away = machines.filter((m) => !m.connected).map((m) => m.name)
  const late = useLate(finished && away.length > 0)

  if (!finished || again)
    return (
      <Screen
        title="Choose where to see your machines"
        lead="Each machine has a card that shows what it’s doing. You can also follow a running cycle on your phone."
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
          label="On your phones"
          picture={
            <div className="grid gap-3">
              <Look of={IPHONE} kinds={kinds} about="on an iPhone, with a countdown, its finish time, and a bar" />
              <Look of={ANDROID} kinds={kinds} about="on an Android phone, with a bar that has its stages" />
            </div>
          }
          value={live}
          onPick={setLive}
          options={[
            {
              key: 'on',
              logo: <Logo name="phone" />,
              name: 'Show running cycles',
              about:
                phones.length > 0
                  ? `On every phone and tablet with the Home Assistant app: ${phones.map((p) => p.name).join(', ')}.`
                  : 'Home Assistant doesn’t know a phone yet. If you add one later, it works there too.',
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
              setProblem(page && live ? '' : 'Choose one for the dashboard and one for your phones.')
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
      lead={
        away.length > 0
          ? `Everything is set up. ${away.join(' and ')} still ${away.length > 1 ? 'have' : 'has'} to connect to Home Assistant again, and this page shows when that has happened.`
          : 'Your machines now report to Home Assistant. You can close this app, and come back to it when you want to change something.'
      }
    >
      <Rows
        rows={[
          ...machines.map((m) => ({
            state: m.connected ? ('ok' as const) : late ? ('waiting' as const) : ('running' as const),
            name: m.name,
            about: m.connected
              ? 'Connected'
              : late
                ? 'Still not connected. Check that it has power. The Machines step has more help.'
                : 'Connecting again. This usually takes a minute or two.',
          })),
          ...(dashboard ? [{ state: 'ok' as const, name: 'The page Laundry', about: dashboard }] : []),
          ...(liveActivity ? [{ state: 'ok' as const, name: 'Running cycles on your phones' }] : []),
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
      {liveActivity && phones.length > 0 && <Try phones={phones} kinds={kinds} />}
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
