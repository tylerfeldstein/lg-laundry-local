// The washer from the dashboard card. Its drum fills as the setup gets on, it washes while something is being done, and it
// ends its cycle when everything is (DESIGN.md).
import { useEffect, useRef, useState } from 'react'
import dryerPicture from '../../../custom_components/lg_laundry/frontend/dryer.svg'
import { createView, type View } from '../../../custom_components/lg_laundry/frontend/laundry-machine-3d.js'
import washerPicture from '../../../custom_components/lg_laundry/frontend/washer.svg'
import { isDark, onAppearance } from '../appearance.ts'
import { cx } from './basics.tsx'

const STILL = '(prefers-reduced-motion: reduce)'

type Look = Omit<Parameters<View['update']>[0], 'accent' | 'finish' | 'dark' | 'still'>

/** The machine from the dashboard card, which moves unless the system asks for less motion. */
function Machine3d({
  kind,
  look,
  alt,
  className,
}: {
  kind: 'washer' | 'dryer'
  look: Look
  alt: string
  className: string
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<View | null>(null)
  const [plain, setPlain] = useState(false)
  const [, redraw] = useState(0)

  useEffect(() => {
    if (!canvas.current) return
    try {
      view.current = createView(canvas.current, kind)
    } catch {
      // This browser has no WebGL 2.
      return setPlain(true)
    }
    const size = new ResizeObserver(() => view.current?.resize())
    size.observe(canvas.current)
    const again = () => redraw((n) => n + 1)
    const still = matchMedia(STILL)
    still.addEventListener('change', again)
    const forget = onAppearance(again)
    view.current.show(true)
    redraw(1)
    return () => {
      size.disconnect()
      still.removeEventListener('change', again)
      forget()
      view.current?.destroy()
    }
  }, [kind])

  useEffect(() => {
    const dark = isDark()
    view.current?.update({
      ...look,
      accent: getComputedStyle(document.documentElement)
        .getPropertyValue(`--color-${kind === 'dryer' ? 'warmth' : 'water'}`)
        .trim(),
      finish: dark ? 'white' : '',
      dark,
      still: matchMedia(STILL).matches,
    })
  })

  return plain ? (
    <img src={kind === 'dryer' ? dryerPicture : washerPicture} alt={alt} className={className} />
  ) : (
    <canvas ref={canvas} role="img" aria-label={alt} className={cx('aspect-washer', className)} />
  )
}

export function Washer({ done, of, at, working }: { done: number; of: number; at: number; working: boolean }) {
  const state = done === of ? 'done' : working ? 'washing' : 'rinse_hold'
  return (
    <Machine3d
      kind="washer"
      look={{
        state,
        phase: state,
        progress: done / of,
        fill: 0.1 + 0.8 * (done / of),
        display: done === of ? 'End' : `${at}-${of}`,
        soil: 0.06,
      }}
      alt={`A washer. ${done} of ${of} steps are done.`}
      className="h-20 w-auto shrink-0 wide:h-48 wide:tall:h-60"
    />
  )
}

/** One of the user's machines. Its drum turns while the page waits for it, and then it shows what the machine does. */
export function LiveMachine({
  kind,
  waiting,
  state,
  className,
}: {
  kind: 'washer' | 'dryer'
  waiting: boolean
  state: string | null
  className: string
}) {
  const now = waiting ? (kind === 'dryer' ? 'drying' : 'washing') : (state ?? 'idle')
  return (
    <Machine3d
      kind={kind}
      look={{ state: now, phase: now, progress: waiting ? 0 : 0.5, fill: waiting ? 0.4 : 0, display: '', soil: 0 }}
      alt=""
      className={className}
    />
  )
}
