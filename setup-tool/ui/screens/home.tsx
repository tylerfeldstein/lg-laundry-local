import { useState } from 'react'
import type { Go } from '../app.tsx'
import { Actions, Button, Choices, Link, Notice, Rows, Screen, TextField } from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { Logo } from '../components/logo.tsx'
import { useAtOnce, useJob, useSetup } from '../setup.ts'

const OTHER = 'other'

export function Home({ go }: { go: Go }) {
  const { homes, home } = useSetup()
  const find = useJob('homes')
  const enter = useJob('sign-in')
  const leave = useJob('sign-out')
  const [picked, setPicked] = useState<string | null>(null)
  const [typed, setTyped] = useState('')
  const [problem, setProblem] = useState('')
  const [leaving, setLeaving] = useState(false)
  useAtOnce('homes', homes === null && home === null)

  const signIn = async () => {
    const choice = homes?.length ? picked : OTHER
    setProblem(choice ? '' : 'Choose your Home Assistant, or enter its address.')
    if (!choice) return
    setLeaving(true)
    const answer = await enter.start({ url: choice === OTHER ? typed : choice })
    if (answer.go) location.assign(answer.go)
    else setLeaving(false)
  }

  if (home?.admin)
    return (
      <Screen
        title="You’re signed in"
        lead="Everything from here on happens in this Home Assistant. If it’s the wrong one, you can switch below."
      >
        <Rows
          rows={[
            {
              state: 'ok',
              name: home.url,
              about: `Version ${home.version}${home.supervised ? ', Home Assistant OS' : ''}`,
            },
          ]}
        />
        <Failure of={['sign-out']} problem={leave.problem} />
        <Actions main>
          <Button kind="main" onClick={() => go('integration')}>
            Continue
          </Button>
          <Button kind="quiet" busy={leave.busy} disabled={leave.blocked} onClick={() => leave.start()}>
            Use another Home Assistant or user
          </Button>
        </Actions>
      </Screen>
    )

  const none = homes !== null && homes.length === 0
  return (
    <Screen
      title="Sign in to Home Assistant"
      lead="By the end of this setup, your LG washer or dryer reports to Home Assistant without going through LG’s cloud. Plan about 15 minutes."
    >
      {home && (
        <Notice tone="bad" title="That user can’t change settings">
          <p>
            The setup changes settings in Home Assistant, which only administrators can do. Sign in again with an
            administrator’s account.
          </p>
        </Notice>
      )}
      <Failure of={['sign-in', 'homes']} problem={problem || enter.problem} />
      <form
        className="grid gap-6"
        onSubmit={(e) => {
          e.preventDefault()
          void signIn()
        }}
      >
        {find.busy || homes === null ? (
          <Rows rows={[{ state: 'running', name: 'Looking for Home Assistant on your network…' }]} />
        ) : none ? (
          <Notice title="Home Assistant wasn’t found on your network">
            <p>
              This happens when it’s on another network, or in a container that can’t announce itself. You can type its
              address instead.
            </p>
          </Notice>
        ) : (
          <Choices
            label="Which Home Assistant is yours?"
            value={picked}
            onPick={setPicked}
            options={[
              ...homes.map((h) => ({
                key: h.url,
                logo: <Logo name="home" />,
                name: h.name,
                about: `Found at ${h.url}${h.version ? `, version ${h.version}` : ''}`,
              })),
              {
                key: OTHER,
                logo: <Logo name="unknown" />,
                name: 'Another one',
                about: 'You can type its address.',
              },
            ]}
          />
        )}
        {homes !== null && !find.busy && (none || picked === OTHER) && (
          <TextField
            label="Home Assistant’s address"
            hint="The address you use in your browser, such as http://192.168.1.20:8123"
            name="address"
            inputMode="url"
            code
            required
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
          />
        )}
        <Actions main>
          <Button kind="main" type="submit" busy={leaving} disabled={homes === null || find.busy}>
            Sign in
          </Button>
          <Button kind="quiet" disabled={find.busy} onClick={() => find.start()}>
            Search again
          </Button>
        </Actions>
      </form>
      <p className="max-w-text text-small text-ink-soft">
        You sign in on Home Assistant’s own login page. Don’t have Home Assistant yet?{' '}
        <Link href="https://www.home-assistant.io/installation/">See how to install it</Link>
      </p>
    </Screen>
  )
}
