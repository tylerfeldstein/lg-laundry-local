// The Home Assistant that all of this is about, and whether it answers.
import { useSetup } from '../setup.ts'
import { Logo } from './logo.tsx'

export function Connected() {
  const { home } = useSetup()
  if (!home) return null
  return (
    <p className="flex min-w-0 items-center gap-2.5 text-small">
      <Logo name="home" />
      <span className="grid min-w-0">
        <span translate="no" className="truncate font-strong">
          {new URL(home.url).host}
        </span>
        <span className={home.reachable ? 'text-ink-soft' : 'text-bad'}>
          {home.reachable ? 'Signed in' : 'Doesn’t answer'}
        </span>
      </span>
    </p>
  )
}
