// One name that two codes got. Machines that have two codes for one thing exist, but far more often one of them was saved a
// moment too early or too late, and nobody else would ever notice.
import { useState } from 'react'
import type { CodeView, View } from '../../../src/decoding/types.ts'
import { Button, cx } from '../../components/basics.tsx'
import type { Twice } from './now.ts'
import { useSave } from './save.ts'
import { ValueForm } from './value-form.tsx'

const at = (time: string) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })

export function TwoCodes({ twice: t, view }: { twice: Twice; view: View }) {
  const { save } = useSave()
  const [open, setOpen] = useState('')
  const { key, title, what, codes: all } = t.setting
  const n = t.codes.length
  /** The answers that gave the code this name. */
  const from = (c: CodeView) => view.answers.filter((a) => c.answers.includes(a.id) && a.label === t.label)
  const only = (right: CodeView) => {
    const done = `${t.label} is only ${right.code} now.`
    for (const c of t.codes) {
      if (c === right) continue
      const said = from(c)
      for (const { id } of said) void save('code-remove', { id }, done)
      if (!said.length) void save('code-rename', { key, code: c.code, value: null }, done)
    }
  }
  return (
    <div className="grid gap-3">
      <p className="max-w-text">
        <b className="font-strong">
          {title} has {n === 2 ? 'two' : n} codes with the name {t.label}.
        </b>{' '}
        Some machines do that. It’s also what happens if a name is saved just before or after{' '}
        {key === 'state' ? 'the machine moves on' : 'the dial is turned'}.
      </p>
      <ul className="divide-y divide-line rounded-field bg-surface px-4">
        {t.codes.map((c) => {
          const [answer] = from(c)
          return (
            <li key={c.code} className="grid gap-3 py-2">
              <div className="flex flex-wrap items-center gap-x-4">
                <div className="min-w-0 flex-1 basis-full py-1 sm:basis-0">
                  <p className="break-words">
                    <span className={cx(c.now && 'font-strong')}>{t.label}</span>{' '}
                    <span className="font-code text-small text-ink-soft">{c.code}</span>
                  </p>
                  <p className="text-small text-ink-soft">
                    {[c.now && 'On the machine now', answer ? `Named at ${at(answer.time)}` : 'Named by you']
                      .filter(Boolean)
                      .join('. ')}
                    .
                  </p>
                </div>
                {open !== c.code && (
                  <div className="flex gap-x-5">
                    <Button kind="quiet" aria-label={`Only this one is ${t.label}: ${c.code}`} onClick={() => only(c)}>
                      Only this one
                    </Button>
                    <Button kind="quiet" aria-label={`Correct ${t.label}, ${c.code}`} onClick={() => setOpen(c.code)}>
                      Correct
                    </Button>
                  </div>
                )}
              </div>
              {open === c.code && (
                <div className="pb-3">
                  <ValueForm
                    of={key}
                    what={what}
                    label={`What is ${c.code} instead?`}
                    used={all.flatMap((o) => (o.label && o !== c ? [o.label] : []))}
                    onCancel={() => setOpen('')}
                    onSave={(value, label) => {
                      setOpen('')
                      const done = `${c.code} is ${label} now.`
                      const said = from(c)
                      for (const { id } of said) void save('code-correct', { id, value }, done, { text: label })
                      if (!said.length) void save('code-rename', { key, code: c.code, value }, done, { text: label })
                    }}
                  />
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <div>
        <Button
          onClick={() => {
            for (const c of t.codes)
              if (c.checked !== 'yes')
                void save(
                  'code-check',
                  { key, code: c.code, right: true, value: c.value },
                  `${t.label} has ${n === 2 ? 'both' : 'all of these'} codes.`,
                )
          }}
        >
          {n === 2 ? 'Both are right' : 'All of them are right'}
        </Button>
      </div>
    </div>
  )
}
