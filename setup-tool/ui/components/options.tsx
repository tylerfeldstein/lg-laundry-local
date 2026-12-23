// What is needed now and then, behind one button in the bar at the top: light or dark, and the log. On a phone also the Home
// Assistant that is signed in, which has no room in the bar there.
import { Check, ChevronDown, ClipboardCopy, Monitor, Moon, Sun } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { applyTheme, type Theme, theme } from '../appearance.ts'
import { log, useSetup } from '../setup.ts'
import { cx } from './basics.tsx'
import { Connected } from './connected.tsx'

const THEMES = [
  ['system', 'As the system', Monitor],
  ['light', 'Light', Sun],
  ['dark', 'Dark', Moon],
] as const

const ROW = 'flex min-h-11 w-full items-center gap-3 rounded-field px-3 text-left hover:bg-frame'

function Themes() {
  const [now, setNow] = useState<Theme>(theme)
  return (
    <fieldset>
      <legend className="px-3 pt-1 pb-1 text-small font-strong text-ink-soft">Light or dark</legend>
      {THEMES.map(([key, name, Icon]) => (
        <label
          key={key}
          className={cx(ROW, 'has-focus-visible:outline-3 has-focus-visible:outline-ink', now === key && 'font-strong')}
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
          <Icon aria-hidden className="size-5 shrink-0 text-ink-soft" />
          <span className="flex-1">{name}</span>
          {now === key && <Check aria-hidden className="size-5 shrink-0 text-action" />}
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
      onClick={async () => {
        await navigator.clipboard.writeText(await log())
        setCopied(true)
        setTimeout(() => setCopied(false), 1800)
      }}
      className={cx(ROW, 'items-start py-2.5')}
    >
      <Icon aria-hidden className="mt-0.5 size-5 shrink-0 text-ink-soft" />
      <span aria-live="polite">
        <span className="block">{copied ? 'Copied' : 'Copy the log'}</span>
        <span className="block text-small text-ink-soft">
          To put in an issue on GitHub. Passwords and ids are left out.
        </span>
      </span>
    </button>
  )
}

/** A disclosure (WAI-ARIA): the button says whether it is open, and Escape, a click elsewhere or leaving it closes it. */
export function Options() {
  const { home } = useSetup()
  const [open, setOpen] = useState(false)
  const id = useId()
  const all = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const press = (e: PointerEvent) => {
      if (!all.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    addEventListener('pointerdown', press)
    addEventListener('keydown', key)
    return () => {
      removeEventListener('pointerdown', press)
      removeEventListener('keydown', key)
    }
  }, [open])
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: it only notices that the focus has left
    <div
      ref={all}
      className="relative"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false)
      }}
    >
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={cx(
          '-mr-3 flex min-h-11 items-center gap-1.5 rounded-field px-3 font-medium transition-colors duration-150 hover:bg-frame wide:mr-0 wide:ring-1 wide:ring-edge wide:ring-inset wide:hover:ring-ink',
          open && 'bg-frame',
        )}
      >
        Options
        <ChevronDown
          aria-hidden
          className={cx('size-5 shrink-0 transition-transform duration-150', open && 'rotate-180')}
        />
      </button>
      <div
        id={id}
        hidden={!open}
        className="absolute top-full right-0 mt-2 w-menu rounded-panel bg-surface p-2 ring-1 ring-edge"
      >
        {home && (
          <div className="border-b border-line px-3 pt-2 pb-3 sm:hidden">
            <Connected />
          </div>
        )}
        <div className="border-b border-line py-2">
          <Themes />
        </div>
        <div className="pt-2">
          <CopyLog />
        </div>
      </div>
    </div>
  )
}
