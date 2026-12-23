// The washer and the steps: how far the setup is, and what was chosen in each.
import { Check, ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import type { State } from '../../src/web/state.ts'
import { useSetup } from '../setup.ts'
import { current, isDone, isOpen, NAMES, type Page, STEPS, type Step } from '../steps.ts'
import { cx } from './basics.tsx'
import { PageLink } from './page-link.tsx'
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

/** The line from one mark to the next. */
const Rail = ({ done, className }: { done: boolean; className: string }) => (
  <span aria-hidden className={cx('absolute left-6 w-0.5 -translate-x-1/2', done ? 'bg-edge' : 'bg-line', className)} />
)

export function Progress({ at, go }: { at: Step; go: (step: Page) => void }) {
  const state = useSetup()
  const [open, setOpen] = useState(false)
  const list = useId()
  const done = STEPS.filter((s) => isDone(s, state)).length
  const next = current(state)
  const nth = STEPS.indexOf(at) + 1
  return (
    <aside className="wide:w-side wide:shrink-0 wide:tall:sticky wide:tall:top-24">
      <div className="flex items-center gap-4 wide:grid wide:gap-4">
        <Washer done={done} of={STEPS.length} at={nth} working={state.job !== null} />
        <div className="min-w-0 flex-1">
          <p className="text-small text-ink-soft wide:px-3">
            {done === STEPS.length ? 'All steps are done' : `${done} of ${STEPS.length} steps done`}
          </p>
          <p className="font-strong wide:hidden">
            Step {nth}: {NAMES[at]}
          </p>
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={list}
          onClick={() => setOpen(!open)}
          className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-field px-3 font-medium ring-1 ring-edge ring-inset hover:bg-surface hover:ring-ink wide:hidden"
        >
          All steps
          <ChevronDown
            aria-hidden
            className={cx('size-5 shrink-0 transition-transform duration-150', open && 'rotate-180')}
          />
        </button>
      </div>
      <nav id={list} aria-label="Steps" className={cx('pt-3 wide:block wide:pt-2', !open && 'hidden')}>
        <ol>
          {STEPS.map((step, i) => {
            const ok = isDone(step, state)
            const here = step === at
            const row = cx(
              'flex min-h-11 items-start gap-3 rounded-field px-3 py-2.5',
              here ? 'bg-picked font-strong text-ink' : 'text-ink-soft',
            )
            const words = (
              <>
                <span
                  className={cx(
                    'grid size-6 shrink-0 place-items-center rounded-round text-small font-strong',
                    ok
                      ? 'bg-done text-dark'
                      : here
                        ? 'bg-action text-on-action'
                        : cx('ring-inset', step === next ? 'text-action ring-2 ring-action' : 'ring-1 ring-edge'),
                  )}
                >
                  {ok ? <Check aria-hidden className="size-4" /> : i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block">
                    {NAMES[step]}
                    {ok && <span className="sr-only">, done</span>}
                  </span>
                  {ok && (
                    <span className="block truncate text-small font-normal text-ink-soft">{result(step, state)}</span>
                  )}
                </span>
              </>
            )
            return (
              <li key={step} className="relative">
                {isOpen(step, state) ? (
                  <PageLink
                    to={step}
                    go={(to) => {
                      setOpen(false)
                      go(to)
                    }}
                    aria-current={here ? 'step' : undefined}
                    className={cx(row, 'transition-colors duration-150', !here && 'hover:bg-frame hover:text-ink')}
                  >
                    {words}
                  </PageLink>
                ) : (
                  <span className={row}>{words}</span>
                )}
                {i > 0 && <Rail done={isDone(STEPS[i - 1] ?? step, state)} className="top-0 h-1.5" />}
                {i < STEPS.length - 1 && <Rail done={ok} className="top-9.5 bottom-0" />}
              </li>
            )
          })}
        </ol>
      </nav>
    </aside>
  )
}
