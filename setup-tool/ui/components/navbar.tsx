// The bar at the top, on the same grid as the page below it: the name above the side, the pages above the content, and at the
// end which Home Assistant this is about, and the options.
import { useSetup } from '../setup.ts'
import { current, NAMES, type Page } from '../steps.ts'
import { cx } from './basics.tsx'
import { Connected } from './connected.tsx'
import { Options } from './options.tsx'
import { PageLink } from './page-link.tsx'

export function Navbar({ at, go }: { at: Page; go: (page: Page) => void }) {
  const next = current(useSetup())
  const setup = at === 'guide' ? next : at
  const pages = [
    ['Setup', setup, at !== 'guide'],
    [NAMES.guide, 'guide', at === 'guide'],
  ] as const
  return (
    <header className="sticky top-0 z-10 border-b border-line bg-surface low:static">
      <div className="mx-auto flex h-14 max-w-page items-center gap-5 px-4 sm:px-6 wide:h-16 wide:gap-12 wide:px-8">
        {/* For the keyboard. A link would need the hash, which has the key. */}
        <button
          type="button"
          onClick={() => document.querySelector<HTMLElement>('main h1')?.focus()}
          className="sr-only rounded-field bg-action font-strong text-on-action focus-visible:not-sr-only focus-visible:absolute focus-visible:z-10 focus-visible:px-4 focus-visible:py-2"
        >
          Skip to the page
        </button>
        <PageLink
          to={setup}
          go={go}
          className="flex shrink-0 items-center gap-3 rounded-field font-wide text-lead font-strong wide:w-side"
        >
          <img src="/icon.svg" alt="" width="32" height="32" className="size-8" />
          <span className="sr-only sm:not-sr-only">Laundry Setup</span>
        </PageLink>
        <nav aria-label="Pages" className="flex h-full gap-5 sm:gap-8">
          {pages.map(([name, page, here]) => (
            <PageLink
              key={name}
              to={page}
              go={go}
              aria-current={here ? 'page' : undefined}
              className={cx(
                'flex h-full items-center border-y-3 border-transparent font-medium -outline-offset-4 transition-colors duration-150',
                here ? 'border-b-action text-ink' : 'text-ink-soft hover:border-b-line hover:text-ink',
              )}
            >
              {name}
            </PageLink>
          ))}
        </nav>
        <div className="ml-auto flex min-w-0 items-center gap-6">
          <div className="hidden min-w-0 sm:block">
            <Connected />
          </div>
          <Options />
        </div>
      </div>
    </header>
  )
}
