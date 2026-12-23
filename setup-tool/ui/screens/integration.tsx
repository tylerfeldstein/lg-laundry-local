import { useState } from 'react'
import type { Way } from '../../src/web/home.ts'
import type { Go } from '../app.tsx'
import {
  Actions,
  Button,
  Choices,
  Link,
  Notice,
  Rows,
  Screen,
  Section,
  Snippet,
  Steps,
  TextField,
  Values,
} from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { Logo, type LogoName } from '../components/logo.tsx'
import { send, useJob, useSetup } from '../setup.ts'

type Choice = Way | 'hand'
const LOGOS: Record<Choice, LogoName> = { marketplace: 'home', hacs: 'github', folder: 'folder', hand: 'terminal' }
const WAYS: Record<Choice, { name: string; about: string }> = {
  marketplace: {
    name: 'Home Assistant’s Marketplace',
    about: 'Updates then show up in Home Assistant. Needs a GitHub account.',
  },
  hacs: { name: 'HACS', about: 'Updates then show up in Home Assistant.' },
  folder: {
    name: 'Into its configuration folder',
    about: 'If you can open that folder from the computer you are using now, directly or as a shared folder.',
  },
  hand: { name: 'I copy it myself', about: 'With SSH, Samba, or however you get to your server.' },
}

export function Integration({ go }: { go: Go }) {
  const { home, github, doing, component } = useSetup()
  const install = useJob('install')
  const ways: Choice[] = [...(home?.ways ?? []), 'hand']
  const [picked, setPicked] = useState<Choice | null>(null)
  const [folder, setFolder] = useState('')
  const [again, setAgain] = useState(false)
  const [problem, setProblem] = useState('')
  const way = picked
  const now = home?.integration

  if (now === 'on' && !again && !install.busy)
    return (
      <Screen title="LG Laundry is installed" lead="Home Assistant can now talk to LG washers and dryers by itself.">
        <Rows rows={[{ state: 'ok', name: 'LG Laundry is running', about: home?.url ?? '' }]} />
        <Actions main>
          <Button kind="main" onClick={() => go('connection')}>
            Continue
          </Button>
          <Button kind="quiet" onClick={() => setAgain(true)}>
            Install it again
          </Button>
        </Actions>
      </Screen>
    )

  if (install.busy)
    return (
      <Screen
        title="Installing LG Laundry"
        lead="Leave this page open. Home Assistant is away for a minute or two while it restarts."
      >
        <Rows rows={[{ state: 'running', name: `${doing}…` }]} />
        {github && (
          <Section title="Allow it on GitHub">
            <p className="max-w-text">
              The Marketplace gets its files from GitHub. Open the page, sign in there and enter this code.
            </p>
            <Values rows={[{ name: 'Code', value: github.code }]} />
            <Actions>
              <Link href={github.url}>Open GitHub</Link>
              <Button kind="quiet" onClick={() => send('cancel')}>
                Cancel
              </Button>
            </Actions>
          </Section>
        )}
      </Screen>
    )

  const ready = now === 'waiting' || now === 'off'
  const form = (e: { preventDefault: () => void }) => {
    e.preventDefault()
    setProblem(ready || way ? '' : 'Choose how it should get there.')
    if (!ready && !way) return
    setAgain(false)
    void install.start({ way: ready || way === 'hand' ? 'restart' : way, folder })
  }
  return (
    <Screen
      title={
        ready
          ? 'Turn LG Laundry on'
          : now === 'old'
            ? 'Update LG Laundry'
            : again
              ? 'Install it again'
              : 'Install LG Laundry'
      }
      lead={
        now === 'waiting'
          ? 'It is installed. Home Assistant has to restart once to load it.'
          : now === 'off'
            ? 'It is installed, but not turned on yet.'
            : again
              ? 'This puts the latest files in place. Your machines, settings and history stay.'
              : 'This is the part inside Home Assistant that your machines will talk to, instead of LG.'
      }
    >
      <Failure of={['install']} problem={problem || install.problem} />
      <form className="grid gap-6" onSubmit={form}>
        {!ready && (
          <Choices
            label="How should it get there?"
            value={way}
            onPick={setPicked}
            options={ways.map((key) => ({ key, logo: <Logo name={LOGOS[key]} />, ...WAYS[key] }))}
          />
        )}
        {!ready && way === 'marketplace' && (
          <Notice title="Marketplace integrations aren’t checked by Home Assistant">
            <p>
              They run with full access to it. By installing you accept that. The code is open, and also on this
              computer.
            </p>
          </Notice>
        )}
        {!ready && way === 'folder' && (
          <TextField
            label="Configuration folder"
            hint="The folder that has configuration.yaml in it."
            code
            required
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
          />
        )}
        {!ready && way === 'hand' && (
          <>
            <Steps>
              <li>
                Copy the folder below into <span className="font-code">custom_components</span>, next to
                configuration.yaml. Make that folder if it isn’t there.
              </li>
              <li>Come back here and restart Home Assistant.</li>
            </Steps>
            <Snippet about="On the computer you are using now" text={component} />
          </>
        )}
        <Actions main>
          <Button kind="main" type="submit">
            {now === 'off'
              ? 'Turn it on'
              : now === 'waiting' || way === 'hand'
                ? 'Restart Home Assistant'
                : 'Install and restart'}
          </Button>
          {again && (
            <Button kind="quiet" onClick={() => setAgain(false)}>
              Leave it as it is
            </Button>
          )}
          {now !== 'off' && <p className="text-small text-ink-soft">Your automations pause for a minute or two.</p>}
        </Actions>
      </form>
    </Screen>
  )
}
