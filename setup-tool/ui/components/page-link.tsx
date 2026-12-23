// A way to another page of the setup. A link, so that it can also be opened in a tab of its own, as the guide often is.
import type { ComponentProps } from 'react'
import type { Page } from '../steps.ts'

// The key is in the hash, and every address of the setup needs it.
export const PageLink = ({ to, go, ...rest }: { to: Page; go: (page: Page) => void } & ComponentProps<'a'>) => (
  <a
    href={`?step=${to}${location.hash}`}
    onClick={(e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      e.preventDefault()
      go(to)
    }}
    {...rest}
  />
)
