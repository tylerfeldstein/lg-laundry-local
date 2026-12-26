// The conversation: what to do at the machine, one step at a time. It talks through `Talk` and sees the machine through
// `Machine`, so tests/decoding.test.ts can play both.
import { build, isFound, locate, type Session, stateByte, stateFamily } from './build.ts'
import { codeIn, type Sample, type Value } from './find.ts'
import { hex, lookUp, type ModelFile, type names } from './models.ts'

// What a question is about, for the page in the browser, which asks it in its own words, and for the tests' simulated person.
export type Step = {
  do: 'next' | 'time' | 'set' | 'name' | 'again' | 'ready' | 'start' | 'pause' | 'off' | 'phase'
  key?: string
  value?: Value
  code?: number
  /** What the setting and its value are called. */
  title?: string
  label?: string
  /** It may be skipped with s. */
  skip?: boolean
  /** For a new phase of the cycle: what it may be, and what it is on other models. */
  states?: string[]
  guess?: string
}
export interface Talk {
  ask(question: string, step: Step): Promise<string>
  /** `about`: whether it is good news. What has none only introduces the questions. */
  say(text: string, about?: 'good' | 'bad'): void
}
/** What can be asked with the machine standing still. */
export const PARTS = (kind: Session['kind']) => ['course', ...PANEL[kind], 'more', 'options', 'delay', 'cycle']
export interface Machine {
  // The record as it is now, once the machine has settled after what was just done to it.
  settled(): Promise<number[]>
  // Every record since the last call, oldest first.
  since(): Promise<{ rec: number[]; time: string }[]>
  wait(): Promise<void>
}
type Names = ReturnType<typeof names>

const PANEL: Record<Session['kind'], string[]> = {
  washer: ['wash_temperature', 'spin', 'soil', 'rinse', 'extra_rinse', 'drying_mode', 'detergent', 'softener'],
  dryer: ['temperature_setting', 'dry_level', 'time_dry'],
}
const NUMBERS = ['extra_rinse', 'time_dry']
const RUNNING = [
  'detecting',
  'filling',
  'detergent',
  'pre_wash',
  'washing',
  'rinsing',
  'rinse_hold',
  'spinning',
  'drying',
  'cooling',
]
const STATES: Record<Session['kind'], string[]> = {
  washer: [...RUNNING, 'done', 'refreshing', 'error'],
  dryer: ['detecting', 'drying', 'cooling', 'done', 'wrinkle_care', 'refreshing', 'error'],
}
// Entities every appliance has, which aren't settings of its panel.
const ALWAYS = ['status', 'remaining', 'cycle_time', 'progress', 'finishes_at', 'running', 'error']
const ENDED = ['done', 'wrinkle_care', 'refreshing', 'off', 'idle']

// 1:05, 1h05, 65: minutes.
export function minutes(text: string): number | undefined {
  const m = text.trim().match(/^(?:(\d{1,2})\s*[:h.]\s*)?(\d{1,3})\s*(?:m|min)?$/i)
  if (!m || (m[1] && Number(m[2]) > 59)) return undefined
  return Number(m[1] ?? 0) * 60 + Number(m[2])
}

export class Guide {
  private s: Session
  private known: ModelFile[]
  private names: Names
  private talk: Talk
  private machine: Machine
  private keep: () => void

  constructor(s: Session, known: ModelFile[], names: Names, talk: Talk, machine: Machine, keep: () => void) {
    this.s = s
    this.known = known
    this.names = names
    this.talk = talk
    this.machine = machine
    this.keep = keep
  }

  private title(key: string): string {
    return this.s.labels[key] ?? this.names.sensor[key]?.name ?? this.names.binary_sensor[key]?.name ?? key
  }

  private async collect(): Promise<number[][]> {
    const seen = (await this.machine.since()).map((r) => r.rec)
    this.s.records.push(...seen)
    return seen
  }

  private async sample(set: Record<string, Value>): Promise<number[]> {
    const rec = await this.machine.settled()
    await this.collect()
    this.s.samples.push({ set, rec })
    return rec
  }

  // The part that is asked about now.
  now = ''

  // One part of the conversation. It is skipped when it was finished in an earlier run, and done again on request.
  private async part(id: string, parts: string[], run: () => Promise<string | undefined>): Promise<void> {
    if (this.s.done.includes(id) || !parts.includes(id)) return
    this.now = id
    for (;;) {
      const before = this.s.samples.length
      const problem = await run()
      if (problem) {
        this.talk.say(problem, 'bad')
        const again = await this.talk.ask('Try it again? (y/N) ', { do: 'again', key: id })
        if (/^y/i.test(again)) {
          this.s.samples.length = before
          continue
        }
      }
      break
    }
    this.s.done.push(id)
    this.keep()
  }

  private result = () => build(this.s, this.known, new Date().toISOString().slice(0, 10))

  async run(parts = PARTS(this.s.kind)): Promise<void> {
    await this.part('course', parts, () => this.courses())
    for (const key of PANEL[this.s.kind]) await this.part(key, parts, () => this.setting(key))
    await this.part('more', parts, () => this.more())
    await this.part('options', parts, () => this.options())
    await this.part('delay', parts, () => this.delay())
    await this.part('cycle', parts, () => this.cycle())
    if (parts.includes('cycle')) this.reopen()
  }

  // Without the state and the time there is no file. What they come from is asked for again in the next run, and only that.
  private reopen(): void {
    const { file, missing } = this.result()
    if (file) return
    const { s } = this
    const only = (set: Sample['set'], ...keys: string[]) => Object.keys(set).every((k) => keys.includes(k))
    if (missing.includes('state')) {
      s.done = s.done.filter((id) => id !== 'cycle')
      s.samples = s.samples.filter((x) => !only(x.set, 'state'))
      s.cycle = []
      s.states = {}
    }
    if (missing.includes('time remaining')) {
      s.done = s.done.filter((id) => id !== 'course')
      s.samples = s.samples.filter((x) => x.set.course === undefined || !only(x.set, 'state', 'course', 'time'))
    }
    this.keep()
  }

  private course = (): Record<string, Value> => {
    const now = [...this.s.samples].reverse().find((x) => x.set.course !== undefined)?.set.course
    return { state: 'idle', ...(now === undefined ? {} : { course: now }) }
  }

  private async courses(): Promise<string | undefined> {
    const words = this.names.sensor.course?.state ?? {}
    this.talk.say(
      '\nCOURSES\nTurn the appliance on, empty, and leave the door as it is. Go through the courses of its dial one by one. At each,' +
        '\ntype its name as the panel shows it, then the time on the display. Press only Enter when you have had them all.\n',
    )
    let first: Value | undefined
    const seen = new Set<Value>()
    for (;;) {
      const text = (
        await this.talk.ask(`Course ${seen.size + 1} (Enter when done): `, {
          do: 'next',
          key: 'course',
          title: this.title('course'),
        })
      ).trim()
      if (!text) break
      const value = lookUp(text, words) ?? text
      const rec = await this.machine.settled()
      const shown = await this.talk.ask('  Time on the display, like 1:05 or 41 (Enter if none): ', { do: 'time' })
      const time = minutes(shown)
      await this.collect()
      if (shown.trim() && time === undefined) this.talk.say('  That is not a time, so it is left out.', 'bad')
      this.s.samples.push({ set: { state: 'idle', course: value, ...(time ? { time } : {}) }, rec })
      seen.add(value)
      first ??= value
    }
    if (seen.size < 2) return 'At least two courses are needed.'
    await this.talk.ask(`Go back to the first course, ${this.label('course', first as Value)}, and press Enter. `, {
      do: 'set',
      key: 'course',
      value: first as Value,
      title: this.title('course'),
      label: this.label('course', first as Value),
    })
    await this.sample({ state: 'idle', course: first as Value })
    return this.verdict('course')
  }

  private label = (key: string, value: Value) => this.names.sensor[key]?.state?.[String(value)] ?? String(value)

  private verdict(...keys: string[]): string | undefined {
    const { settings } = locate(this.s, this.known)
    const best = (key: string) => settings.get(key)?.found[0]
    const lost = keys.filter((k) => !isFound(best(k)))
    for (const k of keys) {
      const place = best(k)
      if (!isFound(place)) continue
      this.talk.say(`Found it: ${this.title(k)}.`, 'good')
      // Someone who sees which answer doesn't fit can tell whether they or the tool got it wrong.
      const odd = new Set(place.against.map((id) => this.label(k, this.s.samples[id]?.set[k] ?? '')))
      if (odd.size)
        this.talk.say(`These answers did not fit the others, so they were left out: ${[...odd].join(', ')}.`, 'bad')
      for (const same of place.shared)
        this.talk.say(`The appliance reports the same for ${same.map((v) => this.label(k, v)).join(' and ')}.`)
    }
    if (!lost.length) return undefined
    return (
      `${lost.map((k) => this.title(k)).join(', ')}: nothing in what the appliance reports matches the answers. ` +
      'Either an answer was off by one, or this model does not report it.'
    )
  }

  private async setting(key: string, title = this.title(key)): Promise<string | undefined> {
    const words = this.names.sensor[key]?.state ?? {}
    const number = NUMBERS.includes(key)
    const course = key === 'time_dry' ? {} : this.course()
    this.talk.say(
      `\n${title.toUpperCase()}\n` +
        (key === 'time_dry'
          ? 'Choose Time Dry, if your dryer has it. At each length, type the minutes.'
          : `Stay on one course that lets you change it. At each choice, type its name as the panel shows it${number ? ', as a number (0, 1, 2...)' : ''}.`) +
        '\nPress only Enter when you have had them all, or right away if yours does not have this.\n',
    )
    let first: Value | undefined
    let count = 0
    let on: Record<string, Value> = course
    for (;;) {
      const text = (await this.talk.ask(`${title} ${count + 1} (Enter when done): `, { do: 'next', key, title })).trim()
      if (!text) break
      const value = number ? minutes(text) : (lookUp(text, words) ?? text)
      if (value === undefined) {
        this.talk.say('  Type a number.', 'bad')
        continue
      }
      if (count === 0 && key !== 'time_dry') on = await this.courseNow(course)
      await this.sample({ ...on, state: 'idle', [key]: value })
      first ??= value
      count++
    }
    if (!count) return undefined
    if (count < 2) {
      this.s.samples.pop()
      return `${title}: at least two choices are needed.`
    }
    await this.talk.ask(`Go back to the first one, ${this.label(key, first as Value)}, and press Enter. `, {
      do: 'set',
      key,
      value: first as Value,
      title,
      label: this.label(key, first as Value),
    })
    await this.sample({ ...on, state: 'idle', [key]: first as Value })
    return this.verdict(key)
  }

  // Someone may have gone to another course to find one that has the setting. Its byte is known, so ask the record.
  private async courseNow(before: Record<string, Value>): Promise<Record<string, Value>> {
    const course = locate(this.s, this.known).settings.get('course')
    const place = course && course.certainty !== 'open' ? course.found[0]?.field : undefined
    if (!place) return { state: 'idle' }
    const code = codeIn(await this.machine.settled(), place)
    const value = place.values?.[hex(code)]
    return value === undefined ? { state: 'idle' } : { ...before, course: value }
  }

  private async more(): Promise<string | undefined> {
    this.talk.say(
      '\nOTHER SETTINGS\nDoes the panel have another setting with several choices, such as a water level? (Not on/off buttons; they come next.)\n',
    )
    for (;;) {
      const name = (await this.talk.ask('Its name (Enter if there is none): ', { do: 'name', key: 'more' })).trim()
      if (!name) return undefined
      const key = this.newKey(name, 'sensor')
      const problem = await this.setting(key, name)
      if (problem) {
        this.talk.say(problem, 'bad')
        this.s.samples = this.s.samples.filter((x) => x.set[key] === undefined)
      }
    }
  }

  // The integration's name for a setting if it has one, or a new one that isn't one of the integration's own.
  private newKey(name: string, domain: 'sensor' | 'binary_sensor'): string {
    const words = Object.entries(this.names[domain]).filter(([k]) => !ALWAYS.includes(k))
    const known = lookUp(name, Object.fromEntries(words.map(([k, v]) => [k, v.name])))
    if (known) return known
    const slug = name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
    let key = (/^[a-z]/.test(slug) ? slug : `setting_${slug}`).slice(0, 30).replace(/_+$/, '')
    if (key in this.names.sensor || key in this.names.binary_sensor) key += domain === 'sensor' ? '_choice' : '_option'
    this.s.labels[key] = name.slice(0, 40)
    return key
  }

  private async options(): Promise<string | undefined> {
    this.talk.say(
      '\nON/OFF OPTIONS\nNow the buttons that switch something on and off, such as TurboWash, Steam, Wrinkle Care or Child Lock.' +
        '\nStay on a course that allows it. One that does not switch on can be skipped.\n',
    )
    for (;;) {
      const name = (
        await this.talk.ask('Name of an option (Enter when you have had them all): ', { do: 'name', key: 'options' })
      ).trim()
      if (!name) return undefined
      const key = this.newKey(name, 'binary_sensor')
      this.s.samples = this.s.samples.filter((x) => x.set[key] === undefined)
      const steps = [false, true, false, true, false]
      const before = this.s.samples.length
      let skipped = false
      for (const [i, value] of steps.entries()) {
        const text = i === 0 ? `  Make sure ${name} is off` : `  Switch ${name} ${value ? 'on' : 'off'}`
        const said = await this.talk.ask(`${text}, and press Enter${i === 1 ? ' (or type s to skip it)' : ''}. `, {
          do: 'set',
          key,
          value,
          title: name,
          skip: i === 1,
        })
        if (/^s/i.test(said)) {
          skipped = true
          break
        }
        // The course isn't known here: someone may have changed it for this option.
        await this.sample({ state: 'idle', [key]: value })
        // Once more without a change, or a counter that goes up by one between the answers would look the same.
        if (i < 2) await this.sample({ state: 'idle', [key]: value })
      }
      const problem = skipped ? undefined : this.verdict(key)
      if (problem) this.talk.say(problem, 'bad')
      if (skipped || problem) this.s.samples.length = before
      else this.keep()
    }
  }

  private async delay(): Promise<string | undefined> {
    const key = this.s.kind === 'washer' ? 'delay_wash' : 'delay_dry'
    this.talk.say(
      '\nDELAY\nIf it has a delayed start or end: set it to a few different times. At each, type the delay as the display shows it.\n',
    )
    let count = 0
    for (;;) {
      const text = (
        await this.talk.ask(`Delay ${count + 1}, like 3:00 (Enter when done): `, {
          do: 'next',
          key,
          title: this.title(key),
        })
      ).trim()
      if (!text) break
      const time = minutes(/^\d{1,2}$/.test(text) ? `${text}:00` : text)
      if (time === undefined) continue
      await this.sample({ state: 'idle', [key]: time })
      count++
    }
    if (!count) return undefined
    await this.talk.ask('Take the delay off again, and press Enter. ', {
      do: 'set',
      key,
      value: 0,
      title: this.title(key),
    })
    if (count < 2) {
      this.s.samples.pop()
      return 'At least two delays are needed.'
    }
    return this.verdict(key)
  }

  private async cycle(): Promise<string | undefined> {
    const { say, ask } = { say: this.talk.say.bind(this.talk), ask: this.talk.ask.bind(this.talk) }
    say(
      '\nONE CYCLE\nThe last part shows what the appliance reports while it works. Choose the shortest course that has every phase' +
        '\n(Speed Wash; for a dryer a short Time Dry), and close the door. You start, pause and stop it yourself, at the machine.\n',
    )
    this.s.cycle = []
    await ask('Press Enter when it is ready to start. ', { do: 'ready' })
    await this.sample({ state: 'idle' })
    await ask('Now press Start on the appliance, and Enter here once it runs. ', { do: 'start' })
    this.s.cycle.push(await this.sample({ state: 'running' }))
    await ask('Press Pause on the appliance, and Enter here. ', { do: 'pause' })
    await this.sample({ state: 'paused' })
    await ask('Press Start again, and Enter here once it runs. ', { do: 'start' })
    this.s.cycle.push(await this.sample({ state: 'running' }))
    const at = stateByte(this.s, this.known)
    if (at === undefined)
      return 'Nothing tells idle, running and paused apart. The door may have been open, or a step went too fast.'
    say(
      'Found where it reports what it is doing. Stay close until the cycle is over: at each new phase there is one question.\n',
    )
    await this.watch(at)
    await ask('Turn the appliance off, and press Enter. ', { do: 'off' })
    const rec = await this.machine.settled()
    await this.collect()
    // Some washers say nothing at all when they are off. All known ones have 0 for it.
    if (
      rec[at] !== this.s.samples.find((x) => x.set.state === 'idle')?.rec[at] &&
      this.s.states[hex(rec[at] ?? 0)] === undefined
    )
      this.s.samples.push({ set: { state: 'off' }, rec })
    this.keep()
    return undefined
  }

  private async watch(at: number): Promise<void> {
    const answered = () => {
      const codes = new Map<number, string>()
      for (const x of this.s.samples)
        if (typeof x.set.state === 'string' && x.set.state !== 'running') codes.set(x.rec[at] ?? 0, x.set.state)
      for (const [code, state] of Object.entries(this.s.states)) codes.set(Number(code), state)
      return codes
    }
    const skipped = new Set<number>()
    let ran = false
    let queue = this.s.cycle.slice(-1).map((rec) => ({ rec, time: '' }))
    for (;;) {
      for (const { rec, time } of queue) {
        const code = rec[at] ?? 0
        let state = answered().get(code)
        if (state === undefined && !skipped.has(code)) {
          state = await this.phase(at, code, time)
          if (state) {
            this.s.states[hex(code)] = state
            this.keep()
          } else skipped.add(code)
        }
        if (state && ENDED.includes(state)) {
          if (ran) return
        } else ran = true
        if (state !== 'paused' && !(state && ENDED.includes(state))) this.s.cycle.push(rec)
      }
      await this.machine.wait()
      queue = await this.machine.since()
      this.s.records.push(...queue.map((r) => r.rec))
    }
  }

  private async phase(at: number, code: number, time: string): Promise<string | undefined> {
    const words = this.names.sensor.status?.state ?? {}
    const guess = stateFamily(this.s, this.known, at)?.[code]
    const list = STATES[this.s.kind]
    const clock = time && ` (since ${new Date(time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})`
    this.talk.say(`\u0007A new phase${clock}. What is it doing, by its display or its sound?`)
    this.talk.say(list.map((s, i) => `  ${String(i + 1).padStart(2)} ${words[s] ?? s}`).join('\n'))
    for (;;) {
      const text = await this.talk.ask(
        guess
          ? `Number (Enter for ${words[guess] ?? guess}, as on other LG models; ? if you can't tell): `
          : "Number (? if you can't tell): ",
        { do: 'phase', code, states: list, ...(guess ? { guess } : {}) },
      )
      if (!text.trim() && guess) return guess
      if (text.trim() === '?') return undefined
      const state = list[Number(text) - 1] ?? lookUp(text, Object.fromEntries(list.map((s) => [s, words[s] ?? s])))
      if (state) return state
    }
  }
}
