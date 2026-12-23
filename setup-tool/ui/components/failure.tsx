import type { Job } from '../../src/web/state.ts'
import { HELP } from '../help.tsx'
import { useSetup } from '../setup.ts'
import { Notice } from './basics.tsx'

/** What went wrong in these jobs, and what to do about it. */
export function Failure({ of, problem }: { of: Job[]; problem?: string }) {
  const state = useSetup()
  if (problem) return <Notice tone="bad" title={problem} />
  const { error } = state
  if (!error || !of.includes(error.job)) return null
  const help = HELP[error.help]
  if (!help) return <Notice tone="bad" title={error.text} />
  return (
    <Notice tone="bad" title={help.title}>
      {help.body?.(state)}
      <p className="text-small text-ink-soft">{error.text.replace(/ ?\(?docs\/[\w.-]+(, "[^"]+")?\)?/g, '')}</p>
    </Notice>
  )
}
