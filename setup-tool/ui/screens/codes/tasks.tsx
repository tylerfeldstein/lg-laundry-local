// What is left to do, in the order that makes sense. Each can be done now, later, or not at all.
import { Circle, CircleCheck, CircleMinus } from 'lucide-react'
import type { SettingView, Task, View } from '../../../src/decoding/types.ts'
import { Button, cx, Section } from '../../components/basics.tsx'
import type { Doing } from './now.ts'
import { settingOf, start } from './now.ts'
import { useSave } from './save.ts'

type Kind = 'washer' | 'dryer'
const TASKS: Record<
  Task['id'],
  { name: string; about: (kind: Kind) => string; button: string; unit: [string, string] }
> = {
  courses: {
    name: 'Courses',
    about: () => 'Turn the dial to each course, and enter its name.',
    button: 'Name the courses',
    unit: ['course', 'courses'],
  },
  choices: {
    name: 'Settings with several choices',
    about: (kind) =>
      kind === 'washer'
        ? 'Such as the temperature, the spin, and the soil level. Go through the choices of each.'
        : 'Such as the temperature and the dry level. Go through the choices of each.',
    button: 'Go through the settings',
    unit: ['setting', 'settings'],
  },
  switches: {
    name: 'Buttons for on and off',
    about: (kind) =>
      `Such as ${kind === 'washer' ? 'TurboWash, Steam, or Child Lock' : 'Wrinkle Care, Energy Saver, or Child Lock'}. Press each a few times.`,
    button: 'Go through the buttons',
    unit: ['button', 'buttons'],
  },
  times: {
    name: 'Times',
    about: () => 'Enter the time on the display at a few courses, so that the time that is left can be read.',
    button: 'Enter a time',
    unit: ['time', 'times'],
  },
  states: {
    name: 'What the machine is doing',
    about: () => 'Run a short cycle with an empty drum, and say what the machine is doing each time that it moves on.',
    button: 'Say what it’s doing',
    unit: ['status', 'statuses'],
  },
  check: {
    name: 'Check round',
    about: () => 'Set one thing after the other on the machine, and say whether this page has it right.',
    button: 'Start the check round',
    unit: ['name', 'names'],
  },
}

/** How much of it nobody has looked at on this machine. It isn't done, whatever a similar one has. */
function fromSimilar(view: View, id: Task['id']): number {
  const open = (s?: SettingView) => s?.codes.filter((c) => c.from === 'similar' && c.checked !== 'yes').length ?? 0
  if (id === 'courses') return open(settingOf(view, 'course'))
  if (id === 'states') return open(settingOf(view, 'state'))
  if (id === 'times') return Number(settingOf(view, 'remaining')?.from === 'similar')
  if (id === 'check') return 0
  return view.settings.filter(
    (s) =>
      s.from === 'similar' &&
      !['course', 'state', 'remaining', 'total', 'error'].includes(s.key) &&
      (s.what === 'switch') === (id === 'switches') &&
      !s.codes.some((c) => c.checked === 'yes'),
  ).length
}

export function Tasks({
  about: known,
  view,
  kind,
  doing,
  go,
}: {
  /** How the machine is read now. */
  about: string
  view: View
  kind: Kind
  doing: Doing
  go: (doing: Doing) => void
}) {
  const { save } = useSave()
  if (!view.tasks.length) return null
  const same = (to: Doing) => JSON.stringify(to) === JSON.stringify(doing)
  return (
    <Section title="What is left to do">
      <p className="max-w-text">
        {known} It only reads, so you press everything on the machine yourself. You can stop at any time. Everything you
        enter is kept, and you can do these in any order.
      </p>
      <ul className="divide-y divide-line border-y border-line">
        {view.tasks.map((t) => {
          const { name, about, button, unit } = TASKS[t.id]
          const borrowed = fromSimilar(view, t.id)
          const isDone = t.state === 'done' && !borrowed
          const Icon = isDone ? CircleCheck : t.state === 'skipped' ? CircleMinus : Circle
          const said = { done: 'Done', skipped: 'Left out', open: 'Not done yet' }[t.state]
          const to = start(view, t.id)
          // Most of the statuses come from a similar model, so they don't say how far someone got.
          const done =
            t.id === 'states'
              ? (settingOf(view, 'state')?.codes.filter((c) => c.from === 'you' || c.checked === 'yes').length ?? 0)
              : t.done
          return (
            <li key={t.id} className="flex gap-3 py-3">
              <Icon
                aria-label={borrowed && t.state === 'done' ? 'Not checked yet' : said}
                className={cx('mt-0.5 size-5 shrink-0', isDone ? 'text-good' : 'text-ink-soft')}
              />
              <div className="grid min-w-0 flex-1 gap-1">
                <h3 className="font-strong">{name}</h3>
                <p className="max-w-text text-small text-ink-soft">
                  {borrowed
                    ? `${t.id === 'times' ? 'The place of the time that is left comes' : borrowed === 1 ? `One ${unit[0]} comes` : `${borrowed} ${unit[1]} come`} from a similar model, and nobody has checked ${borrowed === 1 ? 'it' : 'them'} on this machine. `
                    : t.id === 'times'
                      ? ''
                      : t.of
                        ? `${t.done} of ${t.of} ${unit[t.of === 1 ? 0 : 1]} done. `
                        : done
                          ? `${done} ${unit[done === 1 ? 0 : 1]} so far. `
                          : ''}
                  {t.id === 'check' && !t.of
                    ? `There is nothing to check${isDone ? '' : ' yet'}.`
                    : !isDone && about(kind)}
                  {t.needed && t.state !== 'done' && ' Home Assistant can’t read the machine without this.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-5">
                  {same(to) ? (
                    <p className="flex min-h-11 items-center text-small font-strong">
                      You’re doing this now, at the top.
                    </p>
                  ) : (
                    t.state !== 'skipped' &&
                    (t.id !== 'check' || !!t.of) && (
                      <Button kind="quiet" onClick={() => go(to)}>
                        {button}
                      </Button>
                    )
                  )}
                  {t.state === 'open' && !t.needed && (t.id !== 'check' || !!t.of) && (
                    <Button
                      kind="quiet"
                      aria-label={`Leave it out: ${name}`}
                      onClick={() => save('code-skip', { task: t.id, on: true }, `${name} is left out.`)}
                    >
                      Leave it out
                    </Button>
                  )}
                  {t.state === 'skipped' && (
                    <Button
                      kind="quiet"
                      aria-label={`Do it after all: ${name}`}
                      onClick={() => save('code-skip', { task: t.id, on: false }, `${name} is back on the list.`)}
                    >
                      Do it after all
                    </Button>
                  )}
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </Section>
  )
}
