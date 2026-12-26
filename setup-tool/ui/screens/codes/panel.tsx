// The first thing on the page: what the machine shows now, large, and the one field or button to say what that is.
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react'
import type { CodeView, SettingView, View } from '../../../src/decoding/types.ts'
import { Button, cx, Form, SelectField, TextField } from '../../components/basics.tsx'
import { NameField } from '../../components/name-field.tsx'
import {
  advice,
  alsoChanged,
  codeNow,
  type Doing,
  isNamed,
  isUnknown,
  type Name as Named,
  others,
  sameCode,
  settingOf,
  toCheck,
  twices,
} from './now.ts'
import { useSave } from './save.ts'
import { TwoCodes } from './twice.tsx'
import { clockOf, minutesOf, readValue, STATES, suggest, wordsFor } from './words.ts'

type Props = { view: View; go: (doing: Doing) => void; field: RefObject<HTMLInputElement | null> }

/**
 * The button says that the page is right as soon as the field is empty, which it is right after something was saved. A second
 * click of the same press isn't meant for that: it doesn't count until the page shows something new, or half a second later.
 */
function useOnce(shown: string) {
  const { busy } = useSave()
  const last = useRef({ shown: '', at: 0 })
  const again = () => last.current.shown === shown && busy
  return {
    /** What was saved a moment ago is about what the machine shows now. */
    waits: again(),
    isSecond: () => again() || Date.now() - last.current.at < 600,
    sent: () => {
      last.current = { shown, at: Date.now() }
    },
  }
}

export const Big = ({ title, children, about }: { title: string; children: ReactNode; about?: ReactNode }) => (
  <div className="grid gap-1">
    <h2 tabIndex={-1} className="font-strong text-ink-soft outline-none">
      {title}
    </h2>
    <p className="text-heading font-strong break-words sm:text-display">{children}</p>
    {about && <p className="text-small text-ink-soft">{about}</p>}
  </div>
)

/** Where a name is from, and whether anyone has compared it with the machine. */
export function source(s: SettingView): string {
  const code = codeNow(s)
  if (!isNamed(s)) return ''
  if (code?.checked === 'yes') return 'You checked it on the machine.'
  if (code?.checked === 'no') return 'You said that this isn’t right.'
  if ((code?.from ?? s.from) === 'similar') return 'This is from a similar model, and nobody has checked it on yours.'
  if ((code?.from ?? s.from) === 'you') return code ? 'You gave it this name.' : 'This page found it with your answers.'
  return 'This is from the file for your model.'
}

const QUESTIONS: Record<string, string> = {
  course: 'Which course is the dial on?',
  state: 'What is the machine doing?',
  remaining: 'What time does the display show?',
}

export function Naming({
  setting: s,
  view,
  go,
  field,
  both,
  onBoth,
}: Props & {
  setting: SettingView
  /** Codes that someone said have several names. */
  both: string[]
  onBoth: (code: string) => void
}) {
  const code = codeNow(s)
  const named = isNamed(s)
  const what = advice(s, view.answers, view.needs)
  const found = s.bytes.length > 0 && s.certainty !== 'none' && s.certainty !== 'open'
  const list = s.key === 'course' || s.key === 'state' || s.key === 'remaining' ? [] : others(view, s.what)
  const said = [...new Set(view.answers.filter((a) => a.key === s.key).map((a) => a.label))].reverse()
  const nothing = s.key === 'course' && found && !named && (!s.code || s.code === '0x00')
  return (
    <div className="grid gap-5">
      <Big
        title={s.title}
        about={found && !nothing ? [s.code && `Code ${s.code}.`, source(s)].filter(Boolean).join(' ') : undefined}
      >
        {!found
          ? (QUESTIONS[s.key] ?? `What does the machine show for ${s.title}?`)
          : nothing
            ? 'Turn the dial'
            : named
              ? code?.label || s.value
              : 'No name yet'}
      </Big>
      {nothing && (
        <p className="max-w-text">
          The machine doesn’t say which course it’s on. Some only do once the dial has been turned, so turn it to
          another course and back.
        </p>
      )}
      {what && !(found && s.from !== 'you') && <p className="max-w-text">{what}</p>}
      {s.what === 'switch' ? (
        <Switch setting={s} found={found} />
      ) : s.what === 'state' ? (
        <Status setting={s} found={found} />
      ) : (
        <Name setting={s} view={view} field={field} found={found} />
      )}
      {found && code && !both.includes(`${s.key} ${code.code}`) && (
        <Which setting={s} code={code} names={sameCode(s, view.answers)} onBoth={onBoth} />
      )}
      {found &&
        twices(view, s.key).here.map((t) => (
          <div key={t.label} className="rounded-field bg-note-tint p-4">
            <TwoCodes twice={t} view={view} />
          </div>
        ))}
      {said.length > 0 && s.what !== 'switch' && (
        <p className="max-w-text text-small text-ink-soft">
          {`You ${code || s.what === 'choice' || s.what === 'state' ? 'named' : 'entered'} ${said.length > 1 ? said.length : 'one'} so far: `}
          {said.join(', ')}.
        </p>
      )}
      {list.length > 0 && (
        <SelectField
          label="Setting"
          hint="If you change another one on the machine that this page knows, it goes there by itself."
          value={s.key}
          options={[...list.map((o) => [o.key, o.title] as const), ['', 'One that isn’t in this list']]}
          onPick={(key) => go(key ? { do: 'name', key } : { do: 'add' })}
        />
      )}
    </div>
  )
}

/** The field for the time next to the one for the course has a draft of its own. */
export const TIME = 'time next to the course'
/** What the page showed goes with it: by the time that it's saved, the code may have another name. */
const checked = (s: SettingView, code: CodeView, right: boolean) => ({
  key: s.key,
  code: code.code,
  right,
  value: code.value,
})

function Name({ setting: s, view, field, found }: Omit<Props, 'go'> & { setting: SettingView; found: boolean }) {
  const { save, drafts } = useSave()
  const [wrong, setWrong] = useState('')
  const [wrongTime, setWrongTime] = useState('')
  const clock = useRef<HTMLInputElement>(null)
  /** The code when the typing began. */
  const [since, setSince] = useState('')
  const text = drafts.of[s.key] ?? ''
  const time = drafts.of[TIME] ?? ''
  const code = codeNow(s)
  const once = useOnce(`${s.key} ${s.code} ${code?.label ?? s.value}`)
  // What has no codes, such as a time, is sure once it was right a few times.
  const right =
    found &&
    !once.waits &&
    isNamed(s) &&
    (code ? code.checked === null && code.from !== 'you' : s.from !== 'you' && s.certainty !== 'sure')
  const askTime = s.key === 'course' && view.needs.includes('remaining')
  const moved = !!text && !!since && since !== s.code
  const words = wordsFor(s.key)
  const used = s.codes.flatMap((c) => (c.label ? [c.label] : []))
  const all = [...new Set([...words, ...used])]

  const submit = (typed: string) => {
    if (!typed.trim() && once.isSecond()) return
    setWrong('')
    setWrongTime('')
    const minutes = askTime && time.trim() ? minutesOf(time) : null
    if (askTime && time.trim() && minutes === null)
      return setWrongTime('Enter it as the display shows it, such as 1:05.')
    if (!typed.trim() && right) {
      once.sent()
      if (code) void save('code-check', checked(s, code, true), `${s.title} ${code.label} is right.`)
      else
        void save(
          'code-answer',
          { key: s.key, value: minutesOf(s.value) ?? s.value },
          `${s.title} ${s.value} is right.`,
        )
      return
    }
    const value = readValue(s.key, s.what, typed)
    if ('problem' in value) return setWrong(value.problem)
    once.sent()
    // The fields are free for the next one. If this can't be saved, it comes back.
    drafts.set(s.key, '')
    drafts.set(TIME, '')
    void save(
      'code-answer',
      { key: s.key, value: value.value },
      minutes === null ? `${value.label} is saved for ${s.title}.` : '',
      { key: s.key, text: typed, label: value.label },
    )
    if (minutes !== null)
      void save('code-answer', { key: 'remaining', value: minutes }, `${value.label} and its time are saved.`, {
        key: TIME,
        text: time,
        label: clockOf(minutes),
      })
    setSince('')
    field.current?.focus()
  }
  const label =
    s.what === 'time' ? 'Time on the display' : s.what === 'number' ? 'Number on the machine' : `Name on the machine`
  const hint = moved
    ? 'The machine has changed since you started typing. This is saved for what it shows now.'
    : right
      ? `If the machine shows the same, select “That’s right”. If not, enter what it shows.`
      : s.what === 'time'
        ? 'Such as 1:05, or 41 for minutes.'
        : s.what === 'number'
          ? 'If it shows none at all, enter 0.'
          : s.key === 'course' && !found
            ? 'Enter it and press Enter. Once it’s saved, turn the dial to the next course.'
            : 'As it’s written on the machine. You can pick a known name while typing, or give it a new one.'
  const button = (
    <Button kind="main" type="submit">
      {text.trim() || !right ? 'Save' : 'That’s right'}
    </Button>
  )
  const type = (typed: string) => {
    if (!text && typed) setSince(s.code)
    setWrong('')
    drafts.set(s.key, typed)
  }
  return (
    <Form
      className="grid gap-4"
      noValidate
      onSubmit={(e) => {
        e.preventDefault()
        submit(text)
      }}
    >
      <NameField
        ref={field}
        label={label}
        hint={hint}
        error={wrong || undefined}
        value={text}
        inputMode={s.what === 'number' ? 'numeric' : 'text'}
        find={s.what === 'choice' ? (typed) => suggest(typed, all, used) : undefined}
        onType={type}
        onPick={(name) => {
          if (!askTime) return submit(name)
          type(name)
          clock.current?.focus()
        }}
        button={!askTime && button}
      />
      {askTime && (
        <TextField
          ref={clock}
          label="Time on the display"
          hint="If it shows one, such as 1:05. Home Assistant needs a few of them to read the time that is left."
          {...(wrongTime ? { error: wrongTime } : {})}
          enterKeyHint="send"
          maxLength={10}
          value={time}
          onChange={(e) => {
            setWrongTime('')
            drafts.set(TIME, e.target.value)
          }}
        />
      )}
      {askTime && <div>{button}</div>}
    </Form>
  )
}

/** Two positions of the dial can have one code, but it may as well be a slip. Asks once the machine is still there. */
function Which({
  setting: s,
  code,
  names,
  onBoth,
}: {
  setting: SettingView
  code: CodeView
  names: Named[]
  onBoth: (code: string) => void
}) {
  const { save } = useSave()
  if (names.length < 2) return null
  const only = ({ value, label }: Named) => {
    const done = `${code.code} is only ${label} now.`
    for (const other of names)
      if (other.label !== label) for (const id of other.ids) void save('code-correct', { id, value }, done)
    // Also where the other name is from a file, or was confirmed.
    void save('code-rename', { key: s.key, code: code.code, value }, done)
  }
  return (
    <div className="grid gap-3 rounded-field bg-note-tint p-4">
      <p className="max-w-text">
        The machine reports the same code, {code.code}, for {listed(names.map((n) => n.label))}. Which one is right?
        Some machines do have one code for two courses, such as Downloaded and Normal. Until you say so, it stays{' '}
        {names[0]?.label}.
      </p>
      <div className="flex flex-wrap gap-3">
        {names.map((name) => (
          <Button key={name.label} onClick={() => only(name)}>
            Only {name.label}
          </Button>
        ))}
        <Button onClick={() => onBoth(`${s.key} ${code.code}`)}>{names.length === 2 ? 'Both' : 'All of them'}</Button>
      </div>
    </div>
  )
}
const listed = (names: string[]) => `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

function Status({ setting: s, found }: { setting: SettingView; found: boolean }) {
  const { save } = useSave()
  const [state, setState] = useState<string | null>(null)
  const [wrong, setWrong] = useState('')
  const code = codeNow(s)
  const once = useOnce(`${s.code} ${code?.label ?? ''}`)
  const right = found && !state && !once.waits && isNamed(s) && code?.checked === null && code.from !== 'you'
  return (
    <Form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!state && once.isSecond()) return
        const label = STATES.find(([key]) => key === state)?.[1]
        if (!label && !right) return setWrong('Choose what the machine is doing.')
        once.sent()
        if (!label) return void save('code-check', checked(s, code as CodeView, true), `${code?.label} is right.`)
        setState(null)
        void save('code-answer', { key: s.key, value: state }, `${label} is saved as what the machine is doing.`, {
          text: label,
          label,
        })
      }}
    >
      <SelectField
        label="The machine is"
        hint={right ? 'If that isn’t right, choose what it’s doing.' : 'Go by its display or its sound.'}
        {...(wrong ? { error: wrong } : {})}
        required={false}
        value={state}
        onPick={(key) => {
          setWrong('')
          setState(key)
        }}
        options={STATES}
      />
      <div>
        <Button kind="main" type="submit">
          {right ? 'That’s right' : 'Save'}
        </Button>
      </div>
    </Form>
  )
}

function Switch({ setting: s, found }: { setting: SettingView; found: boolean }) {
  const { save } = useSave()
  return (
    <div className="grid gap-3">
      <p>{found ? 'What does the machine show?' : `Is ${s.title} on or off right now?`}</p>
      <div className="flex flex-wrap gap-3">
        {[true, false].map((on) => (
          <Button
            key={`${on}`}
            onClick={() =>
              save('code-answer', { key: s.key, value: on }, `${s.title} is saved as ${on ? 'on' : 'off'}.`, {
                text: `${s.title}: ${on ? 'on' : 'off'}`,
                label: on ? 'On' : 'Off',
              })
            }
          >
            {on ? 'It’s on' : 'It’s off'}
          </Button>
        ))}
      </div>
    </div>
  )
}

/** What else the machine changed, and a change that nobody knows. */
export function Also({ view, about, go }: { view: View; about: string; go: Props['go'] }) {
  const also = alsoChanged(view, about)
  const unknown = isUnknown(view, about)
  if (!also.length && !unknown) return null
  return (
    <div className="grid gap-2 border-t border-line pt-4">
      {also.length > 0 && (
        <>
          <h3 className="text-small font-strong text-ink-soft">Changed with it</h3>
          <ul>
            {also.map((s) => (
              <li key={s.key} className={cx('flex flex-wrap items-center gap-x-6', isNamed(s) ? 'py-1' : 'min-h-11')}>
                <span className="min-w-0 break-words">
                  {s.title}: {isNamed(s) ? codeNow(s)?.label || s.value : `${s.code}, which has no name yet`}
                </span>
                {!isNamed(s) && (
                  <Button kind="quiet" onClick={() => go({ do: 'name', key: s.key })}>
                    Name {s.title}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {unknown && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="max-w-text">
            The machine just changed something that this page has no name for. If you pressed a button, you can add it.
          </p>
          <Button onClick={() => go({ do: 'add' })}>Add what I pressed</Button>
        </div>
      )}
    </div>
  )
}

/** A code that someone said is wrong, and what the page called it. */
export type Wrong = { key: string; code: string; label: string } | null
const draftOf = (wrong: Wrong) => (wrong ? `instead of ${wrong.key} ${wrong.code}` : '')

/** One name after the other: the person sets it, and says whether the page has it right. */
export function Checking({
  view,
  go,
  later,
  onLater,
  wrong,
  onWrong,
}: Pick<Props, 'view' | 'go'> & {
  later: string[]
  onLater: (id: string) => void
  wrong: Wrong
  onWrong: (wrong: Wrong) => void
}) {
  const { save, drafts } = useSave()
  const next = toCheck(view, later)[0]
  const box = useRef<HTMLDivElement>(null)
  const home = () => box.current?.querySelector('h2')?.focus({ preventScroll: true })
  const stop = (key: string, name: string) => (
    <div className="border-t border-line pt-2">
      <Button kind="quiet" onClick={() => go({ do: 'name', key })}>
        {name}
      </Button>
    </div>
  )
  // Someone in the middle of a name isn't interrupted, even if the dial has gone on.
  const about = wrong && settingOf(view, wrong.key)
  if (wrong && about && (codeNow(about)?.code === wrong.code || drafts.of[draftOf(wrong)]?.trim()))
    return (
      <div ref={box} className="grid gap-5">
        <Big title="Check round" about={`Code ${wrong.code}.`}>
          What is it instead of {wrong.label}?
        </Big>
        <Correct
          key={draftOf(wrong)}
          setting={about}
          wrong={wrong}
          onDone={() => {
            onWrong(null)
            home()
          }}
        />
        {stop(wrong.key, 'Stop the check round')}
      </div>
    )
  if (!next)
    return (
      <div className="grid gap-4">
        <Big title="Check round">{later.length ? 'The rest is left out' : 'Nothing is left to check'}</Big>
        <p className="max-w-text">
          {later.length
            ? `You left out ${later.length}. ${later.length === 1 ? 'It stays' : 'They stay'} marked as not checked, and you can do that another time.`
            : 'If the machine shows something that has no name yet, it appears here, and you can name it.'}
        </p>
        <div>
          <Button onClick={() => go({ do: 'name', key: 'course' })}>End the check round</Button>
        </div>
      </div>
    )
  const { setting, code } = next
  const dial = setting.key === 'course'
  const doing = setting.key === 'state'
  // Someone may turn to another one than was asked, which is as good.
  const now = codeNow(setting)
  const answered = now?.checked === 'yes'
  return (
    <div ref={box} className="grid gap-5">
      <Big
        title="Check round"
        about={doing ? 'Start or stop a cycle until the machine is there, or leave it for another time.' : undefined}
      >
        {dial ? `Turn to ${code.label}` : doing ? `Wait for ${code.label}` : `Set ${setting.title} to ${code.label}`}
      </Big>
      <p className="text-lead">
        {now?.label ? (
          <>
            The page says <b className="font-strong">{now.label}</b>.{' '}
            {answered ? 'You’ve checked that one already.' : 'Is that right?'}
          </>
        ) : (
          'The page has no name for what the machine shows now.'
        )}
      </p>
      {now?.label && !answered && (
        <div className="flex flex-wrap items-center gap-3">
          <Button
            kind="main"
            onClick={() => {
              home()
              void save('code-check', checked(setting, now, true), `${now.label} is right.`)
            }}
          >
            Yes
          </Button>
          <Button onClick={() => onWrong({ key: setting.key, code: now.code, label: now.label })}>No</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-5">
        <Button
          kind="quiet"
          aria-label={`Leave it for now: ${code.label}`}
          onClick={() => {
            home()
            onLater(`${setting.key} ${code.code}`)
          }}
        >
          Leave it for now
        </Button>
        {/* A name of a similar model, which this machine may well not have. What it did is asked for again another time. */}
        {!doing && code.from === 'similar' && (
          <Button
            kind="quiet"
            onClick={() => {
              home()
              void save(
                'code-rename',
                { key: setting.key, code: code.code, value: null },
                `${code.label} isn’t in the list any more.`,
              )
            }}
          >
            My machine doesn’t have {code.label}
          </Button>
        )}
      </div>
      {stop(setting.key, 'Stop the check round')}
    </div>
  )
}

/** The page had it wrong, so the machine's own name goes in its place. */
function Correct({
  setting: s,
  wrong,
  onDone,
}: {
  setting: SettingView
  wrong: NonNullable<Wrong>
  onDone: () => void
}) {
  const { save, drafts } = useSave()
  const [problem, setProblem] = useState('')
  const draft = draftOf(wrong)
  const text = drafts.of[draft] ?? ''
  const { key, code } = wrong
  const row = s.codes.find((c) => c.code === code)
  const submit = (typed: string) => {
    const value = readValue(key, s.what, typed)
    if ('problem' in value) return setProblem(value.problem)
    // Someone is looking at the machine while they say this, so nothing has to ask for it once more.
    void save('code-rename', { key, code, value: value.value }, '', { text: typed }).then(
      (ok) =>
        ok &&
        save('code-check', { key, code, right: true, value: value.value }, `${value.label} is saved for ${s.title}.`),
    )
    drafts.set(draft, '')
    onDone()
  }
  const used = s.codes.flatMap((c) => (c.label ? [c.label] : []))
  return (
    <Form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        submit(text)
      }}
    >
      <NameField
        ref={useFocused()}
        label={s.what === 'number' ? 'Number on the machine' : 'Name on the machine'}
        hint={
          row?.now === false
            ? `The machine shows something else now. This is saved for where you pressed “No”, at ${wrong.label}.`
            : 'Enter it as it’s written on the machine.'
        }
        error={problem || undefined}
        value={text}
        find={(typed) => suggest(typed, [...wordsFor(key), ...used], used)}
        onType={(typed) => {
          setProblem('')
          drafts.set(draft, typed)
        }}
        onPick={submit}
      />
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <Button kind="main" type="submit">
          Save
        </Button>
        <Button
          kind="quiet"
          onClick={() => {
            if (row) void save('code-check', checked(s, row, false), `${wrong.label} is marked as wrong.`)
            drafts.set(draft, '')
            onDone()
          }}
        >
          I can’t tell, only that it’s wrong
        </Button>
        <Button
          kind="quiet"
          onClick={() => {
            drafts.set(draft, '')
            onDone()
          }}
        >
          Cancel
        </Button>
      </div>
    </Form>
  )
}

/** For a field that someone asked for with a button. */
export function useFocused<T extends HTMLElement>(): RefObject<T | null> {
  const field = useRef<T>(null)
  useEffect(() => field.current?.focus(), [])
  return field
}
