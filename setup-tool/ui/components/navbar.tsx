// The bar at the top: where you are, which Home Assistant it is about, the log, and light or dark.
import { Check, ClipboardCopy, Monitor, Moon, Sun } from 'lucide-react'
import { useState } from 'react'
import { applyTheme, type Theme, theme } from '../appearance.ts'
import { log, useSetup } from '../setup.ts'
import { current, NAMES, type Page } from '../steps.ts'
import { cx } from './basics.tsx'
import { Logo } from './logo.tsx'

const THEMES = [
  ['system', 'As the system', Monitor],
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
] as const

function ThemeSwitch() {
  const [now, setNow] = useState<Theme>(theme)
  return (
    <fieldset className="flex rounded-field bg-ground p-1 ring-1 ring-line ring-inset">
      <legend className="sr-only">Light or dark</legend>
      {THEMES.map(([key, name, Icon]) => (
        <label
          key={key}
          title={name}
          className={cx(
            'grid size-8 place-items-center rounded-field has-focus-visible:outline-3 has-focus-visible:outline-ink',
            now === key ? 'bg-surface text-ink ring-1 ring-edge' : 'text-ink-soft hover:text-ink',
          )}
        >
          <input
            type="radio"
            name="theme"
            className="sr-only"
            checked={now === key}
            onChange={() => {
              applyTheme(key)
              setNow(key)
            }}
          />
          <Icon aria-hidden className="size-4" />
          <span className="sr-only">{name}</span>
        </label>
      ))}
    </fieldset>
  )
}

function CopyLog() {
  const [copied, setCopied] = useState(false)
  const Icon = copied ? Check : ClipboardCopy
  return (
    <button
      type="button"
      title="To put in an issue on GitHub. Passwords and ids are left out."
      onClick={async () => {
        await navigator.clipboard.writeText(await log())
        setCopied(true)
        setTimeout(() => setCopied(false), 1800)
      }}
      className="flex min-h-10 items-center gap-2 rounded-field px-2 text-small font-strong text-ink-soft hover:text-ink"
    >
      <Icon aria-hidden className="size-4 shrink-0" />
      <span className="sr-only wide:not-sr-only">{copied ? 'Copied' : 'Copy the log'}</span>
    </button>
  )
}

export function Navbar({ at, go }: { at: Page; go: (page: Page) => void }) {
  const state = useSetup()
  const { home } = state
  const next = current(state)
  const pages = [
    ['Setup', at === 'guide' ? next : at, at !== 'guide'],
    [NAMES.guide, 'guide', at === 'guide'],
  ] as const
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface">
      <div className="mx-auto flex h-16 max-w-page items-center gap-3 px-4 wide:gap-8 wide:px-8">
        {/* For the keyboard. A link would need the hash, which has the key. */}
        <button
          type="button"
          onClick={() => document.querySelector<HTMLElement>('main h1')?.focus()}
          className="sr-only font-strong focus-visible:not-sr-only"
        >
          Skip to the page
        </button>
        <p className="flex items-center gap-3 font-wide font-strong">
          <img src="/icon.svg" alt="" className="size-8" />
          <span className="sr-only wide:not-sr-only">LG Laundry</span>
        </p>
        <nav aria-label="Pages" className="flex h-full gap-1">
          {pages.map(([name, page, here]) => (
            <button
              key={name}
              type="button"
              aria-current={here ? 'page' : undefined}
              onClick={() => go(page)}
              className={cx(
                'h-full border-y-3 border-transparent px-3 font-strong -outline-offset-4',
                here ? 'border-b-ink text-ink' : 'text-ink-soft hover:text-ink',
              )}
            >
              {name}
            </button>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-2 wide:gap-4">
          {home && (
            <p className="hidden items-center gap-2 text-small wide:flex">
              <Logo name="home" />
              <span className="grid">
                <span className="font-strong">{new URL(home.url).host}</span>
                <span className={home.reachable ? 'text-ink-soft' : 'text-bad'}>
                  {home.reachable ? 'Signed in' : 'Doesn’t answer'}
                </span>
              </span>
            </p>
          )}
          <CopyLog />
          <ThemeSwitch />
        </div>
      </div>
    </header>
  )
}
