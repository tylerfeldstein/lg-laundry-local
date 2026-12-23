// The washer from the dashboard card. Its drum fills as the setup gets on, it washes while something is being done, and it
// ends its cycle when everything is (DESIGN.md).
import { useEffect, useRef, useState } from 'react'
import { createView, type View } from '../../../custom_components/lg_laundry/frontend/laundry-machine-3d.js'
import picture from '../../../custom_components/lg_laundry/frontend/washer.svg'
import { isDark, onAppearance } from '../appearance.ts'

const STILL = '(prefers-reduced-motion: reduce)'

export function Washer({ done, of, at, working }: { done: number; of: number; at: number; working: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const view = useRef<View | null>(null)
  const [plain, setPlain] = useState(false)
  const [, look] = useState(0)

  useEffect(() => {
    if (!canvas.current) return
    try {
      view.current = createView(canvas.current, 'washer')
    } catch {
      // This browser has no WebGL 2.
      return setPlain(true)
    }
    const size = new ResizeObserver(() => view.current?.resize())
    size.observe(canvas.current)
    const again = () => look((n) => n + 1)
    const still = matchMedia(STILL)
    still.addEventListener('change', again)
    const forget = onAppearance(again)
    view.current.show(true)
    look(1)
    return () => {
      size.disconnect()
      still.removeEventListener('change', again)
      forget()
      view.current?.destroy()
    }
  }, [])

  useEffect(() => {
    const state = done === of ? 'done' : working ? 'washing' : 'rinse_hold'
    const dark = isDark()
    view.current?.update({
      state,
      phase: state,
      progress: done / of,
      fill: 0.1 + 0.8 * (done / of),
      display: done === of ? 'End' : `${at}-${of}`,
      soil: 0.06,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--color-water').trim(),
      finish: dark ? 'white' : '',
      dark,
      still: matchMedia(STILL).matches,
    })
  })

  const about = `A washer. ${done} of ${of} steps are done.`
  const size = 'h-20 w-auto shrink-0 wide:h-48 wide:tall:h-60'
  return plain ? (
    <img src={picture} alt={about} className={size} />
  ) : (
    <canvas ref={canvas} role="img" aria-label={about} className={`aspect-washer ${size}`} />
  )
}
