// A field with its button next to it, for one answer after the other. For a name it has those that are known already under it
// while typing (a combobox, WAI-ARIA): a browser's own list of suggestions looks different everywhere, and some phones don't
// show it at all.
import { type ReactNode, type Ref, useId, useState } from 'react'
import { cx, TextField } from './basics.tsx'

export function NameField({
  label,
  hint,
  error,
  value,
  find,
  onType,
  onPick,
  button,
  inputMode = 'text',
  ref,
}: {
  label: string
  hint?: ReactNode
  error?: string | undefined
  value: string
  /** The names to offer for what was typed. Without it this is a plain field. */
  find?: ((text: string) => string[]) | undefined
  onType: (text: string) => void
  /** Chosen from the list, with the finger or with the arrow keys and Enter. */
  onPick?: (name: string) => void
  /** Next to the field, so that it's in reach when a phone's keyboard is open. */
  button?: ReactNode
  inputMode?: 'text' | 'numeric'
  ref?: Ref<HTMLInputElement>
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const names = open && find ? find(value) : []
  const active = names[at]
  const pick = (name: string) => {
    setOpen(false)
    setAt(-1)
    onPick?.(name)
  }
  return (
    <div className="grid max-w-field gap-1.5">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <TextField
            ref={ref}
            label={label}
            aria-invalid={!!error}
            aria-describedby={error || hint ? `${id}-about` : undefined}
            maxLength={40}
            autoCapitalize={find ? 'words' : 'none'}
            autoCorrect="off"
            enterKeyHint="send"
            inputMode={inputMode}
            {...(find && {
              role: 'combobox',
              'aria-autocomplete': 'list',
              'aria-expanded': names.length > 0,
              'aria-controls': `${id}-names`,
              'aria-activedescendant': active ? `${id}-${at}` : undefined,
            })}
            value={value}
            onChange={(e) => {
              onType(e.target.value)
              setOpen(true)
              setAt(-1)
            }}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || !names.length) return
              if (e.key === 'ArrowDown') setAt((at + 1) % names.length)
              else if (e.key === 'ArrowUp') setAt(at <= 0 ? names.length - 1 : at - 1)
              else if (e.key === 'Escape') setOpen(false)
              else if (e.key === 'Enter' && active) pick(active)
              else return
              e.preventDefault()
            }}
          />
        </div>
        {button}
      </div>
      {find && (
        <div
          id={`${id}-names`}
          role="listbox"
          aria-label="Names that are known already"
          hidden={!names.length}
          className="divide-y divide-line overflow-hidden rounded-field bg-surface ring-1 ring-edge"
        >
          {names.map((name, i) => (
            // The focus stays in the field, which has the keys for the list.
            // biome-ignore lint/a11y/useKeyWithClickEvents: see above
            <div
              key={name}
              id={`${id}-${i}`}
              role="option"
              tabIndex={-1}
              aria-selected={i === at}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(name)}
              className={cx(
                'flex min-h-11 cursor-pointer items-center px-3',
                i === at ? 'bg-picked' : 'hover:bg-frame',
              )}
            >
              {name}
            </div>
          ))}
        </div>
      )}
      {(error || hint) && (
        <p
          id={`${id}-about`}
          role={error ? 'alert' : undefined}
          className={cx('text-small', error ? 'text-bad' : 'text-ink-soft')}
        >
          {error || hint}
        </p>
      )}
    </div>
  )
}
