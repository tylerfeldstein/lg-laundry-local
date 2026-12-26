// The inference against someone at a simulated machine of every known model who gets things wrong, and against small records
// made for one question each. RATES=1 prints how often the first place is right, and SEEDS=1,2,3 plays more visits.
import { describe, expect, it } from 'vitest'
import { certainty, infer, readClock, splitTimes, usedBits } from '../src/decoding/infer.ts'
import { type FieldFile, knownModels, type ModelFile } from '../src/decoding/models.ts'
import type { Answer, Found, Heard, Value, What } from '../src/decoding/types.ts'
import { codes, get, put, Simulated } from './panel.ts'

const known = knownModels().filter((m) => m.fields.course)

function random(seed: number) {
  let a = seed * 7919 + 13
  return () => {
    a = (Math.imul(a, 1103515245) + 12345) & 0x7fffffff
    return a / 0x7fffffff
  }
}

/** What goes differently from how it should. */
type Slips = {
  share?: boolean
  timed?: boolean // the shared position has a time of its own
  untouched?: boolean
  wrong?: number
  misread?: boolean
  busy?: boolean
  twice?: boolean
  two?: boolean
  shuffled?: boolean
  noTimes?: boolean
  noCycle?: boolean
  drag?: boolean // temperature, spin and options change the time
  onlyCourse?: boolean // settings are named only as the course is turned
  doubled?: boolean // the first position has a second code
  noisy?: boolean // a byte that jumps about, and a clock that doesn't tick evenly
  asleep?: boolean // the course is 0 again after a while
  hidden?: boolean // the machine doesn't report the setting
  hints?: boolean
}

const CHOICES = [
  'wash_temperature',
  'spin',
  'soil',
  'rinse',
  'drying_mode',
  'detergent',
  'softener',
  'temperature_setting',
  'dry_level',
]

class Visit {
  heard: Heard[] = []
  answers: Answer[] = []
  slipped = new Set<number>()
  private n = 0
  readonly panel: Simulated
  readonly rnd: () => number
  readonly m: ModelFile
  readonly o: Slips
  constructor(m: ModelFile, seed: number, o: Slips) {
    this.m = m
    this.o = o
    this.panel = new Simulated(m, seed)
    this.rnd = random(seed)
  }
  async tick(times = 1) {
    for (let i = 0; i < times; i++) {
      if (this.o.noisy) {
        const [, , , jumps, clock] = Reflect.get(this.panel, 'spare') as number[]
        if (jumps !== undefined) this.panel.rec[jumps] = Math.floor(this.rnd() * 256)
        if (clock !== undefined)
          this.panel.rec[clock] = ((this.panel.rec[clock] ?? 0) + Math.floor(this.rnd() * 4)) & 255
      }
      await this.panel.settled()
      for (const { rec } of await this.panel.since()) this.hear(rec)
    }
  }
  hear(rec: number[]) {
    this.heard.push({ time: new Date(Date.UTC(2026, 0, 1) + this.n++ * 1000).toISOString(), rec })
  }
  say(key: string, value: Value) {
    const last = this.heard.at(-1) as Heard
    this.answers.push({ id: this.answers.length + 1, key, value, ...last })
  }
  mix<T>(list: T[]): T[] {
    return list
      .map((x) => [this.rnd(), x] as const)
      .sort((a, b) => a[0] - b[0])
      .map(([, x]) => x)
  }
  minutes = () => get(this.panel.rec, this.m.remaining)
  shift(by: number) {
    put(this.panel.rec, this.m.remaining, this.minutes() + by)
    if (this.m.total && get(this.panel.rec, this.m.total)) put(this.panel.rec, this.m.total, this.minutes())
  }

  async run() {
    const { panel, o, m } = this
    let dial: [number, string][] = panel.choices('course') as [number, string][]
    if (o.shuffled) dial = this.mix(dial)
    if (o.two) dial = dial.slice(0, 2)
    const wrong = new Set(this.mix(dial.map((_, i) => i)).slice(0, o.wrong ?? 0))
    const stops = [...dial, ...(o.two ? [] : [dial[0], dial[Math.floor(dial.length / 2)]])] as typeof dial
    if (o.untouched && dial[0]?.[0] !== 0) {
      panel.set('course', 0)
      const copy = (Reflect.get(panel, 'spare') as number[])[1]
      if (copy !== undefined) panel.rec[copy] = 0
      await this.tick()
      this.say('course', dial[0]?.[1] as string)
    }
    for (const [i, [code, name]] of stops.entries()) {
      panel.choose('course', code)
      if (m.fields.time_dry)
        for (const w of [m.fields.time_dry.when ?? []].flat())
          if (Number(w.is) !== code) panel.rec[m.fields.time_dry.at] = 0
      await this.tick(o.busy ? 1 + Math.floor(this.rnd() * 4) : 1)
      const slip = wrong.has(i)
      const other = this.mix(dial.filter((d) => d[1] !== name))[0]?.[1] ?? (name as string)
      if (slip) this.slipped.add(this.answers.length + 1)
      this.say('course', slip ? other : name)
      if (slip && o.twice) this.slipped.add(this.answers.length + 1)
      if (o.twice) this.say('course', slip ? other : name)
      if (!o.noTimes)
        this.say('remaining', this.minutes() + (o.misread && i % 5 === 3 ? 1 + Math.floor(this.rnd() * 30) : 0))
      if (o.onlyCourse)
        for (const key of CHOICES) {
          const f = m.fields[key]
          const v = f && codes(f).find(([c]) => c === get(panel.rec, f))?.[1]
          if (v) this.say(key, v)
        }
    }
    if (o.share) {
      panel.choose('course', stops[0]?.[0] as number)
      if (o.timed) this.shift(7)
      await this.tick()
      this.say('course', 'downloaded')
    }
    if (o.asleep) {
      panel.rec = panel.rec.map((x, i) =>
        i === m.fields.course?.at || i === (Reflect.get(panel, 'spare') as number[])[1] ? 0 : x,
      )
      await this.tick()
      this.say('course', stops[0]?.[1] as string)
    }
    if (o.doubled) {
      panel.choose('course', 0x7e)
      await this.tick()
      this.say('course', stops[0]?.[1] as string)
    }
    const here = stops[Math.floor(stops.length / 3)]?.[0] as number
    panel.choose('course', here)
    await this.tick()
    if (!o.onlyCourse)
      for (const key of CHOICES) {
        let list = panel.choices(key)
        if (o.shuffled) list = this.mix(list)
        if (o.two) list = list.slice(0, 2)
        if (list.length < 2) continue
        const bad = new Set(this.mix(list.map((_, i) => i)).slice(0, list.length > 3 ? (o.wrong ?? 0) : 0))
        for (const [i, [code, name]] of [...list, ...(o.two ? [] : list.slice(0, 1))].entries()) {
          panel.choose(key, code)
          if (o.drag) this.shift(20 + i * 9 - this.minutes())
          await this.tick(o.busy ? 3 : 1)
          const other = list[(i + 1) % list.length]?.[1] ?? name
          if (bad.has(i)) this.slipped.add(this.answers.length + 1)
          this.say(key, bad.has(i) ? other : name)
          if (bad.has(i) && o.twice) this.slipped.add(this.answers.length + 1)
          if (o.twice) this.say(key, bad.has(i) ? other : name)
        }
      }
    for (const [key, f] of Object.entries(m.fields)) {
      if (!f?.bit) continue
      const steps = o.two ? [false, true] : [false, true, false, true, false]
      for (const [i, on] of steps.entries()) {
        put(panel.rec, f, on !== !!f.inverted ? 1 : 0)
        if (o.drag && i) this.shift(on ? 13 : -13)
        await this.tick(o.busy ? 2 : 1)
        const slip = !!o.wrong && !o.two && i === 2
        if (slip) this.slipped.add(this.answers.length + 1)
        this.say(key, slip ? !on : on)
        if (slip && o.twice) this.slipped.add(this.answers.length + 1)
        if (o.twice) this.say(key, slip ? !on : on)
      }
    }
    if (o.noCycle) return
    // One cycle, with its states.
    this.say('state', 'idle')
    const ask = (d: 'start' | 'pause' | 'off') => panel.ask('', { do: d })
    const state = () => String(codes(m.state).find(([c]) => c === panel.rec[m.state.at])?.[1])
    await ask('start')
    await this.tick()
    this.say('state', state())
    await ask('pause')
    await this.tick()
    if ((o.wrong ?? 0) > 1) this.slipped.add(this.answers.length + 1)
    this.say('state', (o.wrong ?? 0) > 1 ? 'washing' : 'paused')
    await ask('start')
    await this.tick()
    let before = state()
    this.say('state', before)
    for (let i = 0; i < 40 && before !== 'done'; i++) {
      await panel.wait()
      for (const { rec } of await panel.since()) this.hear(rec)
      if (state() !== before) {
        before = state()
        this.say('state', before)
      }
    }
    await ask('off')
    await this.tick()
    this.say('state', 'off')
  }

  /** What the machine could send later: everything set to anything. */
  later(seed: number): number[][] {
    const rnd = random(seed + 99)
    const p = new Simulated(this.m, seed)
    p.rec = [...(this.heard.at(-1) as Heard).rec]
    return Array.from({ length: 150 }, () => {
      const any = <T>(l: T[]) => l[Math.floor(rnd() * l.length)] as T
      p.choose('course', any(p.choices('course'))[0])
      for (const [key, f] of Object.entries(this.m.fields)) {
        if (!f || key === 'course') continue
        if (f.bit) put(p.rec, f, rnd() < 0.5 ? 1 : 0)
        else if (p.choices(key).length > 1 && !f.when) put(p.rec, f, any(p.choices(key))[0])
      }
      const t = Math.floor(rnd() * 230)
      put(p.rec, this.m.remaining, t)
      if (this.m.total) put(p.rec, this.m.total, t + Math.floor(rnd() * 20))
      p.code(any(codes(this.m.state))[1] as string)
      return [...p.rec]
    })
  }
}

const reads = (what: What, f: FieldFile, rec: number[]): Value => {
  if (what === 'time') return readClock(rec, { at: f.at, as: (f.as ?? 'number') as 'h:m' })
  if (what === 'switch') return (f.not === undefined ? get(rec, f) === 1 : rec[f.at] !== f.not) !== !!f.inverted
  return get(rec, f)
}
/** The same place, or one that always says the same. */
function right(what: What, mine: FieldFile, truth: FieldFile, recs: number[][]): boolean {
  if (what === 'time' || what === 'switch') return recs.every((r) => reads(what, mine, r) === reads(what, truth, r))
  const there = new Map<Value, Value>()
  const back = new Map<Value, Value>()
  return recs.every((r) => {
    const [a, b] = [reads(what, mine, r), reads(what, truth, r)]
    if (!there.has(a)) there.set(a, b)
    if (!back.has(b)) back.set(b, a)
    return there.get(a) === b && back.get(b) === a
  })
}

type Line = {
  key: string
  what: What
  ok: boolean
  sure: string
  found: Found[]
  truth: FieldFile
  model: string
  v: Visit
  seed: number
}
async function decode(m: ModelFile, seed: number, o: Slips): Promise<Line[]> {
  const v = new Visit(m, seed, o)
  await v.run()
  const out: Line[] = []
  const recs = [...v.heard.map((h) => h.rec), ...v.later(seed)]
  const taken = new Map<number, number>()
  const take = (f: FieldFile) => {
    for (const b of bytes(f))
      taken.set(b, (taken.get(b) ?? 0) | (bytes(f).length > 1 ? 255 : Number(f.mask ?? f.bit ?? 255)))
  }
  let dial: Set<number> | undefined
  const hintsOf = (key: string) =>
    o.hints
      ? known
          .filter((k) => k !== m && k.kind === m.kind)
          .flatMap((k) => (key === 'remaining' ? k.remaining : key === 'state' ? k.state : k.fields[key]) ?? [])
      : []
  const bytes = (f: FieldFile) => (f.as && f.as !== 'number' ? [f.at, f.at + 1] : [f.at])
  const order = ['remaining', 'state', 'course', ...new Set(v.answers.map((a) => a.key))]
  for (const key of new Set(order)) {
    const answers = v.answers.filter((a) => a.key === key)
    if (!answers.length) continue
    const truth = key === 'remaining' ? m.remaining : key === 'state' ? m.state : (m.fields[key] as FieldFile)
    const what: What = key === 'remaining' ? 'time' : key === 'state' ? 'state' : truth.bit ? 'switch' : 'choice'
    let heard = v.heard
    let mine = answers
    if (o.hidden && what !== 'time' && what !== 'state' && key !== 'course') {
      const blank = (rec: number[]) => rec.map((x, i) => (i === truth.at ? 0 : x))
      heard = heard.map((h) => ({ ...h, rec: blank(h.rec) }))
      mine = mine.map((a) => ({ ...a, rec: blank(a.rec) }))
    }
    const found = infer({
      what,
      key,
      answers: mine,
      heard,
      taken,
      hints: hintsOf(key),
      ...(dial && key !== 'course' ? { dial } : {}),
    })
    const sure = certainty(found, mine.length)
    const f = found[0]?.field
    out.push({
      key,
      what,
      ok: !!f && !(o.hidden && what !== 'time' && what !== 'state' && key !== 'course') && right(what, f, truth, recs),
      sure,
      found,
      truth,
      model: m.models[0] as string,
      v,
      seed,
    })
    const clear = sure === 'sure' || sure === 'likely'
    if (f && (sure === 'sure' || (key === 'remaining' && clear))) take(f)
    if (key === 'remaining') {
      const { total } = splitTimes(found, heard)
      if (total) take(total)
    }
    if (key === 'course' && f && clear) dial = new Set(bytes(f))
  }
  return out
}

const CASES: Record<string, Slips> = {
  clean: {},
  hints: { hints: true },
  share: { share: true },
  'share, own time': { share: true, timed: true },
  untouched: { untouched: true },
  'wrong 1': { wrong: 1 },
  'wrong 2': { wrong: 2 },
  misread: { misread: true },
  busy: { busy: true },
  twice: { twice: true },
  two: { two: true },
  shuffled: { shuffled: true },
  noTimes: { noTimes: true },
  'share,noTimes': { share: true, timed: true, noTimes: true },
  noCycle: { noCycle: true },
  'share, noTimes, noCycle': { share: true, timed: true, noTimes: true, noCycle: true },
  'dial only': { noTimes: true, noCycle: true },
  drag: { drag: true },
  'drag,noTimes': { drag: true, noTimes: true },
  onlyCourse: { onlyCourse: true },
  hidden: { hidden: true },
  'hidden, drag': { hidden: true, drag: true },
  'hidden, drag, noTimes': { hidden: true, drag: true, noTimes: true },
  doubled: { doubled: true },
  noisy: { noisy: true },
  asleep: { asleep: true },
  'noisy, wrong 2': { noisy: true, wrong: 2, busy: true, drag: true },
  'noisy dial only': { noisy: true, wrong: 1, noTimes: true, noCycle: true, share: true, timed: true },
  all: {
    share: true,
    untouched: true,
    wrong: 2,
    misread: true,
    busy: true,
    twice: true,
    shuffled: true,
    drag: true,
    noisy: true,
    doubled: true,
    asleep: true,
  },
}

const percent = (n: number, of: number) => (of ? Math.round((1000 * n) / of) / 10 : 100)

// How often the first place is right, at least, in percent: [time, state, course, choices, options].
const FLOOR: Record<string, [number, number, number, number, number]> = {
  clean: [100, 100, 100, 100, 100],
  hints: [100, 100, 100, 100, 100],
  share: [100, 100, 100, 100, 100],
  'share, own time': [100, 100, 100, 100, 100],
  untouched: [100, 100, 100, 100, 100],
  asleep: [100, 100, 100, 100, 100],
  doubled: [100, 100, 100, 100, 100],
  'wrong 1': [100, 100, 96, 95, 100], // one model of 31 is below 97
  'wrong 2': [100, 100, 95, 90, 100],
  misread: [100, 100, 100, 100, 100],
  busy: [100, 100, 100, 100, 100],
  noisy: [100, 100, 100, 100, 99],
  twice: [100, 100, 100, 100, 100],
  two: [100, 100, 65, 100, 99],
  shuffled: [100, 100, 100, 100, 100],
  drag: [100, 100, 100, 100, 100],
  noTimes: [100, 100, 100, 100, 100],
  noCycle: [100, 100, 100, 100, 100],
  'dial only': [100, 100, 85, 100, 100],
  all: [100, 100, 70, 85, 60],
}
// How often at most the first place is wrong and called likely, in percent. The rest is with several slips at once.
const MISLED: Record<string, number> = { all: 15, 'noisy dial only': 15, 'wrong 2': 5, 'noisy, wrong 2': 5 }
const GROUPS: [string, (l: Line) => boolean][] = [
  ['time', (l) => l.what === 'time'],
  ['state', (l) => l.what === 'state'],
  ['course', (l) => l.key === 'course'],
  ['choices', (l) => l.what === 'choice' && l.key !== 'course'],
  ['options', (l) => l.what === 'switch'],
]
// Visits that once led to a wrong place that was called sure, or to a temperature and a spin that were taken for a time.
const ONCE_WRONG: Record<string, number[]> = { all: [15, 34], shuffled: [71, 73] }
const seeds = (process.env.SEEDS ?? '1,2').split(',').map(Number)

describe('every known model, with an answer that is wrong here and there', () => {
  for (const [name, slips] of Object.entries(CASES))
    it(name, { timeout: 60000 }, async () => {
      const lines: Line[] = []
      for (const m of known)
        for (const seed of [...seeds, ...(ONCE_WRONG[name] ?? [])]) lines.push(...(await decode(m, seed, slips)))
      // This matters more than finding everything.
      const wrong = lines.filter((l) => l.sure === 'sure' && !l.ok)
      expect(wrong.map((l) => `${l.model} ${l.seed} ${l.key} ${JSON.stringify(l.found[0]?.field)}`)).toEqual([])
      const rates = GROUPS.map(([group, test]) => {
        const all = lines.filter(test)
        const count = (check: (l: Line) => boolean) => percent(all.filter(check).length, all.length)
        return {
          group,
          all: all.length,
          right: count((l) => l.ok),
          sure: count((l) => l.sure === 'sure'),
          likely: count((l) => l.sure === 'likely'),
          misled: count((l) => l.sure === 'likely' && !l.ok),
        }
      })
      const flagged = lines
        .filter((l) => l.ok && l.what !== 'time')
        .map((l) => ({
          l,
          said: new Set(l.v.answers.filter((a) => a.key === l.key && l.v.slipped.has(a.id)).map((a) => a.id)),
          against: l.found[0]?.against ?? [],
        }))
      const slipsMade = flagged.reduce((n, f) => n + f.said.size, 0)
      const caught = flagged.reduce((n, f) => n + f.against.filter((id) => f.said.has(id)).length, 0)
      const falsely = flagged.reduce((n, f) => n + f.against.filter((id) => !f.said.has(id)).length, 0)
      const right = flagged.reduce((n, f) => n + f.l.v.answers.filter((a) => a.key === f.l.key).length - f.said.size, 0)
      if (process.env.RATES)
        console.log(
          name.padEnd(26),
          rates
            .map((r) => `${r.group} ${r.right} (sure ${r.sure}, likely ${r.likely}, misled ${r.misled}, n ${r.all})`)
            .join(' | '),
          `caught ${caught}/${slipsMade} falsely ${falsely}/${right}`,
        )
      for (const r of rates) if (r.all) expect(r.misled, `${r.group}, likely`).toBeLessThanOrEqual(MISLED[name] ?? 1)
      const floor = FLOOR[name]
      if (floor) for (const [i, r] of rates.entries()) expect(r.right, r.group).toBeGreaterThanOrEqual(floor[i] ?? 0)
    })
})

describe('one question at a time', () => {
  const whole = (...bytes: number[]) => new Map(bytes.map((at) => [at, 255]))
  /** Answers with their records, in this order, and what else the machine sent. */
  const ask = (
    what: What,
    said: [Value, ...number[]][],
    o: {
      key?: string
      taken?: number[] | Map<number, number>
      dial?: number[]
      hints?: FieldFile[]
      after?: number[][]
    } = {},
  ) => {
    const key = o.key ?? 'course'
    const time = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 1000).toISOString()
    const answers: Answer[] = said.map(([value, ...rec], i) => ({ id: i + 1, key, value, rec, time: time(i) }))
    const heard = [...answers.map((a) => a.rec), ...(o.after ?? [])].map((rec, i) => ({ rec, time: time(i) }))
    const found = infer({
      what,
      key,
      answers,
      heard,
      taken: o.taken instanceof Map ? o.taken : whole(...(o.taken ?? [])),
      hints: o.hints ?? [],
      ...(o.dial ? { dial: new Set(o.dial) } : {}),
    })
    return { found, best: found[0] as Found, sure: certainty(found, answers.length), answers, heard }
  }
  // A dial with eight courses. Byte 1 is the course, 0 is a state that never changes, 2 is what is taken already.
  const CODES = [0x05, 0x0d, 0x16, 0x23, 0x2e, 0x30, 0x4a, 0x55]
  const NAMES = ['normal', 'heavy_duty', 'towels', 'bedding', 'delicates', 'sanitary', 'speed_wash', 'rinse_spin']
  const dial = NAMES.map((n, i) => [n, 1, CODES[i], 40 + 7 * i] as [string, ...number[]])
  const first = dial[0] as [string, ...number[]]
  const known = { taken: [0, 2] }

  it('finds the course by going round once and back to the first', () => {
    const { best, sure } = ask('choice', [...dial, first], known)
    expect(sure).toBe('sure')
    expect(best.field).toEqual({
      at: 1,
      values: Object.fromEntries(CODES.map((c, i) => [`0x${c.toString(16).toUpperCase().padStart(2, '0')}`, NAMES[i]])),
    })
    expect(best).toMatchObject({ fits: 9, against: [], shared: [] })
  })

  it('takes two positions with one code for what they are', () => {
    const { best, sure } = ask('choice', [...dial, first, ['downloaded', 1, 0x05, 47]], known)
    expect(sure).toBe('sure')
    expect(best.shared).toEqual([['normal', 'downloaded']])
    expect(best.against).toEqual([])
    expect(best.field.values?.['0x05']).toBe('normal')
  })

  it('does not take 0 before the dial was touched for a second code', () => {
    const { best, sure } = ask('choice', [['normal', 1, 0, 40], ...dial, first], known)
    expect(sure).toBe('sure')
    expect(best.field.values).not.toHaveProperty('0x00')
    expect(best).toMatchObject({ fits: 10, against: [] })
  })

  it('keeps a course whose code really is 0', () => {
    const zero = dial.map(([n, ...rec], i) => [n, ...(i ? rec : [1, 0, 40])] as [string, ...number[]])
    const { best } = ask('choice', [...zero, zero[0] as [string, ...number[]]], known)
    expect(best.field.values?.['0x00']).toBe('normal')
  })

  it('gives one course two codes', () => {
    const { best, sure } = ask(
      'choice',
      [...dial, first, ['heavy_duty', 1, 0x24, 50], ['heavy_duty', 1, 0x0d, 47]],
      known,
    )
    expect(sure).toBe('sure')
    expect(best.field.values).toMatchObject({ '0x0D': 'heavy_duty', '0x24': 'heavy_duty' })
    expect(best.against).toEqual([])
  })

  it('points out the one name that is wrong', () => {
    const { best, sure } = ask('choice', [...dial, first, ['bedding', 1, 0x16, 54], ['towels', 1, 0x16, 54]], known)
    expect(sure).toBe('sure')
    expect(best.against).toEqual([10])
    expect(best.field.values?.['0x16']).toBe('towels')
  })

  it('says open while the time has not been found and explains the courses as well', () => {
    const { found, sure } = ask('choice', [...dial, first], { taken: [0] })
    expect(sure).toBe('open')
    expect(found.map((f) => f.field.at)).toEqual([1, 2])
  })

  // Byte 1 is the course and byte 2 comes along with it.
  const together: [string, ...number[]][] = [
    ['cold', 1, 0x05, 1],
    ['warm', 1, 0x16, 2],
    ['hot', 1, 0x23, 3],
    ['cold', 1, 0x05, 1],
    ['hot', 1, 0x23, 3],
    ['warm', 1, 0x16, 2],
    ['cold', 1, 0x05, 1],
  ]
  it('leaves a setting open that only changed with the course', () => {
    const about = { key: 'wash_temperature', taken: [0, 1], dial: [1] }
    expect(ask('choice', together, about).sure).toBe('open')
    // Without the course's place, two settings that go together can't be told apart either.
    expect(ask('choice', together, { key: 'wash_temperature' }).sure).toBe('open')
    const alone = [...together, ['hot', 1, 0x05, 3], ['warm', 1, 0x05, 2], ['cold', 1, 0x05, 1]] as typeof together
    expect(ask('choice', alone, about).sure).toBe('sure')
    expect(ask('choice', alone, about).best.field.at).toBe(2)
  })

  it('takes a dial for one whose codes go up by one at each turn, unless they go on by themselves', () => {
    const names = ['Normal', 'Heavy Duty', 'Bulky', 'Sanitary', 'Baby Wear', 'Allergiene', 'Tub Clean', 'Delicates']
    const rec = (i: number, own = 0) => [1, 0, (i * 37) % 60, 5, i + 1 + own, 9]
    const once: Heard[] = names.map((_, i) => ({ time: `${i}`, rec: rec(i) }))
    const about = (heard: Heard[]) => ({
      what: 'choice' as What,
      key: 'course',
      answers: names.map((value, i): Answer => ({ id: i, time: `${i}`, key: 'course', value, rec: rec(i) })),
      heard,
      taken: whole(1, 2),
      hints: [],
    })
    expect(infer(about(once))[0]?.field.at).toBe(4)
    const goesOn = Array.from({ length: 40 }, (_, i): Heard => ({ time: `${i}`, rec: rec(0, i) }))
    expect(certainty(infer(about(goesOn)), names.length)).not.toBe('sure')
  })
  it('does not take a counter or the previous state for a setting', () => {
    const on = (i: number) => i % 2 === 1
    const counted = [0, 1, 0, 1, 0, 1, 0].map((_, i) => [on(i), i, on(i) ? 8 : 0] as [boolean, ...number[]])
    expect(ask('switch', counted, { key: 'steam' }).best.field).toEqual({ at: 1, bit: '0x08' })
    const states: [string, ...number[]][] = [
      ['idle', 5, 0],
      ['washing', 23, 5],
      ['paused', 6, 23],
      ['washing', 23, 6],
      ['rinsing', 30, 23],
      ['spinning', 40, 30],
      ['done', 60, 40],
    ]
    expect(ask('state', states, { key: 'state' })).toMatchObject({ sure: 'sure', best: { field: { at: 0 } } })
  })

  it('finds an option that is a loudness, not a bit', () => {
    const { best } = ask(
      'switch',
      [
        [false, 0],
        [true, 3],
        [false, 0],
        [true, 4],
        [false, 0],
      ],
      { key: 'signal' },
    )
    expect(best.field).toEqual({ at: 0, not: 0 })
  })

  it('reads a number that is its own code without a table', () => {
    const { best } = ask(
      'number',
      [
        [0, 9, 0],
        [1, 9, 1],
        [2, 9, 2],
        [3, 9, 3],
        [0, 9, 0],
      ],
      { key: 'extra_rinse' },
    )
    expect(best.field).toEqual({ at: 1, as: 'number' })
  })

  const times: [number, ...number[]][] = [
    [65, 0, 1, 5, 1, 5],
    [41, 0, 0, 41, 0, 41],
    [130, 0, 2, 10, 2, 10],
    [90, 0, 1, 30, 1, 30],
    [15, 0, 0, 15, 0, 15],
  ]
  it('forgives one misread time in five', () => {
    const { best } = ask('time', times.map((t, i) => (i === 3 ? [36, ...t.slice(1)] : t)) as typeof times, {
      key: 'remaining',
    })
    expect(best).toMatchObject({ field: { at: 1, as: 'h:m' }, fits: 4, against: [4] })
  })

  it('knows the time left from the length of the cycle once one runs', () => {
    const before = ask('time', times, { key: 'remaining' })
    expect(before.sure).not.toBe('sure')
    expect(splitTimes(before.found, before.heard)).toEqual({
      remaining: { at: 1, as: 'h:m' },
      total: { at: 3, as: 'h:m' },
    })
    // Here it is the other way round.
    const after = [60, 58, 55, 50, 44, 40].map((m) => [1, 1, 0, Math.floor(m / 60), m % 60])
    const cycle = ask('time', times, { key: 'remaining', after })
    expect(cycle.sure).toBe('sure')
    expect(cycle.best.field).toEqual({ at: 3, as: 'h:m' })
    expect(splitTimes(cycle.found, cycle.heard)).toEqual({
      remaining: { at: 3, as: 'h:m' },
      total: { at: 1, as: 'h:m' },
    })
  })

  it('is not sure of the order of two bytes before a time over 255 minutes', () => {
    const short = ask(
      'time',
      [
        [65, 0, 65, 0],
        [90, 0, 90, 0],
        [120, 0, 120, 0],
      ],
      { key: 'delay_wash' },
    )
    expect(short.sure).toBe('likely')
    const long = ask(
      'time',
      [
        [65, 0, 65, 0],
        [90, 0, 90, 0],
        [300, 0, 44, 1],
      ],
      { key: 'delay_wash' },
    )
    expect(long).toMatchObject({ sure: 'sure', best: { field: { at: 1, as: 'le16' } } })
  })

  it('lets a related model settle a tie, but not outvote the answers', () => {
    const twins = dial.map(([n, state, code]) => [n, state, code, (code as number) + 1] as [string, ...number[]])
    const all = [...twins, twins[0] as [string, ...number[]]]
    expect(ask('choice', all).best.field.at).toBe(1)
    const tied = ask('choice', all, { hints: [{ at: 2 }] })
    expect(tied.best.field.at).toBe(2)
    expect(tied.sure).toBe('open')
    expect(ask('choice', [...dial, first], { ...known, hints: [{ at: 0 }] }).best.field.at).toBe(1)
    // One answer tells nothing, so the place is that of the related model, and only a guess.
    const one = ask('choice', [first], { hints: [{ at: 1, values: { '0x05': 'cotton' } }] })
    expect(one).toMatchObject({ sure: 'open', best: { field: { at: 1, values: { '0x05': 'normal' } } } })
  })

  it('does not depend on the order in which the answers are kept', () => {
    const { answers, heard, best } = ask('choice', [...dial, first, ['downloaded', 1, 0x05, 47]], known)
    const again = infer({
      what: 'choice',
      key: 'course',
      answers: answers.toReversed(),
      heard,
      taken: whole(0, 2),
      hints: [],
    })
    expect(again[0]).toEqual(best)
  })

  it('counts an answer about a record of another length as one that does not fit', () => {
    const { best } = ask('choice', [...dial, first, ['towels', 1, 2, 3, 4, 5, 6]], known)
    expect(best.field.at).toBe(1)
    expect(best.against).toEqual([10])
  })

  it('has nothing to say without answers, or when nothing fits', () => {
    expect(infer({ what: 'choice', key: 'course', answers: [], heard: [], taken: new Map(), hints: [] })).toEqual([])
    expect(certainty([], 0)).toBe('open')
    expect(
      ask(
        'switch',
        [
          [false, 7],
          [true, 7],
          [false, 7],
        ],
        { key: 'steam' },
      ).sure,
    ).toBe('none')
    expect(splitTimes([], [])).toEqual({})
  })

  describe('with two settings in one byte', () => {
    const temperatures = ['cold', 'warm', 'hot', 'extra_hot']
    const spins = ['none', 'low', 'medium', 'high']
    // Byte 1 has the temperature in its low half and the spin in the high one. Byte 2 is the course, with a spin and a
    // temperature of its own.
    const said = (courses: number) => {
      const temperature: [string, ...number[]][] = []
      const spin: typeof temperature = []
      for (let c = 0; c < courses; c++) {
        const rec = (t: number, s: number) => [5, ((s + 1) << 4) | (t + 1), CODES[c] as number]
        const [mine, its] = [(c * 3 + 1) % 4, (c * 5 + 2) % 4]
        for (const [t, name] of temperatures.entries()) temperature.push([name, ...rec(t, its)])
        for (const [s, name] of spins.entries()) spin.push([name, ...rec(mine, s)])
      }
      return { temperature, spin }
    }

    it('finds both, and the first leaves the second its bits, however much is said', () => {
      for (const courses of [4, 6, 8]) {
        const { temperature, spin } = said(courses)
        const first = ask('choice', temperature, { key: 'wash_temperature', dial: [2], taken: [0] })
        expect(first).toMatchObject({ sure: 'sure', best: { field: { at: 1, mask: '0x0F' }, against: [] } })
        const second = ask('choice', spin, { key: 'spin', dial: [2], taken: new Map([[1, 0x0f]]) })
        expect(second).toMatchObject({ sure: 'sure', best: { field: { at: 1, mask: '0xF0' }, against: [] } })
      }
    })

    it('never uses bits that are taken, and a time needs whole bytes', () => {
      const bits = (f: Found) => Number(f.field.mask ?? f.field.bit ?? 0xff)
      const { spin } = said(4)
      for (const f of ask('choice', spin, { key: 'spin', taken: new Map([[1, 0x30]]) }).found)
        if (f.field.at === 1) expect(bits(f) & 0x30).toBe(0)
      const on: [boolean, number][] = [false, true, false, true, false].map((x) => [x, x ? 0x05 : 0x04])
      expect(ask('switch', on, { key: 'steam', taken: new Map([[0, 0x04]]) }).best.field).toEqual({
        at: 0,
        bit: '0x01',
      })
      expect(ask('switch', on, { key: 'steam', taken: new Map([[0, 0x01]]) }).found).toEqual([])
      const time: [number, ...number[]][] = [41, 55, 32, 18].map((t) => [t, t])
      expect(ask('time', time, { key: 'delay_wash' }).best.field).toEqual({ at: 0 })
      expect(ask('time', time, { key: 'delay_wash', taken: new Map([[0, 0x80]]) }).found).toEqual([])
    })

    it('isn’t sure of a whole byte in which some of the bits say the same with fewer codes', () => {
      const once: [string, ...number[]][] = [
        ['cold', 5, 0x11],
        ['warm', 5, 0x12],
        ['hot', 5, 0x13],
      ]
      const later: typeof once = [
        ['cold', 5, 0x21],
        ['warm', 5, 0x42],
      ]
      const said = [...once, ...once, ...once, ...later, ...later]
      // Otherwise the setting in the high half could never be found.
      expect(ask('choice', said, { key: 'wash_temperature', taken: [0] }).sure).toBe('likely')
      expect(ask('choice', [...once, ...once, ...once], { key: 'wash_temperature', taken: [0] }).sure).toBe('sure')
    })

    it('knows which bits a setting is told by, when the other one was the same all the time', () => {
      const values = { '0x41': 'cold', '0x42': 'warm', '0x43': 'hot', '0x44': 'extra_hot' }
      expect(usedBits({ at: 1, values })).toBe(0x07)
      expect(usedBits({ at: 1, mask: '0x0F', values: { '0x01': 'cold', '0x02': 'warm' } })).toBe(0x0f)
      expect(usedBits({ at: 1, bit: '0x04' })).toBe(0x04)
      // Nothing can be said about these.
      expect(usedBits({ at: 1, values: { '0x41': 'cold' } })).toBe(0xff)
      expect(usedBits({ at: 1, not: 0 })).toBe(0xff)
    })

    it('finds a temperature in the byte of the course', () => {
      const all: [string, ...number[]][] = []
      for (let round = 0; round < 3; round++)
        for (let c = 1; c <= 10; c++)
          for (const [t, name] of temperatures.entries()) all.push([name, 5, (c << 4) | (t + 1)])
      for (const n of [40, 80, 120]) {
        const { best, sure } = ask('choice', all.slice(0, n), { key: 'wash_temperature', dial: [1] })
        expect(best.field).toMatchObject({ at: 1, mask: '0x0F' })
        expect(sure).toBe('likely')
      }
    })
  })

  describe('when the dial is turned without a word', () => {
    // Byte 1 is the course. Byte 2 is something that comes with it and is the same for two of them.
    const rec = (i: number) => [5, CODES[i] as number, [40, 47, 54, 40, 61, 47, 68, 75][i] as number]
    const looked = (before: number, after: number, other: (i: number, n: number) => number[] = rec) => {
      const all = [...Array(before).keys(), ...Array(5).keys(), ...Array(after).keys()].map((n) => n % 5)
      const heard: Heard[] = all.map((i, n) => ({ time: String(n).padStart(3, '0'), rec: other(i, n) }))
      const answers = NAMES.slice(0, 5).map(
        (value, i): Answer => ({ id: i, key: 'course', value, ...(heard[before + i] as Heard) }),
      )
      const found = infer({ what: 'choice', key: 'course', answers, heard, taken: whole(0), hints: [] })
      return { at: found[0]?.field.at, sure: certainty(found, answers.length) }
    }
    it('still finds the course', () => {
      const told = looked(0, 0)
      expect(told.at).toBe(1)
      expect(['sure', 'likely']).toContain(told.sure)
      for (const [before, after] of [
        [32, 0],
        [0, 40],
        [48, 48],
      ] as const)
        expect(looked(before, after)).toEqual(told)
    })
    it('still doesn’t take a sensor for the course', () => {
      const sensor = (i: number, n: number) => [5, rec(i)[2] as number, (n * 89 + 7) & 255]
      expect(looked(40, 40, sensor)).not.toMatchObject({ at: 2, sure: 'sure' })
      expect(looked(40, 40, sensor)).not.toMatchObject({ at: 2, sure: 'likely' })
    })
  })

  it('leaves it open when the spin fits as well and the course is what the spin was before', () => {
    // The dial has four courses with the codes 1 to 4, and the spin that comes with them is the next number.
    const turn = [0, 1, 2, 3, 0].map((i) => [NAMES[i], 9, ((i + 1) % 4) + 1, i + 1] as [string, ...number[]])
    const { found, sure } = ask('choice', turn, { taken: [0] })
    expect(found.slice(0, 2).map((f) => f.field.at)).toEqual([1, 2])
    expect(found[0]?.score).toBeCloseTo(found[1]?.score ?? 0)
    expect(sure).toBe('open')
  })

  it('is never sure of the course on a dial with a few positions, where a wrong name can make the spin fit', () => {
    // Byte 1 is the spin. The second name should have been another one, and then the spin wouldn't have fitted.
    const said: [string, ...number[]][] = [
      ['normal', 9, 1],
      ['towels', 9, 4],
      ['delicates', 9, 2],
      ['towels', 9, 4],
      ['normal', 9, 1],
    ]
    const few = ask('choice', [...said, ...said.slice(1)], { taken: [0] })
    expect(few).toMatchObject({ sure: 'likely', best: { field: { at: 1 } } })
    expect(ask('choice', [...said, ...said.slice(1)], { key: 'spin', taken: [0] }).sure).toBe('sure')
  })

  it('leaves the course open if it may be the minutes of a time that nobody has named', () => {
    // Two positions share a code, but have times of their own.
    const all = dial.map(([n, state, code, time]) => [n, state, code, Math.floor((time ?? 0) / 60), (time ?? 0) % 60])
    const said = [...all, all[0], ['downloaded', 1, 0x05, 0, 33]] as [string, ...number[]][]
    const { best, sure } = ask('choice', said)
    expect(best.field.at === 1 || sure === 'open').toBe(true)
    // Once the time is known, there is no question.
    expect(ask('choice', said, { taken: [0, 2, 3] })).toMatchObject({ sure: 'sure', best: { field: { at: 1 } } })
  })

  it('isn’t decided by how a score was rounded', () => {
    const at = (bits: number) => ({ field: { at: 1 }, score: bits / (bits + 4), fits: 9, against: [], shared: [] })
    for (const bits of [1.3, 2.9, 4.9, 6.1, 7.7, 12.3]) expect(certainty([at(bits + 1), at(bits)], 9)).toBe('likely')
  })

  describe('in the first minutes of a cycle', () => {
    const start = (o: { swapped?: boolean; before?: number[][] } = {}) => {
      const rec = (left: number, total: number) => {
        const [a, b] = o.swapped ? [total, left] : [left, total]
        return [1, Math.floor(a / 60), a % 60, Math.floor(b / 60), b % 60]
      }
      const said = [65, 41, 130, 90, 200].map((t) => [t, ...rec(t, t)] as [number, ...number[]])
      return (...left: number[]) => {
        const { found, heard, sure } = ask('time', said, { key: 'remaining', after: left.map((l) => rec(l, 200)) })
        return { ...splitTimes(found, heard), sure }
      }
    }
    const [one, two] = [
      { at: 1, as: 'h:m' },
      { at: 3, as: 'h:m' },
    ] as const
    it('keeps the length of the cycle, and doesn’t mix it up with the time left', () => {
      const now = start()
      for (const left of [[], [200], [200, 199], [200, 199, 198], [200, 199, 198, 197], [36]])
        expect(now(...left)).toMatchObject({ remaining: one, total: two })
      const other = start({ swapped: true })
      for (const left of [[199], [200, 199], [200, 199, 198], [36]])
        expect(other(...left)).toMatchObject({ remaining: two, total: one })
    })
    it('is not sure before it has run for a while', () => {
      expect(start()(200, 199).sure).not.toBe('sure')
      expect(start()(200, 199, 198, 197).sure).toBe('sure')
    })
    it('isn’t misled by a dial on which the times fall', () => {
      const rec = (t: number) => [1, Math.floor(t / 60), t % 60, Math.floor(t / 60), t % 60]
      const said = [130, 65, 55, 48, 41].map((t) => [t, ...rec(t)] as [number, ...number[]])
      const { found, heard } = ask('time', said, { key: 'remaining' })
      expect(splitTimes(found, heard)).toEqual({ remaining: one, total: two })
    })
  })

  it('doesn’t take two settings that happen to look like the time left for the length of the cycle', () => {
    // Bytes 3 and 4 are a spin and a temperature that were set before the start. 1:04 comes by in the middle.
    const said = [65, 41, 130, 90].map((t, i) => [t, 1, Math.floor(t / 60), t % 60, 2, i] as [number, ...number[]])
    const after = Array.from({ length: 30 }, (_, i) => 90 - 3 * i).map((t) => [2, Math.floor(t / 60), t % 60, 1, 3])
    const { found, heard } = ask('time', said, { key: 'remaining', after })
    expect(splitTimes(found, heard)).toEqual({ remaining: { at: 1, as: 'h:m' } })
    // One that is filled in at the start is the length.
    const filled = after.map(([state, a, b]) => [state as number, a as number, b as number, 1, 30])
    const cycle = ask('time', said, { key: 'remaining', after: filled })
    expect(splitTimes(cycle.found, cycle.heard).total).toEqual({ at: 3, as: 'h:m' })
  })
})
