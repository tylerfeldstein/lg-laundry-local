// A diagram of who talks to whom: the home as a frame, LG outside of it, and on each line what goes there. Made of text and
// not of a picture, so that it can be read at any size, in light and dark, and by a screen reader.
import { ArrowDown, ChevronRight, House, X } from 'lucide-react'
import { Fragment } from 'react'
import { cx } from './basics.tsx'
import { Logo, type LogoName } from './logo.tsx'
import { Pair } from './machine.tsx'

const PLACES = {
  machine: ['Washer and dryer', []],
  home: ['Home Assistant', ['home'], '192.168.1.20'],
  dns: ['Your DNS server', ['adguard', 'pihole', 'unifi'], '192.168.1.2'],
  proxy: ['Your reverse proxy', ['nginx', 'caddy', 'traefik'], '192.168.1.30'],
  broker: ['Your MQTT broker', ['mosquitto'], '192.168.1.40'],
  firewall: ['Your firewall', ['opnsense', 'pfsense', 'unifi']],
  computer: ['This computer', ['computer']],
  lg: ['LG’s cloud', ['makerCloud']],
} satisfies Record<string, [name: string, logos: LogoName[], example?: string]>
export type Place = keyof typeof PLACES
/** What is said on the way, and to whom; one after the other. */
export type Way = [string, Place][]

function Stop({ place, strong, apart }: { place: Place; strong?: boolean; apart?: boolean }) {
  const [name, logos, example]: [string, LogoName[], string?] = PLACES[place]
  return (
    <span
      className={cx(
        'flex flex-col items-center justify-center gap-2 rounded-field bg-surface p-3 text-center text-small font-strong wide:w-36 wide:shrink-0',
        strong ? 'ring-2 ring-ink' : 'ring-1 ring-line',
      )}
    >
      {place === 'machine' ? (
        <Pair className="h-24 w-auto" />
      ) : (
        <span className="flex gap-1.5">
          {logos.map((logo) => (
            <Logo key={logo} name={logo} big={logos.length === 1} />
          ))}
        </span>
      )}
      <span>
        {name}
        {apart && example && <span className="block font-code font-normal text-ink-soft">{example}</span>}
      </span>
    </span>
  )
}

/** An arrow with what goes along it. `cut`: nothing does any more. */
const Line = ({ words, cut, again }: { words: string; cut?: boolean; again?: boolean }) => (
  <span className="flex min-w-0 items-center justify-center gap-2 text-center text-small wide:min-w-28 wide:flex-1 wide:flex-col wide:gap-1 wide:px-2">
    {cut ? (
      <X aria-hidden className="size-5 shrink-0 text-bad wide:hidden" />
    ) : (
      <ArrowDown aria-hidden className="size-5 shrink-0 text-edge wide:hidden" />
    )}
    <span className={cx(cut && 'text-ink-soft')}>
      {again && <span className="wide:hidden">From the machine again: </span>}
      {words}
    </span>
    <span aria-hidden className="hidden w-full items-center wide:flex">
      {cut ? (
        <>
          <span className="flex-1 border-t-2 border-dashed border-edge" />
          <X className="size-5 shrink-0 text-bad" />
          <span className="flex-1 border-t-2 border-dashed border-edge" />
        </>
      ) : (
        <>
          <span className="h-0.5 flex-1 bg-edge" />
          <ChevronRight className="-ml-3.5 size-5 shrink-0 text-edge" />
        </>
      )}
    </span>
  </span>
)

/** Ways that end at the same place share it. */
function Ways({ ways, apart }: { ways: Way[]; apart?: boolean }) {
  const ends: { end: Place; ways: Way[] }[] = []
  for (const way of ways) {
    const end = way.at(-1)?.[1] ?? 'home'
    const last = ends.at(-1)
    if (last?.end === end) last.ways.push(way)
    else ends.push({ end, ways: [way] })
  }
  return (
    <ul className="grid min-w-0 flex-1 gap-3">
      {ends.map(({ end, ways }, at) => (
        <li key={end} className="grid gap-3 wide:flex wide:gap-0">
          <span className="grid min-w-0 flex-1 content-around gap-3">
            {ways.map((way, nth) => (
              <span key={way.join()} className="grid gap-3 wide:flex wide:items-center wide:gap-0">
                {way.map(([words, place], i) => (
                  <Fragment key={words}>
                    <Line words={words} again={i === 0 && at + nth > 0} />
                    {i < way.length - 1 && <Stop place={place} apart={apart} />}
                  </Fragment>
                ))}
                {/* On a narrow screen each way is on its own. */}
                {nth < ways.length - 1 && (
                  <span className="grid wide:hidden">
                    <Stop place={end} strong={end === 'home'} apart={apart} />
                  </span>
                )}
              </span>
            ))}
          </span>
          <Stop place={end} strong={end === 'home'} apart={apart} />
        </li>
      ))}
    </ul>
  )
}

export const Flow = ({
  from = 'machine',
  about,
  ways,
  lg,
  apart,
}: {
  from?: Place
  about: string
  ways: Way[]
  /** What goes to LG, outside of the home; `cut` when that is over. */
  lg?: { words: string; cut?: boolean }
  /** Each on a computer of its own, with an example of its address. */
  apart?: boolean
}) => (
  <figure className="grid gap-3">
    <div className="grid gap-3 wide:flex wide:items-stretch wide:gap-0">
      <div
        className={cx('grid min-w-0 gap-3 rounded-panel bg-frame p-4 ring-1 ring-line', ways.length > 0 && 'flex-1')}
      >
        <p className="flex items-center gap-2 text-small font-strong text-ink-soft">
          <House aria-hidden className="size-4" />
          In your home
        </p>
        <div className="grid gap-3 wide:flex wide:gap-0">
          <Stop place={from} />
          {ways.length > 0 && <Ways ways={ways} apart={apart} />}
        </div>
      </div>
      {lg && (
        <span
          className={cx('grid gap-3 wide:flex wide:items-center wide:gap-0', ways.length > 0 ? 'wide:w-64' : 'flex-1')}
        >
          <Line {...lg} />
          <Stop place="lg" />
        </span>
      )}
    </div>
    <figcaption className="max-w-text text-small text-ink-soft">{about}</figcaption>
  </figure>
)
