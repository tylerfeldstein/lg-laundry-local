// The settings with their codes, and the answers they come from: each can be renamed, corrected, checked or deleted in place.
import { ChevronDown, CircleAlert, CircleCheck } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import type { AnswerView, CodeView, SettingView, View } from '../../../src/decoding/types.ts'
import { Button, cx, More, Section } from '../../components/basics.tsx'
import { advice, CLOCKS, codeNow, type Doing, isNamed, settingOf, type Twice, unchecked } from './now.ts'
import { Bytes, Place } from './place.tsx'
import { useSave } from './save.ts'
import { TwoCodes } from './twice.tsx'
import { ValueForm } from './value-form.tsx'

const at = (time: string) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** What is still to be done about a setting, for the line that opens it. */
function standing(s: SettingView): { text: string; tone: 'good' | 'open' | 'bad' } {
  const wrong = s.codes.filter((c) => c.checked === 'no').length
  if (wrong) return { text: count(wrong, 'name is wrong', 'names are wrong'), tone: 'bad' }
  if (s.from === 'you' && (s.certainty === 'none' || s.certainty === 'open'))
    return { text: 'Its place isn’t found yet', tone: 'open' }
  const nameless = s.codes.filter((c) => !c.label && c.seen).length
  if (nameless) return { text: count(nameless, 'code has no name', 'codes have no name'), tone: 'open' }
  const guesses = s.codes.filter((c) => c.from === 'similar' && unchecked(c)).length
  if (guesses) return { text: `${guesses} from a similar model, not checked`, tone: 'open' }
  if (s.from === 'similar' && !s.codes.length) return { text: 'From a similar model, not checked', tone: 'open' }
  if (s.codes.length && s.codes.every((c) => !c.label || c.checked === 'yes')) return { text: 'Checked', tone: 'good' }
  return { text: s.from === 'you' ? 'Found with your answers' : 'From the file for your model', tone: 'open' }
}

export function Settings({ view, go }: { view: View; go: (doing: Doing) => void }) {
  const order = (s: SettingView) => (s.key === 'course' ? 0 : s.key === 'state' ? 1 : CLOCKS.includes(s.key) ? 2 : 3)
  const settings = [...view.settings].sort((a, b) => order(a) - order(b))
  return (
    <Section title="Settings and their codes">
      <p className="max-w-text">
        {settings.length
          ? 'This is all that Home Assistant can read from this machine. Select one to rename its codes, correct them, or delete them.'
          : 'There are none yet. As soon as you’ve named a few courses, they are here.'}
      </p>
      {settings.length > 0 && (
        <div className="border-y border-line">
          {settings.map((s) => (
            <Setting key={s.key} setting={s} view={view} go={go} />
          ))}
        </div>
      )}
      <div>
        <Button onClick={() => go({ do: 'add' })}>Add a setting</Button>
      </div>
      <div className="border-t border-line">
        {view.answers.length > 0 && (
          <More title={`Your answers (${view.answers.length})`}>
            <p>Everything on this page that isn’t from a model file follows from these.</p>
            <ul className="divide-y divide-line border-y border-line">
              {view.answers.map((a) => (
                <Answer key={a.id} answer={a} view={view} />
              ))}
            </ul>
          </More>
        )}
        <More title="Every byte of its status">
          <Bytes view={view} />
        </More>
      </div>
    </Section>
  )
}

function Setting({ setting: s, view, go }: { setting: SettingView; view: View; go: (doing: Doing) => void }) {
  const { save } = useSave()
  const { text, tone } = standing(s)
  const Icon = tone === 'good' ? CircleCheck : CircleAlert
  const needed = s.key === 'state' || s.key === 'remaining'
  const what = s.from === 'you' ? advice(s, view.answers, view.needs) : ''
  const found = s.certainty === 'sure' || s.certainty === 'likely'
  const now = !found ? '' : isNamed(s) ? codeNow(s)?.label || s.value : s.code && `${s.code}, no name yet`
  const codes = [...s.codes].sort((a, b) => Number(b.now) - Number(a.now) || Number(b.seen) - Number(a.seen))
  return (
    <details className="group/setting border-b border-line last:border-0">
      <summary className="flex min-h-14 list-none items-center gap-3 py-2">
        <span className="grid min-w-0 flex-1 sm:grid-cols-2 sm:gap-x-4">
          <span className="font-strong break-words">
            {s.title}
            <span className="sr-only">: </span>
          </span>
          <span className="break-words sm:row-span-2 sm:self-center">{now || 'Nothing yet'}</span>
          <span className={cx('flex items-center gap-1.5 text-small', tone === 'bad' ? 'text-bad' : 'text-ink-soft')}>
            {tone !== 'open' && (
              <Icon aria-hidden className={cx('size-4 shrink-0', tone === 'good' ? 'text-good' : 'text-bad')} />
            )}
            {text}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className="size-5 shrink-0 text-ink-soft transition-transform duration-150 group-open/setting:rotate-180"
        />
      </summary>
      <div className="grid gap-4 pb-5">
        {what && <p className="max-w-text">{what}</p>}
        {codes.length > 0 && (
          <ul className="divide-y divide-line border-y border-line">
            {codes.map((c) => (
              <Code key={c.code} setting={s} code={c} />
            ))}
          </ul>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
          <Button
            aria-label={`Go through it on the machine: ${s.title}`}
            onClick={() => go({ do: 'name', key: s.key })}
          >
            Go through it on the machine
          </Button>
          {!needed && (
            <Button
              kind="quiet"
              aria-label={`Leave it out: ${s.title}`}
              onClick={() => save('code-drop', { key: s.key }, `${s.title} is off the page.`)}
            >
              Leave it out
            </Button>
          )}
        </div>
        <div className="border-t border-line">
          <More title="Where it’s read from">
            <Place setting={s} view={view} />
          </More>
        </div>
      </div>
    </details>
  )
}

const FROM = {
  similar: 'From a similar model, not checked',
  model: 'From the file for your model',
  you: 'Named by you',
}

function Code({ setting: s, code: c }: { setting: SettingView; code: CodeView }) {
  const { save } = useSave()
  const [open, setOpen] = useState(false)
  const about = [
    c.now && 'On the machine now',
    c.checked === 'yes'
      ? 'Checked'
      : c.checked === 'no'
        ? 'You said that it’s wrong'
        : c.label
          ? FROM[c.from]
          : 'The machine reported it, and nobody has named it',
  ].filter(Boolean)
  return (
    <li className="grid gap-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4">
        <div className="min-w-0 flex-1 py-1">
          <p className="break-words">
            <span className={cx(c.now && 'font-strong')}>{c.label || 'No name yet'}</span>{' '}
            <span className="font-code text-small text-ink-soft">{c.code}</span>
          </p>
          <p className="text-small text-ink-soft">{about.join('. ')}.</p>
        </div>
        {!open && (
          <div className="flex gap-x-5">
            {c.now && c.label && c.checked === null && (
              <Button
                kind="quiet"
                aria-label={`It’s right: ${c.label}`}
                onClick={() =>
                  save('code-check', { key: s.key, code: c.code, right: true, value: c.value }, `${c.label} is right.`)
                }
              >
                It’s right
              </Button>
            )}
            <Button
              kind="quiet"
              aria-label={c.label ? `Change ${c.label}, ${c.code}` : `Name it: ${s.title} ${c.code}`}
              onClick={() => setOpen(true)}
            >
              {c.label ? 'Change' : 'Name it'}
            </Button>
          </div>
        )}
      </div>
      {open && (
        <div className="grid gap-3 pb-3">
          <ValueForm
            of={s.key}
            what={s.what}
            label={c.label ? `Instead of ${c.label}` : `Name of ${c.code}`}
            used={s.codes.flatMap((o) => (o.label && o !== c ? [o.label] : []))}
            onCancel={() => setOpen(false)}
            onSave={(value, label) => {
              void save('code-rename', { key: s.key, code: c.code, value }, `${c.code} is ${label} now.`, {
                text: label,
              })
              setOpen(false)
            }}
          />
          {c.label && (
            <div>
              <Button
                kind="quiet"
                onClick={() => {
                  void save('code-rename', { key: s.key, code: c.code, value: null }, `The name ${c.label} is deleted.`)
                  setOpen(false)
                }}
              >
                Delete the name {c.label}
              </Button>
            </div>
          )}
        </div>
      )}
    </li>
  )
}

/** One thing someone said, to correct or delete it. */
export function Answer({ answer: a, view, children }: { answer: AnswerView; view: View; children?: ReactNode }) {
  const { save } = useSave()
  const [open, setOpen] = useState(false)
  const s = settingOf(view, a.key)
  return (
    <li className="grid gap-3 py-2">
      <div className="flex flex-wrap items-center gap-x-4">
        <div className="min-w-0 flex-1 basis-full py-1 sm:basis-0">
          <p className="break-words">
            {a.title}: <b className="font-strong">{a.label}</b>
          </p>
          <p className="text-small text-ink-soft">
            At {at(a.time)}
            {a.fits ? '' : '. It doesn’t fit the others.'}
          </p>
          {children}
        </div>
        {!open && (
          <div className="flex gap-x-5">
            <Button kind="quiet" aria-label={`Correct ${a.title}: ${a.label}`} onClick={() => setOpen(true)}>
              Correct
            </Button>
            <Button
              kind="quiet"
              aria-label={`Delete ${a.title}: ${a.label}`}
              onClick={() => save('code-remove', { id: a.id }, `The answer ${a.label} is deleted.`)}
            >
              Delete
            </Button>
          </div>
        )}
      </div>
      {open && (
        <ValueForm
          of={a.key}
          what={s.what}
          label={`What did the machine show at ${at(a.time)}?`}
          onCancel={() => setOpen(false)}
          onSave={(value, label) => {
            void save('code-correct', { id: a.id, value }, `${a.label} is ${label} now.`, { text: label })
            setOpen(false)
          }}
        />
      )}
    </li>
  )
}

/** The same name at two codes, except for what is asked at the top already. */
export function Slips({ twice, view }: { twice: Twice[]; view: View }) {
  if (!twice.length) return null
  return (
    <section className="grid gap-5 rounded-field bg-note-tint p-4">
      <h2 className="sr-only">One name with two codes</h2>
      {twice.map((t) => (
        <TwoCodes key={`${t.setting.key} ${t.label}`} twice={t} view={view} />
      ))}
    </section>
  )
}

/** Answers that don't go with the others. They spoil nothing, but one of them may be a slip that is easy to put right. */
export function Misfits({ view }: { view: View }) {
  const odd = view.answers.filter((a) => !a.fits)
  if (!odd.length) return null
  return (
    <section className="grid gap-3 rounded-field bg-note-tint px-4 py-4">
      <div className="flex gap-3">
        <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0 text-note" />
        <div className="grid gap-1">
          <h2 className="font-strong">
            {odd.length === 1 ? 'One answer doesn’t fit the others' : `${odd.length} answers don’t fit the others`}
          </h2>
          <p className="max-w-text">
            The machine may have still shown the last one when you pressed Enter, or the name is another one’s.
            Everything else still works, and you can correct it here or delete it.
          </p>
        </div>
      </div>
      <ul className="divide-y divide-line rounded-field bg-surface px-4">
        {odd.slice(0, 5).map((a) => (
          <Answer key={a.id} answer={a} view={view} />
        ))}
      </ul>
    </section>
  )
}
