import { ChevronLeft } from 'lucide-react'
import { type ReactElement, useEffect, useRef, useState } from 'react'
import { Button, Notice, Screen, Spinner } from './components/basics.tsx'
import { Navbar } from './components/navbar.tsx'
import { Progress } from './components/progress.tsx'
import { Connection } from './screens/connection.tsx'
import { Dns } from './screens/dns.tsx'
import { Finish } from './screens/finish.tsx'
import { Guide } from './screens/guide.tsx'
import { Home } from './screens/home.tsx'
import { Integration } from './screens/integration.tsx'
import { Machines } from './screens/machines.tsx'
import { SetupContext, useServer } from './setup.ts'
import { current, isOpen, NAMES, type Page, STEPS, type Step } from './steps.ts'

export type Go = (page: Page) => void
const SCREENS: Record<Step, (p: { go: Go; onClose: () => void }) => ReactElement> = {
  home: Home,
  integration: Integration,
  connection: Connection,
  dns: Dns,
  machines: Machines,
  finish: Finish,
}

const asked = (): Page | null => {
  const step = new URLSearchParams(location.search).get('step')
  return step === 'guide' ? step : (STEPS.find((s) => s === step) ?? null)
}

export function App() {
  const { state, lost } = useServer()
  const [step, setStep] = useState<Page | null>(asked)
  const [closed, setClosed] = useState(false)
  const main = useRef<HTMLElement>(null)

  useEffect(() => {
    const back = () => setStep(asked())
    addEventListener('popstate', back)
    return () => removeEventListener('popstate', back)
  }, [])

  const go: Go = (to) => {
    history.pushState(null, '', `?step=${to}${location.hash}`)
    setStep(to)
  }
  // The step from the address counts only if it is open; the first one that isn't done is where a new page starts.
  const first = useRef<Step | null>(null)
  if (state) first.current ??= current(state)
  const start = first.current ?? 'home'
  const at: Page = !state
    ? 'home'
    : step === 'guide' || (step && isOpen(step, state))
      ? step
      : isOpen(start, state)
        ? start
        : current(state)

  useEffect(() => {
    document.title = `${NAMES[at]} – LG Laundry setup`
    scrollTo(0, 0)
    main.current?.querySelector('h1')?.focus({ preventScroll: true })
  }, [at])

  if (closed)
    return (
      <main className="grid min-h-dvh place-content-center p-6">
        <Screen
          title="The setup is closed"
          lead="Your machines and Home Assistant don’t need it any more. You can close this tab."
        >
          {null}
        </Screen>
      </main>
    )
  if (!state)
    return (
      <main className="grid min-h-dvh place-content-center p-6">
        {lost ? (
          <Screen
            title="The setup isn’t running"
            lead="Start it in the terminal, and use the address that it shows there. It is a new one each time."
          >
            {null}
          </Screen>
        ) : (
          <Spinner />
        )}
      </main>
    )
  const gone = lost && (
    <Notice tone="bad" title="The setup isn’t running any more">
      <p>Start it again in the terminal, and use the address that it shows there.</p>
    </Notice>
  )
  const task = at === 'guide' ? null : at
  const Now = SCREENS[task ?? 'home']
  const before = task && STEPS[STEPS.indexOf(task) - 1]
  return (
    <SetupContext value={state}>
      <Navbar at={at} go={go} />
      {task ? (
        <div className="mx-auto grid max-w-page gap-6 px-4 py-6 wide:flex wide:items-start wide:gap-12 wide:px-8 wide:py-10">
          <Progress at={task} go={go} />
          <main ref={main} className="grid min-w-0 flex-1 gap-4">
            {gone}
            <div className="rounded-panel bg-surface p-5 ring-1 ring-line wide:p-10">
              {before && (
                <div className="pb-4">
                  <Button kind="back" icon={ChevronLeft} onClick={() => go(before)}>
                    Back to {NAMES[before]}
                  </Button>
                </div>
              )}
              <Now key={at} go={go} onClose={() => setClosed(true)} />
            </div>
          </main>
        </div>
      ) : (
        <main ref={main} className="mx-auto max-w-page px-4 py-6 wide:px-8 wide:py-10">
          {gone}
          <Guide go={go} />
        </main>
      )}
    </SetupContext>
  )
}
