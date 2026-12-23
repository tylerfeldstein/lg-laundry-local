// Still pictures of the washer and the dryer: black steel on a light page, white on a dark one.
import dryerBlack from '../pictures/dryer-black.webp'
import dryerWhite from '../pictures/dryer-white.webp'
import washerBlack from '../pictures/washer-black.webp'
import washerWhite from '../pictures/washer-white.webp'
import { cx } from './basics.tsx'

const PICTURES = { washer: [washerBlack, washerWhite], dryer: [dryerBlack, dryerWhite] } as const
export type Kind = keyof typeof PICTURES

/** `alt` stays empty where the name is next to it. */
export const MachinePicture = ({ kind, alt = '', className }: { kind: Kind; alt?: string; className: string }) => (
  <>
    <img src={PICTURES[kind][0]} alt={alt} className={cx('aspect-washer dark:hidden', className)} />
    <img src={PICTURES[kind][1]} alt={alt} className={cx('hidden aspect-washer dark:block', className)} />
  </>
)

export const Pair = ({ className }: { className: string }) => (
  <span className="flex justify-center">
    <MachinePicture kind="washer" className={className} />
    <MachinePicture kind="dryer" className={className} />
  </span>
)
