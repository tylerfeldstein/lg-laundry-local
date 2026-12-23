import { ClipboardCopy } from 'lucide-react'
import { type ReactNode, type RefObject, useEffect, useRef } from 'react'
import type { Job } from '../../src/web/state.ts'
import { HELP } from '../help.tsx'
import { useCopyLog, useSetup } from '../setup.ts'
import { Notice } from './basics.tsx'

/** Failures that were on the screen already, by the time they happened: coming back to a step doesn't jump to an old one. */
const seen = new Set<number>()

/** Brings what a button did onto the screen, if it isn't there. It is below the button, so that is often needed. */
function useShown<T extends HTMLElement>(now: string | number | false | undefined): RefObject<T | null> {
  const ref = useRef<T>(null)
  useEffect(() => {
    if (!now || (typeof now === 'number' && seen.has(now))) return
    if (typeof now === 'number') seen.add(now)
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    ref.current?.scrollIntoView({ block: 'nearest', behavior: calm ? 'auto' : 'smooth' })
  }, [now])
  return ref
}

/** What a button does and did, in the order of these jobs' checks. Goes below that button. */
export function Result({ of, children }: { of: Job[]; children: ReactNode }) {
  const { job, error } = useSetup()
  const busy = job !== null && of.includes(job)
  const ref = useShown<HTMLDivElement>(busy ? 'busy' : error && of.includes(error.job) ? error.at : false)
  return (
    <div ref={ref} className="grid scroll-my-6 gap-6 empty:hidden">
      {children}
    </div>
  )
}

/** What went wrong in these jobs, and what to do about it. Goes below the button that started them. */
export function Failure({ of, problem }: { of: Job[]; problem?: string }) {
  const { error } = useSetup()
  const ours = error && of.includes(error.job)
  const ref = useShown<HTMLDivElement>(problem || (ours && error.at) || false)
  if (!problem && !ours) return null
  return (
    <div ref={ref} className="scroll-my-6">
      <Explained of={of} problem={problem} />
    </div>
  )
}

function CopyLog() {
  const { said, copy } = useCopyLog()
  return (
    <button
      type="button"
      onClick={copy}
      className="-my-1.5 inline-flex min-h-11 items-center gap-2 justify-self-start text-small underline underline-offset-4"
    >
      <ClipboardCopy aria-hidden className="size-4 shrink-0" />
      <span aria-live="polite">{said}</span>
    </button>
  )
}

function Explained({ of, problem }: { of: Job[]; problem?: string | undefined }) {
  const state = useSetup()
  if (problem) return <Notice tone="bad" title={problem} />
  const { error } = state
  if (!error || !of.includes(error.job)) return null
  const help = HELP[error.help]
  if (!help)
    return (
      <Notice tone="bad" title={error.text}>
        <CopyLog />
      </Notice>
    )
  return (
    <Notice tone="bad" title={help.title}>
      {help.body?.(state)}
      <p className="text-small text-ink-soft">{error.text.replace(/ ?\(?docs\/[\w.-]+(, "[^"]+")?\)?/g, '')}</p>
      <CopyLog />
    </Notice>
  )
}
