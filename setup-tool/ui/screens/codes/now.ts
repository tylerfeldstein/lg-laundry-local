// What the page is about right now. Only decides, so that tests can ask it (tests/codes-page.test.ts).
import type { AnswerView, Change, CodeView, SettingView, Task, Value, View, What } from '../../../src/decoding/types.ts'
import { titleOf } from './words.ts'

/** `name`: say what the machine shows for one setting. `add`: a new setting. `check`: one name after the other. */
export type Doing = { do: 'name'; key: string } | { do: 'add' } | { do: 'check' }

export const CLOCKS = ['remaining', 'total', 'cycle_time']
/** These are asked for before anything is known about them. */
const ALWAYS = ['course', 'state', 'remaining']
const isClear = (s: SettingView | undefined) => s?.certainty === 'sure' || s?.certainty === 'likely'

/** A setting that nobody has said anything about yet isn't in the view. */
export const settingOf = (view: View, key: string): SettingView =>
  view.settings.find((s) => s.key === key) ?? {
    key,
    title: titleOf(key),
    what: key === 'state' ? 'state' : CLOCKS.includes(key) ? 'time' : 'choice',
    value: '',
    code: '',
    from: 'you',
    certainty: 'none',
    bytes: [],
    codes: [],
    twice: [],
    others: [],
  }

/** What the machine sends now: undefined if the place isn't clear, or the setting has no codes. */
export const codeNow = (s: SettingView): CodeView | undefined => s.codes.find((c) => c.now)
export const isNamed = (s: SettingView) => !!(codeNow(s) ? codeNow(s)?.label : s.value)
/** What the machine shows when nothing is chosen isn't a name to look for on the dial. */
const isNothing = (c: CodeView) => ['none', 'not_selected'].includes(String(c.value))
/** Nobody has compared it with the machine a second time. What is in the file for this very model was seen by someone. */
export const unchecked = (c: CodeView) => c.checked === null && !!c.label && c.from !== 'model' && !isNothing(c)

const changed = (change: Change | undefined) => [...new Set(change?.bytes.flatMap((b) => b.of) ?? [])]

/** The setting whose change says what the person did: a course brings its own spin and time, and not the other way round. */
function reason(view: View, change: Change | undefined): string | undefined {
  const keys = changed(change).filter((key) => !CLOCKS.includes(key))
  const rank = (key: string) => {
    if (key === 'state') return 0
    if (key === 'course') return 1
    return settingOf(view, key).what === 'switch' ? 3 : 2
  }
  return keys.filter((key) => isClear(settingOf(view, key))).sort((a, b) => rank(a) - rank(b))[0]
}

/** Where the page goes when the machine changes. It stays while someone types, checks, or adds a setting. */
export function follow(view: View, now: Doing, busy: boolean): Doing {
  if (now.do !== 'name' || busy) return now
  const key = reason(view, view.changes[0])
  if (!key || key === now.key) return now
  // Its place is still being looked for, and what changed with it would only take the field away.
  if (!isClear(settingOf(view, now.key)) && key !== 'state' && key !== 'course') return now
  return { do: 'name', key }
}

/** The setting that the page is about may be gone: deleted here or in another window, or with everything else. */
export const still = (view: View, now: Doing): Doing =>
  now.do !== 'name' || ALWAYS.includes(now.key) || view.settings.some((s) => s.key === now.key) ? now : first(view)

const STARTS: Record<Exclude<Task['id'], 'choices' | 'switches' | 'check'>, string> = {
  courses: 'course',
  times: 'remaining',
  states: 'state',
}
/** Kinds that are looked at in one part of the work. The course, the state and the time that is left have their own. */
export const group = (what: What): What[] => (what === 'switch' ? ['switch'] : ['choice', 'number', 'time'])
export const others = (view: View, what: What): SettingView[] =>
  view.settings.filter(
    (s) => s.key !== 'course' && s.key !== 'state' && !CLOCKS.includes(s.key) && group(what).includes(s.what),
  )

/** What to do for a task. */
export function start(view: View, id: Task['id']): Doing {
  if (id === 'check') return { do: 'check' }
  if (id !== 'choices' && id !== 'switches') return { do: 'name', key: STARTS[id] }
  const all = others(view, id === 'choices' ? 'choice' : 'switch')
  const next = all.find((s) => !isClear(s) || s.codes.some(unchecked)) ?? all[0]
  return next ? { do: 'name', key: next.key } : { do: 'add' }
}

/** What someone sees first: the course, which is the easiest to compare, or what the machine still can't be read without. */
export function first(view: View): Doing {
  const next = view.tasks.find((t) => t.state === 'open' && (t.id === 'courses' || t.needed))
  return next ? start(view, next.id) : { do: 'name', key: 'course' }
}

/** Changed together with it, without the times, which always do. */
export const alsoChanged = (view: View, key: string): SettingView[] =>
  changed(view.changes[0])
    .filter((k) => k !== key && !CLOCKS.includes(k))
    .map((k) => settingOf(view, k))
    .filter(isClear)

/** The latest change is only in places that no setting has: a button that isn't known. Counters aren't among the changes. */
export function isUnknown(view: View, about: string): boolean {
  // Where that one is reported isn't known either, so it's what changed.
  if (!isClear(settingOf(view, about))) return false
  const [latest] = view.changes
  return !!latest?.bytes.length && latest.bytes.every((b) => !b.of.length)
}

/**
 * One name after the other: the courses first, and what the machine is doing last, which nobody can choose. `later`: those that
 * someone passed over, as key and code.
 */
export function toCheck(view: View, later: string[] = []): { setting: SettingView; code: CodeView }[] {
  const order = (s: SettingView) => (s.key === 'course' ? 0 : s.key === 'state' ? 2 : 1)
  return (
    [...view.settings]
      // Nobody can have the machine show an error to see whether its name is right.
      .filter((s) => isClear(s) && s.codes.length && s.key !== 'error')
      .sort((a, b) => order(a) - order(b))
      .flatMap((setting) =>
        setting.codes
          // This machine may not have all that a similar one does.
          .filter((c) => unchecked(c) && (setting.key !== 'state' || c.seen))
          .map((code) => ({ setting, code })),
      )
      .filter(({ setting, code }) => !later.includes(`${setting.key} ${code.code}`))
  )
}

export type Name = { value: Value; label: string; ids: number[] }
/** The names that the code has which the machine sends now, the one that counts first, with the answers that say so. */
export function sameCode(s: SettingView, answers: AnswerView[]): Name[] {
  const code = codeNow(s)
  if (!code?.rivals.length || code.value === null) return []
  const here = answers.filter((a) => code.answers.includes(a.id))
  return [{ value: code.value, label: code.label }, ...code.rivals].map((name) => ({
    ...name,
    ids: here.filter((a) => a.label === name.label).map((a) => a.id),
  }))
}

export type Twice = { setting: SettingView; value: Value; label: string; codes: CodeView[] }
/** One name at two codes. `here`: the ones that the page is about at the top, because the machine sends one of them now. */
export const twices = (view: View, key: string | null): { here: Twice[]; rest: Twice[] } => {
  const all = view.settings.flatMap((setting) =>
    setting.twice.map(({ value, label, codes }) => ({
      setting,
      value,
      label,
      codes: setting.codes.filter((c) => codes.includes(c.code)),
    })),
  )
  const isHere = (t: Twice) => t.setting.key === key && t.codes.some((c) => c.now)
  return { here: all.filter(isHere), rest: all.filter((t) => !isHere(t)) }
}

const valuesOf = (answers: AnswerView[], key: string) =>
  new Set(answers.filter((a) => a.key === key).map((a) => a.label)).size
const NEEDED = ['state', 'remaining'] as const

/**
 * What Home Assistant needs and this page doesn't find, although someone has said enough about it: the machine writes it in a
 * way that this page can't read. Nobody can do more about that at the machine.
 */
export const stuck = (view: View): View['needs'] =>
  NEEDED.filter(
    (key) => view.needs.includes(key) && settingOf(view, key).certainty === 'none' && valuesOf(view.answers, key) > 2,
  )

/** What to do if it isn't clear where the machine reports a setting. Empty if it is. */
export function advice(s: SettingView, answers: AnswerView[], needs: View['needs'] = []): string {
  if (s.certainty === 'sure') return ''
  const values = valuesOf(answers, s.key)
  if (s.key === 'course') return adviceForCourses(s, values, needs)
  if (s.what === 'state') return adviceForStatus(s, values)
  // More of the same wouldn't make it any surer.
  if (s.certainty === 'likely')
    return values > 5
      ? ''
      : `This page is almost sure where the machine reports ${s.title}. Change it once more and save that too, to confirm it.`
  if (s.key === 'remaining' && s.certainty === 'none' && values > 2)
    return `This page can’t read how your machine writes the time that is left. ${LOOK} ${SEND}`
  if (values < 2) {
    if (s.what === 'switch')
      return `Switch ${s.title} on and off two or three times, and save each time what the machine shows.`
    if (s.what === 'time') return 'Go to a few courses with different times, and save the time of each.'
    return `Change ${s.title} on the machine, and save each choice. After two or three of them, this page finds where the machine reports it.`
  }
  if (s.certainty === 'open') {
    const places = s.others.length + 1
    if (places === 1)
      return `This page has found one place that fits. Change ${s.title} once more and save that too, to confirm it.`
    return s.what === 'time'
      ? `${places} places in what the machine reports fit so far. Go to a course with another time, and save that too.`
      : `${places} places in what the machine reports fit so far. Turn to another course, change ${s.title} there again, and save it.`
  }
  // Home Assistant can't do without this one, so it can't be left out.
  if (s.key === 'remaining') return `No place in what the machine reports fits all of these times. ${LOOK}`
  return `No place in what the machine reports fits all of this. ${LOOK} If they’re all right, the machine doesn’t report ${s.title}, and you can leave it out.`
}
const LOOK = 'One answer may be off, so look through them below.'
const SEND =
  'If they’re all right, there is nothing more that you can do at the machine. Everything you entered is kept, and you can send it to the project under “Share it with others”, so that someone can add this.'

function adviceForCourses(s: SettingView, values: number, needs: View['needs']): string {
  if (s.certainty === 'likely')
    return values > 5
      ? ''
      : 'This page is almost sure where the machine reports the course. Name one or two more to confirm it.'
  const named = values ? ` You’ve named ${values} so far.` : ''
  const about = `This page finds where the machine reports its course after about five to eight of them.${named}`
  if (values < 4) return about
  if (needs.includes('remaining'))
    return `${about} Every course has its own time, so enter the time on the display too, at three or four courses. Otherwise this page can’t tell the two apart.`
  if (s.certainty === 'open')
    return `${about} If your dial has no more, change the temperature or the spin on one course, and save the name of that course again. That shows which part is the dial.`
  return `No place in what the machine reports fits all of these courses. ${LOOK} If they’re all right, the machine doesn’t report its course, and you can leave the courses out.`
}

function adviceForStatus(s: SettingView, values: number): string {
  if (s.certainty === 'likely')
    return values > 5
      ? ''
      : 'This page is almost sure where the machine reports what it’s doing. Save it once or twice more as the machine moves on.'
  if (s.certainty === 'none' && values > 2)
    return `This page can’t find where your machine reports what it’s doing. ${LOOK} ${SEND}`
  return values
    ? 'Save what the machine is doing each time that it moves on, such as from washing to rinsing.'
    : 'Start a short cycle with an empty drum. Each time that the machine moves on, save here what it’s doing.'
}
