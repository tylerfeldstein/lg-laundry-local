// Working out what isn't known: one question at a time, next to the machine. What is asked comes from src/decoding/guide.ts.
import { type ReactNode, useEffect, useRef, useState } from 'react'
import translations from '../../../custom_components/lg_laundry/translations/en.json'
import type { CodesState, DecodingState } from '../../src/web/state.ts'
import { Actions, Button, Form, Notice, Screen, SelectField, Spinner, TextField } from '../components/basics.tsx'
import { Failure } from '../components/failure.tsx'
import { send, useJob } from '../setup.ts'
import { STATES, wordsFor } from './codes.tsx'

const { sensor, binary_sensor } = translations.entity
const nameOf = (key: string) => (sensor as Record<string, { name: string }>)[key]?.name ?? key
const NAMES = {
  more: Object.values(sensor).map((s) => s.name),
  options: Object.values(binary_sensor).map((s) => s.name),
}

const TITLES: Record<string, string> = {
  course: 'Courses',
  more: 'Other settings',
  options: 'Buttons for on and off',
  delay: 'Delayed start',
  cycle: 'One cycle',
}
const INTROS: Record<string, string> = {
  course:
    'Turn the machine on, with nothing in it. Go through the courses on its dial one by one. At each, enter its name and the time on the display.',
  time_dry: 'Choose Time Dry, if your dryer has it. Go through its lengths, and enter the minutes of each.',
  extra_rinse:
    'Stay on one course that lets you change the extra rinses. Go through the choices, and enter each as a number, such as 0, 1, or 2.',
  more: 'Does the panel have another setting with several choices, such as a water level? The buttons that only switch something on and off come next.',
  options:
    'Now the buttons that switch something on and off, such as TurboWash, Steam, Wrinkle Care, or Child Lock. Stay on a course that allows it.',
  delay:
    'If the machine has a delayed start or end, set it to a few different times, and enter each as the display shows it.',
  cycle:
    'The last part shows what the machine reports while it works. Stay close to it until the cycle is over. At each new phase, this page asks what the machine is doing.',
}
const intro = (part: string) =>
  INTROS[part] ??
  `Stay on one course that lets you change the ${nameOf(part).toLowerCase()}. Go through the choices one by one, and enter each as the panel shows it.`

export function Decoding({ codes, now }: { codes: CodesState; now: DecodingState }) {
  const { parts, part, step, notes, result } = now
  const failure = <Failure of={['decode', 'use-codes']} />
  if (result) return <Outcome codes={codes} result={result} />
  const n = Math.max(0, parts.indexOf(part))
  return (
    <Screen title={TITLES[part] ?? nameOf(part)} lead={intro(part || (parts[0] ?? ''))}>
      <p className="text-small text-ink-soft">
        Part {n + 1} of {parts.length}
      </p>
      {notes.map((note) => (
        <Notice key={note.text} tone={note.tone === 'good' ? 'good' : 'note'} title={note.text} />
      ))}
      {step ? (
        <Question key={step.n} step={step} had={now.had} />
      ) : (
        <p role="status" className="flex items-center gap-3">
          <Spinner />
          {part === 'cycle' ? 'Watching the machine. The next question comes by itself.' : 'Reading the machine…'}
        </p>
      )}
      <Actions
        main
        note={
          now.what !== 'more'
            ? 'You can stop at any time. The parts that are finished are kept.'
            : 'You can stop at any time. What isn’t finished is lost.'
        }
      >
        <Button onClick={() => send('cancel')}>Stop</Button>
      </Actions>
      {failure}
    </Screen>
  )
}

type Step = NonNullable<DecodingState['step']>

function Question({ step, had }: { step: Step; had: string[] }) {
  const { n, title = '', key = '' } = step
  const [text, setText] = useState('')
  const [sent, setSent] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  // The hands are on the machine, so the next answer can be typed at once.
  useEffect(() => box.current?.querySelector<HTMLElement>('input, select, button')?.focus({ preventScroll: true }), [])
  const say = (answer: string) => {
    setSent(true)
    void send('answer', { n, text: answer })
  }
  const field = (label: string, hint: string, more: { next: string; none: string; words?: string[] }) => (
    <Form
      onSubmit={(e) => {
        e.preventDefault()
        if (text.trim()) say(text)
      }}
    >
      <TextField
        label={label}
        hint={hint}
        words={more.words}
        maxLength={40}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <Actions>
        <Button kind="main" type="submit" disabled={sent || !text.trim()}>
          {more.next}
        </Button>
        <Button disabled={sent} onClick={() => say('')}>
          {more.none}
        </Button>
      </Actions>
    </Form>
  )
  const act = (what: ReactNode, done: string, skip = false) => (
    <div className="grid gap-5">
      <p className="max-w-text text-lead font-strong">{what}</p>
      <Actions>
        <Button kind="main" disabled={sent} onClick={() => say('')}>
          {done}
        </Button>
        {skip && (
          <Button kind="quiet" disabled={sent} onClick={() => say('s')}>
            It doesn’t switch on, so skip it
          </Button>
        )}
      </Actions>
    </div>
  )
  const ask = () => {
    switch (step.do) {
      case 'next':
        return field(
          `${title} ${had.length + 1}`,
          had.length
            ? `So far: ${had.join(', ')}. Change it on the machine first, and then enter it here.`
            : 'Set it on the machine first, and then enter it here.',
          {
            next: 'Next',
            none: had.length || key === 'course' ? 'That’s all of them' : 'My machine doesn’t have this',
            words: wordsFor(key),
          },
        )
      case 'time':
        return field(`Time on the display at ${had.at(-1) ?? 'this course'}`, 'Like 1:05, or 41 for minutes.', {
          next: 'Next',
          none: 'It shows no time',
        })
      case 'name':
        return key === 'more'
          ? field('Name of the setting', 'As it’s written on the panel.', {
              next: 'Continue',
              none: had.length ? 'There’s no other one' : 'There’s none',
              words: NAMES.more,
            })
          : field('Name of the button', 'As it’s written on the panel.', {
              next: 'Continue',
              none: 'That’s all of them',
              words: NAMES.options,
            })
      case 'set':
        if (step.value === true) return act(`Switch ${title} on.`, 'It’s on', step.skip)
        if (step.value === false) return act(`Make sure that ${title} is off.`, 'It’s off')
        if (step.value === 0 && key.startsWith('delay')) return act('Take the delay off again.', 'It’s off')
        return act(`Go back to the first one, ${step.label}.`, 'Done')
      case 'again':
        return (
          <Actions>
            <Button kind="main" disabled={sent} onClick={() => say('y')}>
              Try this part again
            </Button>
            <Button disabled={sent} onClick={() => say('n')}>
              Go on without it
            </Button>
          </Actions>
        )
      case 'ready':
        return act(
          'Choose the shortest course that has every phase, such as Speed Wash, or a short Time Dry for a dryer. Leave the drum empty, and close the door.',
          'It’s ready',
        )
      case 'start':
        return act('Press Start on the machine.', 'It’s running')
      case 'pause':
        return act('Press Pause on the machine.', 'It’s paused')
      case 'off':
        return act('Turn the machine off.', 'It’s off')
      case 'phase':
        return <Phase step={step} sent={sent} say={say} />
    }
  }
  return <div ref={box}>{ask()}</div>
}

function Phase({ step, sent, say }: { step: Step; sent: boolean; say: (text: string) => void }) {
  const [state, setState] = useState<string | null>(null)
  const label = (key: string) => STATES.find(([k]) => k === key)?.[1] ?? key
  // It may take a while until this question comes, and the page may be behind another one.
  useEffect(() => {
    const before = document.title
    document.title = 'What is the machine doing? – Laundry Setup'
    return () => {
      document.title = before
    }
  }, [])
  return (
    <Form
      onSubmit={(e) => {
        e.preventDefault()
        if (state) say(label(state))
      }}
    >
      <SelectField
        label="What is the machine doing now?"
        hint={
          step.guess
            ? `Go by its display or its sound. On other LG machines, this code means “${label(step.guess)}”.`
            : 'Go by its display or its sound.'
        }
        value={state}
        onPick={setState}
        options={(step.states ?? []).map((s) => [s, label(s)] as const)}
      />
      <Actions>
        <Button kind="main" type="submit" disabled={sent || !state}>
          Continue
        </Button>
        <Button disabled={sent} onClick={() => say('?')}>
          I can’t tell
        </Button>
      </Actions>
    </Form>
  )
}

const list = (names: string[]) => names.join(', ')
function Outcome({ codes, result }: { codes: CodesState; result: NonNullable<DecodingState['result']> }) {
  const use = useJob('use-codes')
  return (
    <Screen
      title={result.usable ? 'Found it' : result.kept ? 'Not everything it needs was found' : 'Nothing was found'}
      lead={
        result.usable
          ? `If you use it, Home Assistant reads ${codes.name} with it at once. You can undo that on the next page.`
          : result.kept
            ? 'LG Laundry can’t read the machine without its status and the time remaining. Your other answers are kept. Go back, and select “Go on where you stopped” to repeat only the part that is missing.'
            : 'Either it was skipped, or what the machine reports doesn’t match the answers. One answer may have been off, or this model doesn’t report it.'
      }
    >
      {result.found.length > 0 && (
        <p className="max-w-text">
          <b className="font-strong">Found:</b> {list(result.found)}.
        </p>
      )}
      {result.missing.length > 0 && (
        <p className="max-w-text">
          <b className="font-strong">Not found:</b> {list(result.missing)}.
        </p>
      )}
      {result.unsure && (
        <Notice title="Some of it fits more than one place">
          <p>Go through the settings once more on the next page, and compare the values with the machine’s display.</p>
        </Notice>
      )}
      <Actions main>
        {result.usable && (
          <Button kind="main" busy={use.busy} onClick={() => use.start({ use: true })}>
            Use it in Home Assistant
          </Button>
        )}
        <Button kind={result.usable ? 'quiet' : 'main'} disabled={use.busy} onClick={() => use.start({ use: false })}>
          {result.usable ? 'Don’t use it' : 'Go back'}
        </Button>
      </Actions>
      <Failure of={['use-codes']} problem={use.problem} />
    </Screen>
  )
}
