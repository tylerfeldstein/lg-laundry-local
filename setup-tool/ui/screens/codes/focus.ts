// Many buttons go away when they are pressed: a deleted answer takes its Delete along. The browser then gives the focus to the
// whole page, and someone with a keyboard or a screen reader is back at the top of it. This finds the nearest thing that is left.
import { type RefObject, useEffect } from 'react'

const HEADINGS = 'h1, h2, h3'
const PRESSED = 'button:not(:disabled), summary, a[href]'
type Step = { box: Element; at: number }

/** Where it was, from the inside to the outside: each box, and which child of it. */
function wayTo(el: Element, root: Element): Step[] {
  const way: Step[] = []
  for (let now = el; now !== root && now.parentElement; now = now.parentElement)
    way.push({ box: now.parentElement, at: [...now.parentElement.children].indexOf(now) })
  return way
}

const there = (el: Element | null | undefined): boolean =>
  !!el?.isConnected && !el.matches(':disabled') && (el.checkVisibility?.() ?? true)

/** What took its place, such as the next row, or else the heading of the part it was in. */
function nearest(way: Step[]): HTMLElement | undefined {
  for (const { box, at } of way) {
    if (!box.isConnected) continue
    const next = box.children[Math.min(at, box.children.length - 1)]
    const button = next && [next, ...next.querySelectorAll(PRESSED)].find((el) => el.matches(PRESSED) && there(el))
    if (button) return button as HTMLElement
    const heading = [...box.querySelectorAll(HEADINGS)].find(there)
    if (heading) return heading as HTMLElement
  }
  return undefined
}

export function useNearestFocus(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const page = root.current
    if (!page) return
    let last: { el: HTMLElement; way: Step[]; seen: boolean } | null = null
    const come = ({ target }: FocusEvent) => {
      const el = target as HTMLElement
      last = { el, way: wayTo(el, page), seen: el.matches(':focus-visible') }
    }
    // It went on by itself, and wasn't taken away.
    const leave = ({ target }: FocusEvent) =>
      queueMicrotask(() => {
        if (last?.el === target && there(last.el)) last = null
      })
    const look = () => {
      const now = document.activeElement
      if (!last || (now && now !== document.body && now !== last.el)) return
      if (there(last.el)) return now === last.el ? undefined : last.el.focus({ preventScroll: true })
      // It is only off for a moment, while it does what it was pressed for.
      if (last.el.isConnected && last.el.getAttribute('aria-busy') === 'true') return
      const { way, seen } = last
      const to = nearest(way)
      if (!to) return
      if (to.matches(HEADINGS)) to.tabIndex = -1
      to.focus({ preventScroll: true })
      if (seen) to.scrollIntoView({ block: 'nearest' })
    }
    const watch = new MutationObserver(look)
    watch.observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled', 'hidden'] })
    page.addEventListener('focusin', come)
    page.addEventListener('focusout', leave)
    return () => {
      watch.disconnect()
      page.removeEventListener('focusin', come)
      page.removeEventListener('focusout', leave)
    }
  }, [root])
}
