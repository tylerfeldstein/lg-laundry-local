// The washer and the steps: how far the setup is, and what was chosen in each.
import { Check } from 'lucide-react'
import type { State } from '../../src/web/state.ts'
import { useSetup } from '../setup.ts'
import { current, isDone, isOpen, NAMES, STEPS, type Step } from '../steps.ts'
import { cx } from './basics.tsx'
import { Washer } from './washer.tsx'

/** What a step that is done came to. */
function result(step: Step, s: State): string {
  switch (step) {
    case 'home':
      return s.home ? `Version ${s.home.version}` : ''
    case 'integration':
      return 'Installed'
    case 'connection': {
      const { mqtt_server, https_port } = s.home?.settings ?? {}
      const own = mqtt_server && !mqtt_server.includes('common.lgthinq.com')
      return own ? 'Your own broker' : https_port === 0 ? 'Your reverse proxy' : s.address
    }
    case 'dns':
      return `Leads to ${s.records[0]?.address ?? 'your network'}`
    case 'machines':
      return s.machines.map((m) => m.name).join(', ')
    case 'finish':
      return s.dashboard ? 'On a page of their own' : 'On your dashboard'
  }
}

export function Progress({ at, go }: { at: Step; go: (step: Step) => void }) {
  const state = useSetup()
  const done = STEPS.filter((s) => isDone(s, state)).length
  const next = current(state)
  return (
    <aside className="wide:sticky wide:top-24 wide:w-side wide:shrink-0">
      <div className="flex items-center gap-5 wide:block">
        <Washer done={done} of={STEPS.length} at={STEPS.indexOf(at) + 1} working={state.job !== null} />
        <div className="min-w-0 wide:pt-5">
          <p className="text-small text-ink-soft">
            {done === STEPS.length ? 'All steps are done' : `${done} of ${STEPS.length} steps done`}
          </p>
          <p className="font-strong wide:hidden">
            Step {STEPS.indexOf(at) + 1}: {NAMES[at]}
          </p>
        </div>
      </div>
      <nav aria-label="Steps" className="pt-3">
        <ol className="flex justify-between gap-1 wide:grid wide:justify-stretch wide:gap-0">
          {STEPS.map((step, i) => {
            const ok = isDone(step, state)
            const here = step === at
            return (
              <li key={step} className="relative">
                {i > 0 && (
                  <span
                    aria-hidden
                    className={cx(
                      'absolute -top-3 left-6 hidden h-6 w-0.5 -translate-x-1/2 wide:block',
                      isDone(STEPS[i - 1] ?? step, state) ? 'bg-edge' : 'bg-line',
                    )}
                  />
                )}
                <button
                  type="button"
                  disabled={!isOpen(step, state)}
                  aria-current={here ? 'step' : undefined}
                  onClick={() => go(step)}
                  className={cx(
                    'relative flex size-11 items-center justify-center gap-3 rounded-field text-left transition-colors duration-150 wide:h-auto wide:min-h-14 wide:w-full wide:justify-start wide:px-3 wide:py-2',
                    here ? 'bg-surface text-ink ring-1 ring-line' : 'text-ink-soft enabled:hover:text-ink',
                  )}
                >
                  <span
                    className={cx(
                      'grid size-6 shrink-0 place-items-center rounded-round text-small font-strong',
                      ok
                        ? 'bg-done text-dark'
                        : step === next
                          ? 'bg-action text-dark'
                          : 'bg-ground ring-1 ring-edge ring-inset',
                    )}
                  >
                    {ok ? <Check aria-hidden className="size-4" /> : i + 1}
                  </span>
                  <span className="sr-only min-w-0 wide:not-sr-only">
                    <span className={cx('block', here && 'font-strong')}>
                      {NAMES[step]}
                      {ok && <span className="sr-only">, done</span>}
                    </span>
                    {ok && <span className="block truncate text-small text-ink-soft">{result(step, state)}</span>}
                  </span>
                </button>
              </li>
            )
          })}
        </ol>
      </nav>
    </aside>
  )
}
