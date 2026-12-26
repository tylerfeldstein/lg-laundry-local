// The parts every screen is made of (DESIGN.md). One of each: a screen that needs another kind gets a variant here.
import {
  Check,
  ChevronDown,
  CircleAlert,
  CircleCheck,
  Copy,
  Eye,
  EyeOff,
  Info,
  LoaderCircle,
  type LucideIcon,
} from 'lucide-react'
import { type ComponentProps, type ReactNode, useId, useState } from 'react'

export const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

export const Spinner = () => (
  <LoaderCircle aria-hidden className="size-5 shrink-0 animate-turn motion-reduce:animate-none" />
)

const KINDS = {
  main: 'bg-action px-5 text-on-action enabled:hover:bg-action-deep enabled:active:bg-action',
  plain:
    'bg-surface px-5 text-ink ring-1 ring-edge ring-inset enabled:hover:bg-frame enabled:hover:ring-ink enabled:active:bg-picked',
  // Its words are on the edge that everything else is on, also on a line of their own, though its area is wider.
  quiet: '-mx-2.5 px-2.5 text-action enabled:hover:bg-frame enabled:active:bg-picked',
}
const BUTTON =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-field font-strong transition-colors duration-150'

type ButtonProps = ComponentProps<'button'> & { kind?: keyof typeof KINDS; busy?: boolean; icon?: LucideIcon }
export function Button({ kind = 'plain', busy, icon: Icon, className, children, disabled, ...rest }: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || busy}
      aria-busy={busy}
      className={cx(BUTTON, 'disabled:opacity-60', KINDS[kind], className)}
      {...rest}
    >
      {busy ? <Spinner /> : Icon ? <Icon aria-hidden className="size-5 shrink-0" /> : null}
      {children}
    </button>
  )
}

/** `main`: the ones that end the task on this screen, with a line above them, always in the same place. `note`: what to know
 * before choosing one, so it is above them. */
export const Actions = ({ main, note, children }: { main?: boolean; note?: ReactNode; children: ReactNode }) => (
  <div className={cx('grid gap-4', main && 'border-t border-line pt-6')}>
    {note && <p className="max-w-text text-small text-ink-soft">{note}</p>}
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2">{children}</div>
  </div>
)

/** To another site. `button`: where going there is what to do on this screen. */
export const Link = ({ href, button, children }: { href: string; button?: 'main' | 'plain'; children: ReactNode }) => (
  <a
    href={href}
    target="_blank"
    rel="noreferrer"
    className={
      button
        ? cx(
            BUTTON,
            'px-5',
            button === 'main'
              ? 'bg-action text-on-action hover:bg-action-deep'
              : 'bg-surface text-ink ring-1 ring-edge ring-inset hover:bg-frame hover:ring-ink',
          )
        : 'font-strong underline decoration-edge underline-offset-4 hover:decoration-ink'
    }
  >
    {children}
  </a>
)

/** From one part of a screen to the next. */
const RHYTHM = 'grid gap-6 wide:gap-8'
export const Form = ({ children, ...rest }: ComponentProps<'form'>) => (
  <form className={RHYTHM} {...rest}>
    {children}
  </form>
)
/** Fields that belong together. */
export const Fields = ({ children }: { children: ReactNode }) => <div className="grid gap-5">{children}</div>

const FIELD =
  'min-h-11 w-full rounded-field bg-surface px-3 text-body text-ink ring-1 ring-edge ring-inset placeholder:text-ink-soft hover:ring-ink'

type FieldProps = { label: string; hint?: ReactNode; error?: string }
/** As wide as what goes into it. `long`: for a path. */
function Labelled({
  label,
  hint,
  error,
  id,
  long,
  children,
}: FieldProps & { id: string; long?: boolean; children: ReactNode }) {
  return (
    <div className={cx('grid gap-1.5', !long && 'max-w-field')}>
      <label htmlFor={id} className="font-strong">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-about`} role="alert" className="text-small text-bad">
          {error}
        </p>
      ) : hint ? (
        <p id={`${id}-about`} className="text-small text-ink-soft">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

export function TextField({
  label,
  hint,
  error,
  secret,
  code,
  long,
  words,
  ...rest
}: FieldProps & {
  secret?: boolean
  code?: boolean
  long?: boolean
  /** To pick from while typing; anything else can be typed too. */
  words?: string[] | undefined
} & ComponentProps<'input'>) {
  const id = useId()
  const [shown, setShown] = useState(false)
  return (
    <Labelled {...{ label, hint, error, id, long }}>
      <div className="relative">
        <input
          id={id}
          type={secret && !shown ? 'password' : 'text'}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="none"
          aria-invalid={!!error}
          aria-describedby={hint || error ? `${id}-about` : undefined}
          className={cx(FIELD, secret && 'pr-12', code && 'font-code')}
          list={words?.length ? `${id}-words` : undefined}
          {...rest}
        />
        {!!words?.length && (
          <datalist id={`${id}-words`}>
            {[...new Set(words)].map((word) => (
              <option key={word} value={word} />
            ))}
          </datalist>
        )}
        {secret && (
          <button
            type="button"
            onClick={() => setShown(!shown)}
            aria-label={shown ? 'Hide the password' : 'Show the password'}
            className="absolute inset-y-0 right-0 grid w-11 place-items-center rounded-field text-ink-soft hover:text-ink"
          >
            {shown ? <EyeOff aria-hidden className="size-5" /> : <Eye aria-hidden className="size-5" />}
          </button>
        )}
      </div>
    </Labelled>
  )
}

/** Nothing is chosen until the user does. */
export function SelectField<T extends string>({
  label,
  hint,
  error,
  value,
  options,
  onPick,
  required = true,
}: FieldProps & {
  value: T | null
  options: readonly (readonly [T, string])[]
  onPick: (value: T) => void
  required?: boolean
}) {
  const id = useId()
  return (
    <Labelled {...{ label, hint, error, id }}>
      <div className="relative">
        <select
          id={id}
          required={required}
          value={value ?? ''}
          aria-describedby={hint || error ? `${id}-about` : undefined}
          onChange={(e) => onPick(e.target.value as T)}
          className={cx(FIELD, 'appearance-none pr-10')}
        >
          {value === null && (
            <option value="" disabled>
              Choose…
            </option>
          )}
          {options.map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute top-3 right-3 size-5 text-ink-soft" />
      </div>
    </Labelled>
  )
}

type Option<T> = { key: T; name: string; about?: ReactNode; logo?: ReactNode; tag?: string }
/** One of a few, in one list with a line about each; `tiles` next to each other when there are many. Nothing is chosen until
 * the user does; what was found out has a tag. */
export function Choices<T extends string>({
  label,
  hint,
  value,
  options,
  tiles,
  picture,
  onPick,
}: {
  label: string
  hint?: ReactNode
  /** What the choice is about, above the options. */
  picture?: ReactNode
  value: T | null
  options: readonly Option<T>[]
  tiles?: boolean
  onPick: (value: T) => void
}) {
  const name = useId()
  return (
    <fieldset aria-describedby={hint ? `${name}-about` : undefined}>
      <legend className="pb-3 text-lead font-strong">{label}</legend>
      {hint && (
        <p id={`${name}-about`} className="-mt-2 max-w-text pb-4 text-small text-ink-soft">
          {hint}
        </p>
      )}
      {picture && <div className="pb-4">{picture}</div>}
      <div
        className={cx(
          'grid',
          tiles ? 'gap-2 sm:grid-cols-2 wide:grid-cols-3' : 'divide-y divide-line rounded-field border border-line',
        )}
      >
        {options.map((o) => (
          <label
            key={o.key}
            className={cx(
              'flex min-h-14 bg-surface py-3 transition-colors duration-150 has-checked:bg-picked has-checked:ring-2 has-checked:ring-action has-checked:ring-inset has-focus-visible:relative has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink',
              tiles
                ? 'gap-2.5 rounded-field px-2.5 ring-1 ring-line ring-inset hover:ring-edge'
                : 'gap-3 px-4 first:rounded-t-field last:rounded-b-field not-has-checked:hover:bg-frame',
              o.about ? 'items-start' : 'items-center',
            )}
          >
            <input
              type="radio"
              name={name}
              checked={value === o.key}
              onChange={() => onPick(o.key)}
              className={cx('size-4 shrink-0 accent-action outline-none', !!o.about && 'mt-1')}
            />
            {o.logo}
            <span className="min-w-0 flex-1">
              <span className="block font-medium break-words">{o.name}</span>
              {o.about && <span className="block max-w-text text-small text-pretty text-ink-soft">{o.about}</span>}
              {o.tag && <span className="block text-small text-good">{o.tag}</span>}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const TONES = {
  good: ['bg-good-tint', 'text-good', CircleCheck],
  bad: ['bg-bad-tint', 'text-bad', CircleAlert],
  note: ['bg-note-tint', 'text-note', Info],
} as const

export function Notice({
  tone = 'note',
  title,
  children,
}: {
  tone?: keyof typeof TONES
  title: string
  children?: ReactNode
}) {
  const [tint, colour, Icon] = TONES[tone]
  return (
    <div role={tone === 'bad' ? 'alert' : 'status'} className={cx('flex gap-3 rounded-field px-4 py-3.5', tint)}>
      <Icon aria-hidden className={cx('mt-0.5 size-5 shrink-0', colour)} />
      <div className="grid min-w-0 gap-2">
        <p className="font-strong break-words">{title}</p>
        {children}
      </div>
    </div>
  )
}

export type Row = { state: 'waiting' | 'running' | 'ok' | 'failed'; name: string; about?: string }
/** What was checked or done, one row each. */
export const Rows = ({ rows }: { rows: Row[] }) => (
  <ul aria-live="polite" className="-my-3 divide-y divide-line">
    {rows.map((r) => (
      <li key={r.name} className="flex items-start gap-3 py-3">
        {r.state === 'ok' ? (
          <CircleCheck aria-label="Done" className="mt-0.5 size-5 shrink-0 text-good" />
        ) : r.state === 'failed' ? (
          <CircleAlert aria-label="Failed" className="mt-0.5 size-5 shrink-0 text-bad" />
        ) : r.state === 'running' ? (
          <span className="mt-0.5">
            <Spinner />
          </span>
        ) : (
          <span aria-hidden className="m-1 mt-1.5 size-3 shrink-0 rounded-round ring-2 ring-edge ring-inset" />
        )}
        <span className="min-w-0">
          <span className={cx('block', r.state === 'waiting' ? 'text-ink-soft' : 'font-medium')}>{r.name}</span>
          {r.about && <span className="block text-small break-words text-ink-soft">{r.about}</span>}
        </span>
      </li>
    ))}
  </ul>
)

function useCopy() {
  const [done, setDone] = useState(false)
  return [
    done,
    async (text: string) => {
      await navigator.clipboard.writeText(text)
      setDone(true)
      setTimeout(() => setDone(false), 1800)
    },
  ] as const
}

/** Copies text that is shown somewhere else, or not at all. */
export function CopyButton({ text, children }: { text: string; children: ReactNode }) {
  const [done, copy] = useCopy()
  return (
    <Button icon={done ? Check : Copy} onClick={() => copy(text)}>
      <span aria-live="polite">{done ? 'Copied' : children}</span>
    </Button>
  )
}

/** Text to put in another system. `long`: for a whole file, in a box that scrolls, so that what comes after it isn't far away. */
export function Snippet({ about, text, long }: { about: string; text: string; long?: boolean }) {
  const [done, copy] = useCopy()
  return (
    <figure className="min-w-0 overflow-hidden rounded-field border border-line bg-surface text-ink">
      <figcaption className="flex items-center justify-between gap-3 border-b border-line px-4 py-1 text-small">
        <span className="min-w-0 break-words">{about}</span>
        <Button kind="quiet" icon={done ? Check : Copy} onClick={() => copy(text)}>
          {done ? 'Copied' : 'Copy'}
        </Button>
      </figcaption>
      <pre
        translate="no"
        // Without a pointer it only scrolls once it has the focus.
        {...(long && { role: 'region', tabIndex: 0, 'aria-label': about })}
        className={cx(
          'overflow-x-auto px-4 py-3 font-code text-small',
          long && 'max-h-72 overflow-y-auto focus-visible:-outline-offset-3',
        )}
      >
        {text}
      </pre>
    </figure>
  )
}

export function Values({ rows }: { rows: { name: string; value: string }[] }) {
  const [done, copy] = useCopy()
  const [which, setWhich] = useState('')
  return (
    <dl className="divide-y divide-line border-y border-line">
      {rows.map(({ name, value }) => (
        <div key={name + value} className="flex items-center gap-3 py-1">
          <dt className="w-24 shrink-0 text-ink-soft">{name}</dt>
          <dd translate="no" className="min-w-0 flex-1 font-code break-all">
            {value}
          </dd>
          <Button
            kind="quiet"
            icon={done && which === name + value ? Check : Copy}
            aria-label={`Copy ${value}`}
            onClick={() => {
              setWhich(name + value)
              void copy(value)
            }}
          />
        </div>
      ))}
    </dl>
  )
}

export const More = ({ title, open, children }: { title: string; open?: boolean; children: ReactNode }) => (
  <details open={open} className="group border-b border-line last:border-0">
    <summary className="flex min-h-12 list-none items-center justify-between gap-3 py-2 font-medium decoration-edge underline-offset-4 hover:underline">
      {title}
      <ChevronDown
        aria-hidden
        className="size-5 shrink-0 text-ink-soft transition-transform duration-150 group-open:rotate-180"
      />
    </summary>
    <div className="grid max-w-text gap-3 pb-5">{children}</div>
  </details>
)

export const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="grid max-w-text list-decimal gap-2 pl-5 marker:font-strong marker:text-ink-soft">{children}</ol>
)

/** What may help, but isn't part of the task. It is the last on a screen, below the buttons, on the foot of the panel. */
export const Help = ({ title = 'Help with this step', children }: { title?: string; children: ReactNode }) => (
  <section className="-mx-4 mt-2 -mb-6 border-t border-line bg-frame px-4 pt-5 pb-2 sm:-mx-6 sm:rounded-b-panel sm:px-6 wide:-mx-12 wide:-mb-12 wide:px-12 wide:pt-6 wide:pb-4">
    <h2 className="pb-1 text-small font-strong text-ink-soft">{title}</h2>
    {children}
  </section>
)

export const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="grid gap-4">
    <h2 tabIndex={-1} className="text-title font-strong outline-none">
      {title}
    </h2>
    {children}
  </section>
)

export const Screen = ({ title, lead, children }: { title: string; lead: ReactNode; children: ReactNode }) => (
  <div className={RHYTHM}>
    <header className="grid gap-3">
      <h1 tabIndex={-1} className="font-wide text-heading font-strong outline-none sm:text-display">
        {title}
      </h1>
      <p className="max-w-text text-ink-soft sm:text-lead">{lead}</p>
    </header>
    {children}
  </div>
)

/** A picture of a real screen. `alt` says what there is to see on it. `dark`: the one for a dark page. */
export const Picture = ({
  src,
  dark,
  alt,
  children,
}: {
  src: string
  dark?: string
  alt: string
  children?: ReactNode
}) => (
  <figure className="grid gap-2">
    {[src, dark].map(
      (at, i) =>
        at && (
          <img
            key={at}
            src={at}
            alt={alt}
            loading="lazy"
            className={cx(
              'h-auto w-full rounded-field ring-1 ring-line',
              i === 1 ? 'hidden dark:block' : dark && 'dark:hidden',
            )}
          />
        ),
    )}
    {children && <figcaption className="max-w-text text-small text-ink-soft">{children}</figcaption>}
  </figure>
)
