// What someone typed or pressed and that isn't in the setup yet. It is there again when the page is: a phone loads a page anew
// when its owner comes back from another app, and at the machine that happens all the time. It goes with the tab.
import { useCallback, useState } from 'react'

const place = (id: string, name: string) => `codes ${id} ${name}`

function read<T>(at: string, first: T): T {
  try {
    const text = sessionStorage.getItem(at)
    return text ? (JSON.parse(text) as T) : first
  } catch {
    return first
  }
}

/** As useState, but it is still there when the page is loaded again. A change also counts once nothing shows it any more. */
export function useKept<T>(id: string, name: string, first: T): [T, (change: (now: T) => T) => T] {
  const at = place(id, name)
  const [now, setNow] = useState<T>(() => read(at, first))
  // biome-ignore lint/correctness/useExhaustiveDependencies: what is there first never changes
  const set = useCallback(
    (change: (now: T) => T) => {
      const next = change(read(at, first))
      try {
        sessionStorage.setItem(at, JSON.stringify(next))
      } catch {} // A browser that keeps nothing. The page works, but a reload loses this.
      setNow(next)
      return next
    },
    [at],
  )
  return [now, set]
}

/** All of it, or only these. */
export function forgetKept(id: string, ...names: string[]): void {
  try {
    for (const at of Object.keys(sessionStorage))
      if (names.length ? names.some((name) => at === place(id, name)) : at.startsWith(place(id, '')))
        sessionStorage.removeItem(at)
  } catch {}
}
