// The contents of a long page, next to it. It shows which part is on the screen.
import { useEffect, useState } from 'react'
import { cx } from './basics.tsx'

export function Contents({ parts }: { parts: readonly (readonly [id: string, title: string])[] }) {
  const [here, setHere] = useState<string | undefined>(parts[0]?.[0])
  useEffect(() => {
    const look = () => {
      const end = innerHeight + scrollY >= document.documentElement.scrollHeight - 2
      const above = parts.filter(
        ([id]) => (document.getElementById(id)?.getBoundingClientRect().top ?? 1) < innerHeight / 3,
      )
      setHere((end ? parts.at(-1) : (above.at(-1) ?? parts[0]))?.[0])
    }
    look()
    addEventListener('scroll', look, { passive: true })
    return () => removeEventListener('scroll', look)
  }, [parts])
  return (
    <nav
      aria-label="In this guide"
      className="rounded-panel bg-surface p-3 ring-1 ring-line wide:tall:sticky wide:tall:top-24 wide:w-side wide:shrink-0 wide:bg-ground wide:p-0 wide:ring-0"
    >
      <p className="px-3 pb-2 text-small font-strong text-ink-soft">In this guide</p>
      <ul className="sm:grid sm:grid-cols-2 wide:block">
        {parts.map(([id, title]) => (
          <li key={id}>
            <button
              type="button"
              aria-current={here === id ? 'location' : undefined}
              onClick={() => {
                const part = document.getElementById(id)
                part?.scrollIntoView()
                part?.querySelector('h2')?.focus({ preventScroll: true })
              }}
              className={cx(
                'flex min-h-11 w-full items-center rounded-field px-3 text-left transition-colors duration-150 hover:bg-frame hover:text-ink',
                here === id ? 'text-ink-soft wide:bg-picked wide:font-strong wide:text-ink' : 'text-ink-soft',
              )}
            >
              {title}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  )
}
