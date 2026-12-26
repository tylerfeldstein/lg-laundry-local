// The workbench: what follows from the files, from what someone says at the machine, and from what they take back.
import { describe, expect, it } from 'vitest'
import type { Own } from '../src/decoding/codes.ts'
import { type FieldFile, hex, knownModels, type ModelFile, modelFile, whole } from '../src/decoding/models.ts'
import type { Heard, Value } from '../src/decoding/types.ts'
import { type Base, fromSession, type Inference, restore, type Stored, Workbench } from '../src/decoding/workbench.ts'
import { get, put, Simulated, words } from './panel.ts'

const DRYER = 'UDV_TI4441_US'
const known = knownModels()
const dryer = known.find((m) => m.models[0] === DRYER) as ModelFile
const listed = { ...(modelFile(DRYER) as Omit<Base, 'stateOnly'>), stateOnly: false }
const TODAY = '2026-01-01'
const at = (key: string) => (dryer.fields[key] as FieldFile).at

type Start = {
  file?: ModelFile
  model?: string
  base?: Base | null
  own?: Own | null
  kept?: Stored | null
  known?: ModelFile[]
}
/** Someone at a machine, with a clock of its own: every change comes ten seconds after the one before. */
function sit({ file = dryer, model = DRYER, base = listed, own = null, kept = null, known: all = known }: Start = {}) {
  const panel = new Simulated(file, 7)
  const bench = new Workbench({ model, kind: file.kind, base, own, known: all, names: words, kept })
  let now = Date.parse('2026-01-01T10:00:00Z')
  const hear = (after = 10_000, rec = panel.rec) => {
    now += after
    bench.hear([{ time: new Date(now).toISOString(), rec: [...rec] }])
  }
  hear()
  const set = (key: string, code: number, after?: number) => {
    if (key === 'course') panel.choose(key, code)
    else panel.set(key, code)
    hear(after)
  }
  const setting = (key: string) => {
    const found = bench.view().settings.find((s) => s.key === key)
    if (!found) throw new Error(`${key} isn’t there`)
    return found
  }
  const code = (key: string, c: number) => setting(key).codes.find((x) => x.code === hex(c))
  return { panel, bench, hear, set, setting, code }
}
const nameless = { model: 'NEW', base: null }
const label = (key: string, value: string | number) => words.sensor[key]?.state?.[String(value)] ?? String(value)

/** Turns the dial once around and names every course, with its time, then the first two again, on an idle machine. */
function round(s: ReturnType<typeof sit>) {
  s.bench.answer('state', 'idle')
  const all = s.panel.choices('course')
  // Once around only goes up, as a counter does.
  for (const [c, value] of [...all, ...all.slice(0, 2)]) {
    s.set('course', c)
    s.bench.answer('course', label('course', value))
    s.bench.answer('remaining', 15 + ((c * 37) % 200))
  }
}

describe('what is known already', () => {
  it('reads every known model as its file says, with nothing left to do about the status', () => {
    for (const file of known) {
      const base = { ...(modelFile(file.models[0] as string) as Omit<Base, 'stateOnly'>), stateOnly: false }
      const { bench, setting } = sit({ file, model: file.models[0] as string, base })
      expect(setting('state').value, file.models[0]).toBe('Idle')
      expect(bench.view(), file.models[0]).toMatchObject({ needs: [], saved: true, canUndo: false })
      expect(bench.pending(TODAY), file.models[0]).toBeUndefined()
    }
  })

  it('counts the user’s file more than the integration’s, and what is said here more than both', () => {
    const own: Own = {
      models: [DRYER],
      extends: DRYER,
      fields: { course: { at: at('course'), values: { '0x03': 'Mine' } } },
    }
    const { bench, set, code, setting } = sit({ own })
    set('course', 0x03)
    expect(setting('course')).toMatchObject({ value: 'Mine', code: '0x03' })
    expect(setting('dry_level').from).toBe('model')
    bench.answer('course', 'heavy duty')
    expect(code('course', 3)).toMatchObject({ value: 'heavy_duty', from: 'you' })
    expect(bench.ownFile(TODAY)?.fields.course?.values).toEqual({ '0x03': 'heavy_duty' })
  })

  it('marks what comes from a similar model until someone has checked it', () => {
    const base = { ...listed, stateOnly: false }
    const { bench, set, code, setting } = sit({ model: 'ALIKE', base })
    set('course', 0x03)
    expect(setting('course').from).toBe('similar')
    expect(code('course', 3)).toMatchObject({ label: 'Normal', from: 'similar', checked: null, now: true })
    bench.check('course', '0x03', true)
    expect(code('course', 3)?.checked).toBe('yes')
    bench.check('course', '0x03', false)
    expect(code('course', 3)?.checked).toBe('no')
    // It is said to be wrong, so it doesn't go to Home Assistant.
    expect(bench.file()?.fields.course?.values).not.toHaveProperty('0x03')
    expect(Object.keys(bench.ownFile(TODAY)?.fields ?? {})).toEqual(['course'])
  })

  it('takes only the status and the times from a model of which only those are the same', () => {
    const s = sit({ model: 'ALIKE', base: { ...listed, stateOnly: true } })
    const { bench } = s
    expect(bench.view().settings.map((s) => s.key)).not.toContain('dry_level')
    round(s)
    const own = bench.ownFile(TODAY) as ModelFile
    expect(own.extends).toBe(DRYER)
    expect(own.fields.dry_level).toBeNull()
    expect(Object.keys(whole(own).fields)).toEqual(['course'])
  })

  it('doesn’t read a record of another size with the file, and never throws the user’s file away for it', () => {
    const own: Own = { models: [DRYER], extends: DRYER, fields: { nonna: { at: 14, bit: '0x40', name: 'Nonna' } } }
    const panel = new Simulated(dryer, 7)
    const bench = new Workbench({ model: DRYER, kind: 'dryer', base: listed, own, known, names: words, kept: null })
    const rec = [...panel.rec, 0, 0]
    bench.hear([{ time: '2026-01-01T10:00:00Z', rec }])
    expect(bench.fits).toBe(false)
    expect(bench.view().needs).toEqual(['state', 'remaining'])
    expect(bench.view().bytes).toHaveLength(dryer.size + 2)
    expect(bench.pending(TODAY)).toBeUndefined()
    bench.answer('state', 'idle')
    expect(bench.pending(TODAY)).toBeUndefined()
  })
})

describe('a machine that nobody has seen', () => {
  it('finds the dial, the times and the status from what someone says, and makes a file of it', () => {
    const s = sit(nameless)
    expect(s.bench.view()).toMatchObject({ needs: ['state', 'remaining'], saved: true })
    round(s)
    expect(s.setting('course')).toMatchObject({ from: 'you', bytes: [at('course')] })
    expect(s.setting('course').certainty).toMatch(/sure|likely/)
    // The time left counts down, and the length doesn't.
    s.bench.answer('course', label('course', s.setting('course').codes.find((c) => c.now)?.value as string))
    s.panel.code('drying')
    s.hear()
    s.bench.answer('state', 'drying')
    for (const left of [40, 33, 26]) {
      put(s.panel.rec, dryer.remaining, left)
      s.hear(60_000)
      s.bench.answer('remaining', left)
    }
    s.panel.code('paused')
    s.hear()
    s.bench.answer('state', 'paused')
    s.panel.code('drying')
    s.hear()
    s.bench.answer('state', 'drying')
    expect(s.bench.view().needs).toEqual([])
    const file = s.bench.ownFile(TODAY) as ModelFile
    expect(file).toMatchObject({ models: ['NEW'], kind: 'dryer', size: dryer.size, state: { at: dryer.state.at } })
    expect(file.remaining).toMatchObject({ at: dryer.remaining.at })
    expect(file.fields.course?.at).toBe(at('course'))
    expect(s.bench.pending(TODAY)).toEqual({ file })
    s.bench.has(file)
    expect(s.bench.view().saved).toBe(true)
  })

  it('points a wrong answer out, and forgets all about it once it is corrected or removed', () => {
    const s = sit(nameless)
    round(s)
    const before = s.bench.ownFile(TODAY)
    s.set('course', 0x03)
    s.bench.answer('course', 'Normal')
    const wrong = s.bench.answer('course', 'Bedding')
    s.set('course', 0x04)
    s.bench.answer('course', 'Bulky')
    const view = s.bench.view().answers
    expect(view.some((a) => !a.fits && a.key === 'course')).toBe(true)
    expect(s.setting('course').bytes).toEqual([at('course')])
    s.bench.remove(wrong)
    expect(s.bench.view().answers.some((a) => a.id === wrong)).toBe(false)
    expect(s.code('course', 3)?.label).toBe('Normal')
    expect(before).toBeNull()
  })

  it('keeps two names of one code as answers that both fit when the machine really has both', () => {
    const s = sit(nameless)
    round(s)
    s.set('course', 0x03)
    s.bench.answer('course', 'Downloaded')
    s.set('course', 0x04)
    s.set('course', 0x03)
    s.bench.answer('course', 'Normal')
    expect(s.setting('course').certainty).toMatch(/sure|likely/)
    expect(s.setting('course').bytes).toEqual([at('course')])
    expect(s.code('course', 3)?.answers.length).toBeGreaterThan(1)
  })

  it('takes a course that isn’t set yet for what it is', () => {
    const s = sit()
    s.set('course', 0)
    s.bench.answer('course', 'Normal')
    expect(s.setting('course')).toMatchObject({ value: '', code: '0x00' })
    expect(s.bench.ownFile(TODAY)).toBeNull()
  })

  it('works with whatever finds the places', () => {
    const field: FieldFile = { at: 3 }
    const asked: string[] = []
    const by: Inference = {
      infer: (q) => {
        asked.push(q.key)
        if (q.key !== 'course') return []
        const values = Object.fromEntries(q.answers.map((a) => [hex(a.rec[3] ?? 0), a.value as string]))
        return [{ field: { ...field, values }, score: 1, fits: 1, against: [], shared: [] }]
      },
      certainty: () => 'sure',
      splitTimes: () => ({}),
    }
    const bench = new Workbench(
      { model: 'NEW', kind: 'washer', base: null, own: null, known: [], names: words, kept: null },
      by,
    )
    bench.hear([{ time: '2026-01-01T10:00:00Z', rec: [0, 0, 0, 9, 0, 0] }])
    bench.answer('course', 'Quilt')
    expect(bench.view().settings.find((s) => s.key === 'course')).toMatchObject({
      certainty: 'sure',
      value: 'Quilt',
      bytes: [3],
    })
  })
})

describe('what can be changed', () => {
  it('undoes every change, names included, for more than a hundred steps', () => {
    const s = sit()
    s.set('course', 0x03)
    const states = [JSON.stringify(s.bench.keep())]
    const step = (what: () => unknown) => {
      what()
      states.push(JSON.stringify(s.bench.keep()))
    }
    step(() => s.bench.answer('course', 'Quilt'))
    step(() => s.bench.rename('course', '0x03', 'Bedding'))
    step(() => s.bench.check('course', '0x03', true))
    step(() => s.bench.add('Night Mode', 'switch'))
    step(() => s.bench.place('night_mode', { at: 14, bit: '0x20' }))
    step(() => s.bench.skip('switches', true))
    step(() => s.bench.drop('dry_level'))
    for (let i = 0; i < 120; i++) step(() => s.bench.rename('course', '0x04', `Course ${i}`))
    expect(s.code('course', 4)?.label).toBe('Course 119')
    while (states.length > 1) {
      states.pop()
      s.bench.undo()
      expect(JSON.stringify(s.bench.keep())).toBe(states.at(-1))
    }
    expect(s.bench.view().canUndo).toBe(false)
    expect(() => s.bench.undo()).toThrow('nothing to undo')
    expect(s.bench.pending(TODAY)).toBeUndefined()
  })

  it('names, renames and takes the name of a code away', () => {
    const { bench, set, code } = sit()
    set('course', 0x7b)
    expect(code('course', 0x7b)).toMatchObject({ value: null, seen: true, now: true })
    bench.rename('course', '0x7B', '  Nonna’s Quilt ')
    expect(code('course', 0x7b)).toMatchObject({ value: 'Nonna’s Quilt', from: 'you' })
    const own = bench.ownFile(TODAY) as ModelFile
    expect(own.extends).toBe(DRYER)
    expect(Object.keys(own.fields)).toEqual(['course'])
    expect(whole(own).fields.course?.values).toMatchObject({ '0x03': 'normal', '0x7B': 'Nonna’s Quilt' })
    bench.rename('course', '0x7B', null)
    expect(code('course', 0x7b)?.value).toBeNull()
    expect(bench.ownFile(TODAY)).toBeNull()
  })

  it('adds a setting, puts it where someone says, and takes it away again', () => {
    const { bench, set, setting, panel, hear } = sit()
    const key = bench.add('Night Mode', 'switch')
    expect(setting(key)).toMatchObject({ title: 'Night Mode', certainty: 'none', what: 'switch' })
    bench.place(key, { at: 14, bit: '0x20' })
    panel.rec[14] = (panel.rec[14] ?? 0) | 0x20
    hear()
    expect(setting(key)).toMatchObject({ value: 'On', certainty: 'sure', bytes: [14] })
    expect(bench.ownFile(TODAY)?.fields).toEqual({ [key]: { at: 14, bit: '0x20', name: 'Night Mode' } })
    bench.drop(key)
    expect(bench.ownFile(TODAY)).toBeNull()
    // One that the file has is taken out of it.
    set('course', 3)
    bench.drop('dry_level')
    expect(bench.ownFile(TODAY)?.fields).toEqual({ dry_level: null })
    expect(bench.view().settings.map((s) => s.key)).not.toContain('dry_level')
    // The one that the integration has a name for is that one.
    expect(bench.add('dry level', 'choice')).toBe('dry_level')
    expect(bench.ownFile(TODAY)).toBeNull()
  })

  it('refuses what Home Assistant couldn’t use, in words, and changes nothing', () => {
    const { bench } = sit()
    const no = (what: () => unknown, why: string) => expect(what).toThrow(why)
    no(() => bench.answer('course', ' '), 'Enter the name')
    no(() => bench.answer('state', 'flying'), 'Choose what')
    no(() => bench.answer('remaining', 'soon'), 'Enter the time')
    no(() => bench.answer('nothing', 'x'), 'isn’t on the page')
    no(() => bench.answer('__proto__', 'x'), 'isn’t on the page')
    no(() => bench.rename('course', '__proto__', 'x'), 'can’t get a name')
    no(() => bench.place('course', { at: 999 }), 'can’t be used')
    no(() => bench.place('course', { at: 5, bit: '0x01' }), 'can’t be used')
    no(() => bench.drop('state'), 'needs this one')
    no(() => bench.correct(99, 'x'), 'isn’t there')
    no(() => bench.add('x'.repeat(41), 'choice'), 'at most 40')
    expect(bench.view().canUndo).toBe(false)
  })
})

describe('changes in the record', () => {
  const plain = (rec: number[], ms: number): Heard => ({ time: new Date(ms).toISOString(), rec })
  const start = () =>
    new Workbench({ model: 'NEW', kind: 'dryer', base: null, own: null, known, names: words, kept: null })

  it('are one when they come together, and two when they don’t', () => {
    const bench = start()
    const rec = Array(20).fill(0)
    const from = 1_767_261_600_000
    bench.hear([plain([...rec], from)])
    const next = (i: number, v: number, ms: number) => {
      rec[i] = v
      bench.hear([plain([...rec], from + ms)])
    }
    next(5, 3, 10_000)
    next(8, 2, 10_800)
    next(9, 60, 11_500)
    next(5, 4, 20_000)
    const { changes } = bench.view()
    expect(changes.map((c) => c.bytes.map((b) => b.at))).toEqual([[5], [5, 8, 9]])
    expect(changes[1]?.bytes[0]).toMatchObject({ from: '0x00', to: '0x03' })
    expect(new Set(changes.map((c) => c.n)).size).toBe(2)
  })

  it('leaves out a counter and a clock that runs', () => {
    const { bench, panel, hear, set } = sit()
    panel.rec[at('course')] = 3
    put(panel.rec, dryer.remaining, 60)
    hear()
    const before = bench.view().changes.length
    // A counter that goes up with every message, and the time that goes down each minute.
    const spare = panel.rec.findIndex((_, i) => !bench.view().bytes[i]?.of.length)
    for (let i = 1; i <= 40; i++) {
      panel.rec[spare] = i
      if (i % 4 === 0) put(panel.rec, dryer.remaining, 60 - i / 4)
      hear(15_000)
    }
    set('course', 0x04)
    const { changes } = bench.view()
    expect(changes.length).toBeLessThanOrEqual(before + 1)
    expect(changes[0]?.bytes.flatMap((b) => b.of)).toContain('course')
    expect(changes[0]?.bytes.map((b) => b.at)).not.toContain(spare)
  })

  it('go on when the record gets another size', () => {
    const { bench, panel, hear } = sit()
    for (let i = 0; i < 20; i++) hear(10_000, [...panel.rec, i % 2, 0])
    expect(bench.view().bytes).toHaveLength(dryer.size + 2)
    expect(bench.view().needs).toEqual(['state', 'remaining'])
    for (let i = 0; i < 20; i++) hear()
    expect(bench.view().needs).toEqual([])
  })
})

it('says what is still to do', () => {
  const s = sit(nameless)
  const task = (id: string) => s.bench.view().tasks.find((t) => t.id === id)
  expect(task('courses')).toMatchObject({ done: 0, of: null, state: 'open' })
  expect(task('states')?.needed).toBe(true)
  round(s)
  expect(task('courses')).toMatchObject({ done: 14, state: 'open' })
  s.bench.skip('courses', true)
  expect(task('courses')?.state).toBe('done')
  s.bench.skip('switches', true)
  expect(task('switches')?.state).toBe('skipped')
  s.bench.skip('switches', false)
  expect(task('switches')?.state).toBe('open')
})

describe('what is kept', () => {
  it('is the same after it was closed, and an answer can still be taken back', () => {
    const s = sit()
    s.set('course', 0x7b)
    const id = s.bench.answer('course', 'Quilt')
    const own = s.bench.ownFile(TODAY) as Own
    s.bench.has(own)
    const kept = restore(JSON.parse(JSON.stringify(s.bench.keep())), DRYER)
    // What Home Assistant hands over is the file with this answer in it.
    const again = sit({ own: JSON.parse(JSON.stringify(own)), kept })
    expect(again.bench.expected).toBe(true)
    expect(again.bench.ownFile(TODAY)).toEqual(own)
    expect(again.bench.pending(TODAY)).toBeUndefined()
    again.bench.remove(id)
    expect(again.bench.pending(TODAY)).toEqual({ file: null })
  })

  it('leaves the user’s earlier file as it was once everything said here is taken back', () => {
    const mine: Own = { models: [DRYER], extends: DRYER, fields: { nonna: { at: 14, bit: '0x40', name: 'Nonna' } } }
    const s = sit({ own: mine })
    expect(s.bench.pending(TODAY)).toBeUndefined()
    s.set('course', 0x7b)
    const id = s.bench.answer('course', 'Quilt')
    const own = s.bench.ownFile(TODAY) as Own
    expect(own.fields).toHaveProperty('nonna')
    s.bench.has(own)
    const again = sit({ own, kept: restore(JSON.parse(JSON.stringify(s.bench.keep())), DRYER) })
    again.bench.remove(id)
    expect(again.bench.pending(TODAY)?.file).toEqual(mine)
  })

  it('can’t be used when it is broken, newer, or another model’s', () => {
    const good = JSON.parse(JSON.stringify(sit().bench.keep()))
    expect(restore(good, DRYER)).not.toBeNull()
    for (const bad of [undefined, null, 7, 'x', [], {}, { ...good, v: 2 }, { ...good, answers: 3 }])
      expect(restore(bad, DRYER)).toBeNull()
    expect(restore(good, 'OTHER')).toBeNull()
    // One answer that makes no sense doesn't take the others with it.
    const half = restore({ ...good, answers: [{ id: 1 }, null], names: 4, pins: { course: 'x' } }, DRYER)
    expect(half).toMatchObject({ answers: [], names: {}, pins: {} })
    expect(() => sit({ kept: half }).bench.view()).not.toThrow()
  })

  it('has the answers of the earlier version’s questions', () => {
    const panel = new Simulated(dryer, 7)
    const all = panel.choices('course')
    const samples = [...all, ...all.slice(0, 2)].map(([c, value]) => {
      panel.choose('course', c)
      const set: Record<string, Value> = { state: 'idle', course: value, time: 15 + ((c * 37) % 200) }
      return { set, rec: [...panel.rec] }
    })
    const session = { model: 'NEW', kind: 'dryer', size: dryer.size, samples, labels: {} }
    const kept = fromSession(session, 'NEW', '2026-01-01T10:00:00Z') as Stored
    expect(kept.answers).toHaveLength(32)
    expect(sit({ ...nameless, kept }).setting('course')).toMatchObject({ bytes: [at('course')] })
    expect(fromSession(session, 'OTHER', '')).toBeNull()
  })

  it('keeps where the status is in a message that Home Assistant doesn’t know', () => {
    const { bench } = sit(nameless)
    const record = { starts: '30 0A', at: 13, size: dryer.size }
    bench.locate(record)
    expect(restore(JSON.parse(JSON.stringify(bench.keep())), 'NEW')?.record).toEqual(record)
    expect(bench.view().bytes).toEqual([])
  })
})

// A washer with every setting in a byte of its own, as most have it. `wash` changes the record before it is sent.
const COURSES = ['Normal', 'Heavy Duty', 'Delicates', 'Towels', 'Bedding', 'Speed Wash', 'Perm Press', 'Allergiene']
const TIMES = [55, 78, 41, 62, 83, 15, 49, 95]
const DIAL = [0x05, 0x16, 0x2e, 0x81, 0x90, 0x33, 0xc2, 0xf0]
const TEMPERATURES = ['Cold', 'Warm', 'Hot', 'Extra Hot']
const SPINS = ['No Spin', 'Low', 'Medium', 'High']
function washer(
  o: { positions?: number; wash?: (rec: number[]) => void; kept?: Stored | null; own?: Own | null } = {},
) {
  const make = (kept: Stored | null = null, own: Own | null = null) =>
    new Workbench({ model: 'WASHER', kind: 'washer', base: null, own, known, names: words, kept })
  const bench = make(o.kept, o.own)
  const now = { course: 0, temperature: 1, spin: 1, state: 5, left: 55, total: 55 }
  let time = Date.parse('2026-01-01T10:00:00Z')
  const rec = () => {
    const r = Array(28).fill(0)
    const clock = (n: number) => [Math.floor(n / 60), n % 60]
    ;[r[0], r[6], r[8], r[9]] = [now.state, DIAL[now.course], now.temperature + 1, now.spin + 1]
    ;[r[2], r[3], r[4], r[5]] = [...clock(now.left), ...clock(now.total)]
    o.wash?.(r)
    return r as number[]
  }
  const hear = (after = 10_000, what = rec()) => {
    time += after
    bench.hear([{ time: new Date(time).toISOString(), rec: what }])
  }
  const count = o.positions ?? COURSES.length
  const turn = (i: number) => {
    const course = i % count
    Object.assign(now, { course, temperature: (course * 7) % 4, spin: (course * 5 + 2) % 4 })
    now.left = now.total = TIMES[course] as number
    hear()
  }
  const set = (change: Partial<typeof now>) => {
    Object.assign(now, change)
    hear()
  }
  /** Names every course, with its time, and the first two again. */
  const name = () => {
    hear()
    bench.answer('state', 'idle')
    for (let i = 0; i < count + 2; i++) {
      turn(i)
      bench.answer('course', COURSES[now.course] as string)
      bench.answer('remaining', now.left)
    }
  }
  const options = (...courses: number[]) => {
    for (const i of courses) {
      turn(i)
      for (const [t, value] of TEMPERATURES.entries()) {
        set({ temperature: t })
        bench.answer('wash_temperature', value)
      }
      for (const [s, value] of SPINS.entries()) {
        set({ spin: s })
        bench.answer('spin', value)
      }
    }
  }
  const run = () => {
    for (const [state, value] of [
      [23, 'washing'],
      [30, 'rinsing'],
      [40, 'spinning'],
    ] as const) {
      set({ state, left: Math.max(1, now.left - 5) })
      bench.answer('state', value)
      for (let i = 0; i < 3; i++) set({ left: Math.max(1, now.left - 5) })
    }
    set({ state: 60, left: 0 })
    bench.answer('state', 'done')
    set({ state: 5, left: now.total })
  }
  const setting = (key: string) => bench.view().settings.find((s) => s.key === key)
  const code = (key: string, c: number) => setting(key)?.codes.find((x) => x.code === hex(c))
  /** Opens it again, as after a restart of the setup. */
  const again = (own: Own | null) => make(restore(JSON.parse(JSON.stringify(bench.keep())), 'WASHER'), own)
  return { bench, now, rec, hear, turn, set, name, options, run, setting, code, again }
}

describe('names', () => {
  // What Python's str.isprintable lets through, which decides whether Home Assistant takes the file.
  const isPrintable = (text: string) => !/\p{C}|(?! )\p{Z}/u.test(text)

  it('come out as Home Assistant can take them, whatever the keyboard put in', () => {
    const s = sit()
    s.set('course', 0x7b)
    for (const [typed, name] of [
      ['Coton\u00a060\u202f°C', 'Coton 60 °C'],
      ['標準\u3000コース', '標準 コース'],
      ['می\u200cخواهم', 'میخواهم'],
      ['\u200fכותנה 60\u200f', 'כותנה 60'],
      ['Eco\u2028\tWash\u00ad', 'Eco Wash'],
    ] as const) {
      s.bench.rename('course', '0x7B', typed)
      expect(s.code('course', 0x7b)?.value).toBe(name)
      s.bench.rename('course', '0x7B', null)
      s.bench.answer('course', typed)
      expect(s.code('course', 0x7b)?.value).toBe(name)
      const key = s.bench.add(typed, 'choice')
      expect(s.setting(key).title).toBe(name)
      s.bench.drop(key)
    }
    s.bench.rename('course', '0x7B', 'Baby 👨\u200d👩\u200d👧')
    expect(isPrintable(String(s.code('course', 0x7b)?.value))).toBe(true)
    expect(() => s.bench.answer('course', 'a\u0378b')).toThrow('has a character that')
    expect(() => s.bench.add('a\ue000b', 'choice')).toThrow('has a character that')
  })

  it('are put right when they were kept, or are in a file, with such a character', () => {
    const s = sit()
    s.set('course', 0x7b)
    s.bench.answer('course', 'Quilt')
    s.bench.rename('course', '0x04', 'Poncho')
    s.bench.add('Night Mode', 'switch')
    const kept = JSON.stringify(s.bench.keep())
      .replace('Quilt', 'Mon\u00a0Quilt')
      .replace('Poncho', 'Mon\u3000Poncho')
      .replace('Night Mode', 'Night\u00a0Mode')
    const own: Own = {
      models: [DRYER],
      extends: DRYER,
      fields: { course: { at: at('course'), values: { '0x05': 'My\u00a0Rug' } } },
    }
    const again = sit({ own, kept: { ...(restore(JSON.parse(kept), DRYER) as Stored), own, sent: own } })
    expect(again.bench.ownFile(TODAY)?.fields.course?.values).toEqual({
      '0x04': 'Mon Poncho',
      '0x05': 'My Rug',
      '0x7B': 'Mon Quilt',
    })
    expect(again.setting('night_mode').title).toBe('Night Mode')
  })
})

describe('where a setting is', () => {
  it('gets known for the course of a dial with four positions once the others are', () => {
    const s = washer({ positions: 4 })
    s.name()
    s.options(0, 1)
    s.run()
    expect(s.setting('spin')).toMatchObject({ bytes: [9], certainty: 'sure' })
    expect(s.setting('course')).toMatchObject({ bytes: [6], certainty: expect.stringMatching(/sure|likely/) })
    expect(s.bench.file()?.fields.course?.at).toBe(6)
  })

  it('may be in the bits of a byte that another setting leaves free', () => {
    const asked: Record<string, ReadonlyMap<number, number>> = {}
    const by: Inference = {
      infer: (q) => {
        asked[q.key] = new Map(q.taken)
        const field: Record<string, FieldFile> = {
          wash_temperature: { at: 3, mask: '0x0F', values: { '0x01': 'cold' } },
          turbo: { at: 4, bit: '0x10' },
        }
        const mine = field[q.key]
        return mine ? [{ field: mine, score: 1, fits: 1, against: [], shared: [] }] : []
      },
      certainty: () => 'sure',
      splitTimes: () => ({}),
    }
    const bench = new Workbench(
      { model: 'NEW', kind: 'washer', base: null, own: null, known: [], names: words, kept: null },
      by,
    )
    bench.hear([{ time: '2026-01-01T10:00:00Z', rec: [0, 0, 0, 0x21, 0x10, 0] }])
    bench.answer('wash_temperature', 'Cold')
    bench.answer('wash_temperature', 'Warm')
    const turbo = bench.add('Turbo', 'switch')
    bench.answer(turbo, true)
    bench.answer(turbo, false)
    bench.answer('spin', 'Low')
    bench.view()
    expect([...(asked.spin ?? [])].sort(([a], [b]) => a - b)).toEqual([
      [3, 0x0f],
      [4, 0x10],
    ])
  })

  it('is found for two choices that share a byte', () => {
    const s = washer({
      wash: (r) => {
        r[8] = ((r[9] as number) << 4) | (r[8] as number)
        r[9] = 0
      },
    })
    s.name()
    s.options(0, 1, 2, 3)
    expect(s.setting('wash_temperature')).toMatchObject({ bytes: [8], certainty: 'sure' })
    expect(s.setting('spin')).toMatchObject({ bytes: [8], certainty: expect.stringMatching(/sure|likely/) })
  })

  it('isn’t moved to the byte of another setting by one wrong name', () => {
    const s = washer({ positions: 4 })
    const { bench, turn, set, now } = s
    // The spin comes back at the fourth course, as machines have it.
    const spins = [2, 1, 3, 2]
    for (let i = 0; i < 4; i++) {
      turn(i)
      set({ temperature: 1, spin: spins[i] as number })
      bench.answer('course', COURSES[i] as string)
      bench.answer('spin', SPINS[now.spin] as string)
      bench.answer('remaining', now.left)
    }
    set({ spin: 1 })
    bench.answer('spin', 'Low')
    bench.answer('state', 'idle')
    set({ state: 23, left: now.total - 1 })
    bench.answer('state', 'washing')
    const before = bench.ownFile(TODAY)
    expect(before?.fields.spin?.at).toBe(9)
    bench.has(before)
    set({ state: 5, course: 0, spin: 1, left: 55, total: 55 })
    const wrong = bench.answer('course', COURSES[1] as string)
    expect(bench.ownFile(TODAY)?.fields.spin?.at).toBe(9)
    expect(bench.ownFile(TODAY)?.fields.course?.at).not.toBe(9)
    // Nor by a second one.
    bench.has(bench.ownFile(TODAY))
    set({ course: 2, spin: 3, left: 41, total: 41 })
    const second = bench.answer('spin', 'Low')
    expect(bench.ownFile(TODAY)?.fields).toMatchObject({ course: { at: 6 }, spin: { at: 9 } })
    bench.remove(second)
    bench.remove(wrong)
    expect(bench.ownFile(TODAY)?.fields).toEqual(before?.fields)
  })
})

describe('a setting that Home Assistant has', () => {
  /** Two places, of which `clear` says whether the first is better. */
  function two() {
    const state = { clear: true, none: false }
    const names = (q: { answers: { rec: number[]; value: Value }[] }, at: number) =>
      Object.fromEntries(q.answers.map((a) => [hex(a.rec[at] ?? 0), a.value as string]))
    const place = (q: Parameters<typeof names>[0], at: number) => ({
      field: { at, values: names(q, at) },
      score: 0.6,
      fits: q.answers.length,
      against: [],
      shared: [],
    })
    const by: Inference = {
      infer: (q) => {
        if (q.key !== 'course') return []
        if (state.none) return []
        return state.clear ? [place(q, 3)] : [place(q, 4), place(q, 3)]
      },
      certainty: (found) => (found.length === 1 ? 'likely' : found.length ? 'open' : 'none'),
      splitTimes: () => ({}),
    }
    const bench = new Workbench(
      { model: 'NEW', kind: 'washer', base: null, own: null, known: [], names: words, kept: null },
      by,
    )
    let n = 0
    const say = (value: string, code: number) => {
      bench.hear([{ time: `2026-01-01T10:00:${String(n++).padStart(2, '0')}Z`, rec: [1, 0, 30, code, code + 5] }])
      return bench.answer('course', value)
    }
    bench.hear([{ time: '2026-01-01T09:00:00Z', rec: [1, 0, 30, 0, 0] }])
    bench.place('state', { at: 0, values: { '0x01': 'idle' } })
    bench.place('remaining', { at: 1, as: 'h:m' })
    for (const [i, name] of ['Normal', 'Towels', 'Wool'].entries()) say(name, i + 1)
    return { bench, say, state }
  }

  it('stays there when other places fit as well for a while', () => {
    const { bench, say, state } = two()
    const file = bench.ownFile(TODAY)
    expect(file?.fields.course?.at).toBe(3)
    bench.has(file)
    state.clear = false
    say('Quilt', 4)
    expect(bench.ownFile(TODAY)?.fields.course).toEqual({
      at: 3,
      values: { '0x01': 'normal', '0x02': 'towels', '0x03': 'wool', '0x04': 'Quilt' },
    })
    expect(bench.view().settings.find((s) => s.key === 'course')).toMatchObject({ bytes: [3], value: 'Quilt' })
  })

  it('goes when what was said doesn’t fit it any more, or when someone leaves it out', () => {
    const { bench, say, state } = two()
    const file = bench.ownFile(TODAY)
    bench.has(file)
    state.clear = false
    bench.drop('course')
    expect(bench.ownFile(TODAY)?.fields.course).toBeUndefined()
    bench.undo()
    state.none = true
    for (const name of ['Rug', 'Baby', 'Silk', 'Jeans']) say(name, 1)
    expect(bench.ownFile(TODAY)?.fields.course).toBeUndefined()
  })

  it('doesn’t come back once it is left out, even if nobody has added it', () => {
    const s = washer()
    s.name()
    expect(s.setting('total')?.bytes).toEqual([4, 5])
    s.bench.drop('total')
    expect(s.setting('total')).toBeUndefined()
    s.bench.add('Cycle time', 'time')
    expect(s.setting('total')?.bytes).toEqual([4, 5])
  })

  it('stays while a cycle starts, and so does the length of the cycle', () => {
    const s = washer()
    s.name()
    s.options(0)
    s.run()
    s.turn(7)
    const file = s.bench.ownFile(TODAY) as Own
    expect(Object.keys(file.fields)).toEqual(expect.arrayContaining(['course', 'spin']))
    expect(file.total?.at).toBe(4)
    s.bench.has(file)
    // Opened again: only the answers are left of what was heard.
    const bench = s.again(file)
    s.now.state = 23
    for (let left = 95; left > 88; left--) {
      s.now.left = left
      bench.hear([{ time: new Date(Date.parse('2026-01-02') + (95 - left) * 60_000).toISOString(), rec: s.rec() }])
      const now = bench.ownFile(TODAY)
      expect(now?.fields.course?.at, `${left} minutes left`).toBe(6)
      expect(now?.total?.at, `${left} minutes left`).toBe(4)
    }
  })
})

describe('a state that several bytes tell together', () => {
  const file = known.find((m) => m.models[0] === 'RC90U2_WW') as ModelFile
  const start = () => {
    const base = { ...(modelFile('RC90U2_WW') as Omit<Base, 'stateOnly'>), stateOnly: false }
    const s = sit({ file, model: 'RC90U2_WW', base })
    const phase = (state: number, other: number) => {
      s.panel.rec[0] = state
      s.panel.rec[9] = other
      s.hear()
    }
    return { ...s, phase }
  }

  it('is shown as Home Assistant reads it', () => {
    const s = start()
    s.phase(2, 0)
    expect(s.setting('state')).toMatchObject({ value: 'Drying', code: '0x02' })
    s.phase(2, 5)
    expect(s.setting('state')).toMatchObject({ value: 'Cooling', code: '' })
    expect(s.setting('state').codes.some((c) => c.now)).toBe(false)
  })

  it('doesn’t give its name to the code it shares with another one', () => {
    const s = start()
    s.phase(2, 5)
    s.bench.answer('state', 'cooling')
    const wrong = s.bench.answer('state', 'paused')
    s.phase(2, 0)
    expect(s.setting('state').value).toBe('Drying')
    expect(s.bench.ownFile(TODAY)).toBeNull()
    expect(s.bench.view().answers.map((a) => [a.id === wrong, a.fits])).toEqual([
      [true, false],
      [false, true],
    ])
  })
})

describe('two names', () => {
  it('for one code are both kept until someone says which is right, if the first was confirmed', () => {
    const s = sit()
    s.set('course', 0x03)
    s.bench.check('course', '0x03', true)
    s.bench.answer('course', 'Downloaded')
    const both = { value: 'normal', checked: 'yes', rivals: [{ value: 'downloaded' }] }
    expect(s.code('course', 3)).toMatchObject(both)
    expect(s.bench.ownFile(TODAY)).toBeNull()
    expect(s.bench.view().answers[0]?.fits).toBe(true)
    // All of them.
    s.bench.check('course', '0x03', true)
    expect(s.code('course', 3)).toMatchObject({ value: 'normal', checked: 'yes', rivals: [] })
    s.bench.undo()
    expect(s.code('course', 3)).toMatchObject(both)
    // Only the other one.
    s.bench.rename('course', '0x03', 'downloaded')
    expect(s.code('course', 3)).toMatchObject({ value: 'downloaded', from: 'you', rivals: [] })
    expect(s.bench.ownFile(TODAY)?.fields.course?.values).toMatchObject({ '0x03': 'downloaded' })
    // What is said after that is asked about again.
    s.set('course', 0x04)
    s.set('course', 0x03)
    s.bench.answer('course', 'Quilt')
    expect(s.code('course', 3)?.rivals).toEqual([{ value: 'downloaded', label: 'Downloaded' }])
  })

  it('are no question if the first is only from a similar model', () => {
    const s = sit({ model: 'ALIKE' })
    s.set('course', 0x03)
    s.bench.answer('course', 'Quilt')
    expect(s.code('course', 3)).toMatchObject({ value: 'Quilt', from: 'you', rivals: [] })
    // Once someone has confirmed it, it is one.
    s.set('course', 0x04)
    const before = s.code('course', 4)?.value
    s.bench.check('course', '0x04', true)
    const id = s.bench.answer('course', 'Rug')
    expect(s.code('course', 4)).toMatchObject({ value: before, checked: 'yes', rivals: [{ value: 'Rug' }] })
    s.bench.remove(id)
    expect(s.code('course', 4)).toMatchObject({ value: before, checked: 'yes', rivals: [] })
  })

  it('are no question if the first was said to be wrong', () => {
    const s = sit()
    s.set('course', 0x03)
    s.bench.check('course', '0x03', false)
    const id = s.bench.answer('course', 'Quilt')
    expect(s.code('course', 3)).toMatchObject({ value: 'Quilt', checked: null, rivals: [] })
    s.bench.remove(id)
    expect(s.code('course', 3)?.value).toBeNull()
  })

  it('that someone typed for one code are listed, the one that counts and the others', () => {
    const s = washer()
    s.name()
    s.turn(0)
    s.bench.answer('course', 'Downloaded')
    expect(s.code('course', 5)).toMatchObject({ value: 'normal', rivals: [{ label: 'Downloaded' }] })
    s.bench.check('course', '0x05', true)
    const kept = restore(JSON.parse(JSON.stringify(s.bench.keep())), 'WASHER')
    const again = washer({ kept })
    expect(again.code('course', 5)).toMatchObject({ value: 'normal', checked: 'yes', rivals: [] })
    again.now.course = 0
    again.hear()
    again.bench.answer('course', 'Downloaded')
    expect(again.code('course', 5)?.rivals).toHaveLength(1)
  })
})

it('is sure of the course once every one was named, although the time and the rest follow the dial', () => {
  const file = known.find((m) => m.models.includes('F3L2CYU__')) as ModelFile
  const s = sit({ ...nameless, file })
  s.bench.answer('state', 'idle')
  for (const [c, value] of s.panel.choices('course')) {
    s.set('course', c)
    s.bench.answer('course', label('course', value))
    s.bench.answer('remaining', get(s.panel.rec, file.remaining))
  }
  expect(s.setting('course')).toMatchObject({ certainty: 'sure', bytes: [file.fields.course?.at] })
})

it('finds two settings that share a byte, although both were only named on one course', () => {
  const s = sit(nameless)
  round(s)
  const spare = s.panel.rec.length - 1
  const pick = (temperature: number, spin: number) => {
    s.panel.rec[spare] = (spin << 4) | temperature
    s.hear()
  }
  for (const [i, name] of ['Cold', 'Cool', 'Warm', 'Hot', 'Cold', 'Cool'].entries()) {
    pick(1 + (i % 4), 4)
    s.bench.answer('wash_temperature', name)
  }
  for (const [i, name] of ['Low', 'Medium', 'High', 'Extra High', 'Low', 'Medium'].entries()) {
    pick(2, 1 + (i % 4))
    s.bench.answer('spin', name)
  }
  expect(['sure', 'likely']).toContain(s.setting('spin').certainty)
  expect(s.setting('spin').bytes).toEqual([spare])
  // Another spin than when the temperatures were named.
  pick(3, 2)
  expect([s.setting('wash_temperature').value, s.setting('spin').value]).toEqual(['Warm', 'Medium'])
})

describe('one name for two codes', () => {
  it('is asked about for what the machine is doing as well', () => {
    const s = sit({ model: 'ALIKE' })
    s.panel.code('drying')
    s.hear()
    s.bench.answer('state', 'cooling')
    s.panel.code('cooling')
    s.hear()
    s.bench.answer('state', 'cooling')
    expect(s.setting('state').twice).toMatchObject([{ label: 'Cooling' }])
    expect(s.setting('state').twice[0]?.codes).toHaveLength(2)
  })

  it('is asked about until both are confirmed', () => {
    const s = washer()
    s.name()
    expect(s.setting('course')?.twice).toEqual([])
    const [slip] = s.bench.view().answers.filter((a) => a.label === 'Bedding')
    s.bench.correct(slip?.id as number, 'Normal')
    const twice = [{ value: 'normal', label: 'Normal', codes: ['0x05', '0x90'] }]
    expect(s.setting('course')?.twice).toEqual(twice)
    // The first one was named twice, which is as good.
    expect(s.code('course', 5)?.checked).toBe('yes')
    s.bench.check('course', '0x90', true, 'normal')
    expect(s.setting('course')?.twice).toEqual([])
    s.bench.check('course', '0x90', false)
    expect(s.setting('course')?.twice).toEqual([])
  })

  it('isn’t asked about if the file has it, or if a similar model has it at a code that never came', () => {
    const file = known.find((m) => m.models.includes('RC90V9_USA')) as ModelFile
    const base = { ...(modelFile('RC90V9_USA') as Omit<Base, 'stateOnly'>), stateOnly: false }
    const s = sit({ file, model: 'RC90V9_USA', base })
    s.set('course', 0x11)
    s.set('course', 0x01)
    s.bench.answer('course', 'Heavy Duty')
    expect(s.setting('course').twice).toEqual([])
    const alike = sit({ model: 'ALIKE' })
    alike.set('course', 0x7b)
    alike.bench.answer('course', 'Normal')
    expect(alike.setting('course').twice).toEqual([])
    alike.set('course', 0x03)
    expect(alike.setting('course').twice).toMatchObject([{ codes: ['0x03', '0x7B'] }])
  })
})

it('doesn’t take a check that was meant for another name', () => {
  const s = sit()
  s.set('course', 0x03)
  s.bench.rename('course', '0x03', 'Jeans')
  expect(() => s.bench.check('course', '0x03', true, 'normal')).toThrow('Jeans')
  expect(s.code('course', 3)?.checked).toBeNull()
  s.bench.check('course', '0x03', true, 'Jeans')
  expect(s.code('course', 3)?.checked).toBe('yes')
})

it('keeps in mind that a machine doesn’t have a course, until the machine sends it', () => {
  const s = sit({ model: 'ALIKE' })
  s.bench.rename('course', '0x04', null)
  expect(s.code('course', 4)).toBeUndefined()
  const own = s.bench.ownFile(TODAY) as Own
  expect(own.fields.course?.values).not.toHaveProperty('0x04')
  s.bench.has(own)
  const kept = restore(JSON.parse(JSON.stringify(s.bench.keep())), 'ALIKE')
  const again = sit({ model: 'ALIKE', own, kept })
  expect(again.code('course', 4)).toBeUndefined()
  again.set('course', 0x04)
  expect(again.code('course', 4)).toMatchObject({ value: null, seen: true, now: true })
  again.bench.answer('course', 'Quilt')
  expect(again.code('course', 4)?.value).toBe('Quilt')
})

describe('the record that an answer is about', () => {
  it('is the latest by its time, even if Home Assistant hands older ones over after it', () => {
    const s = washer()
    const heard = (minute: number, course: number) => {
      s.now.course = course
      return { time: `2026-01-02T10:${minute}:00Z`, rec: s.rec() }
    }
    const [early, late, last] = [heard(10, 1), heard(20, 2), heard(30, 3)]
    s.bench.hear([last])
    s.bench.hear([early, late, last])
    expect(s.bench.view().at).toBe(last.time)
    expect(s.bench.view().bytes[6]?.code).toBe(hex(DIAL[3] as number))
    s.bench.answer('course', 'Towels')
    expect(s.bench.keep().answers[0]?.rec).toEqual(last.rec)
    // Unless someone says which one they had in front of them.
    s.bench.answer('course', 'Delicates', late)
    expect(s.bench.keep().answers[1]).toMatchObject(late)
  })

  it('is the status, even if the machine sends another kind of record first and as often', () => {
    for (const [every, size] of [
      [1, 40],
      [2, 24],
    ] as const) {
      let n = 0
      const s = washer()
      const plain = s.bench.hear.bind(s.bench)
      const other = (time: string) =>
        plain([{ time, rec: Array.from({ length: size }, (_, i) => (n * (i + 3)) & 255) }])
      other('2025-12-31T10:00:00Z')
      s.bench.hear = (heard) => {
        plain(heard)
        if (++n % every === 0) for (const h of heard) other(h.time.replace('.000Z', '.500Z'))
      }
      s.name()
      s.run()
      expect(s.bench.view().needs, `${every} to 1`).toEqual([])
      expect(s.bench.view().bytes).toHaveLength(28)
      expect(s.setting('course')?.bytes).toEqual([6])
      expect(s.bench.view().answers.every((a) => a.fits)).toBe(true)
      // The answers keep the records of both kinds.
      const own = s.bench.ownFile(TODAY)
      s.bench.has(own)
      const answers = (bench: Workbench) => bench.view().answers.map((a) => [a.id, a.time, a.fits])
      expect(answers(s.again(own))).toEqual(answers(s.bench))
    }
  })
})

describe('the file in Home Assistant', () => {
  it('is only for this model, so that it counts more than one for several', () => {
    const own: Own = {
      models: ['OTHER', DRYER],
      extends: DRYER,
      fields: { course: { at: at('course'), values: { '0x03': 'Everyday' } } },
    }
    const s = sit({ own })
    expect(s.bench.pending(TODAY)).toBeUndefined()
    s.bench.rename('course', '0x03', 'Cotton')
    expect(s.bench.pending(TODAY)?.file).toMatchObject({
      models: [DRYER],
      fields: { course: { values: { '0x03': 'cotton' } } },
    })
    s.bench.has(s.bench.pending(TODAY)?.file as Own)
    s.bench.undo()
    // The file with the name of the model is still there, so this has to go into it.
    expect(s.bench.pending(TODAY)?.file).toMatchObject({ models: [DRYER], fields: own.fields })
  })

  const changed = () => {
    const s = sit({ model: 'ALIKE' })
    s.bench.rename('course', '0x03', 'Coton')
    s.set('course', 0x05)
    s.bench.answer('course', 'Silk')
    s.bench.rename('course', '0x04', 'Mine')
    s.bench.drop('dry_level')
    const own = s.bench.ownFile(TODAY) as Own
    s.bench.has(own)
    const theirs = JSON.parse(JSON.stringify(own)) as Own
    Object.assign(theirs.fields.course?.values as object, { '0x03': 'Cotton', '0x05': 'Wool' })
    delete theirs.fields.dry_level
    return { s, own, theirs, kept: restore(JSON.parse(JSON.stringify(s.bench.keep())), 'ALIKE') }
  }
  const same = (values?: object) => expect(values).toMatchObject({ '0x03': 'Cotton', '0x04': 'Mine', '0x05': 'Wool' })

  it('counts when someone corrected it since, and the next name doesn’t take that back', () => {
    const { theirs, kept } = changed()
    const { bench } = sit({ model: 'ALIKE', own: theirs, kept })
    expect(bench.expected).toBe(false)
    expect(bench.pending(TODAY)).toBeUndefined()
    bench.rename('course', '0x0A', 'Jeans extra')
    const next = bench.pending(TODAY)?.file as Own
    same(next.fields.course?.values)
    expect(next.fields.course?.values).toMatchObject({ '0x0A': 'Jeans extra' })
    expect(next.fields.dry_level).toBeUndefined()
  })

  it('counts while the page is open too, and undo doesn’t bring the old names back', () => {
    const { s, theirs } = changed()
    s.bench.theirs(theirs)
    expect(s.bench.pending(TODAY)).toBeUndefined()
    s.bench.undo()
    same(s.bench.ownFile(TODAY)?.fields.course?.values)
  })

  it('doesn’t take what was said here with it when it is gone', () => {
    const { s, own } = changed()
    s.bench.theirs(null)
    expect(s.bench.pending(TODAY)?.file?.fields).toEqual(own.fields)
  })

  it('is the one from here if nobody heard whether it arrived', () => {
    const s = sit()
    s.set('course', 0x7b)
    const id = s.bench.answer('course', 'Bedding')
    const own = s.bench.ownFile(TODAY) as Own
    s.bench.sending = own
    const kept = restore(JSON.parse(JSON.stringify(s.bench.keep())), DRYER)
    const again = sit({ own: { ...own, source: 'Made on another day' }, kept })
    expect(again.bench.expected).toBe(true)
    again.bench.remove(id)
    expect(again.bench.pending(TODAY)).toEqual({ file: null })
    again.bench.has(null)
    expect(again.bench.keep()).not.toHaveProperty('sending')
    // It didn't arrive.
    expect(sit({ kept }).bench.pending(TODAY)?.file).toEqual(own)
  })
})

it('goes on with the new file once the model is built in, and keeps what the person gave', () => {
  const s = sit({ model: 'ALIKE' })
  s.bench.rename('course', '0x03', 'Coton')
  s.bench.check('course', '0x04', true)
  s.set('course', 0x05)
  s.bench.answer('course', 'Silk')
  const night = s.bench.add('Night Mode', 'switch')
  s.bench.place(night, { at: 14, bit: '0x20' })
  s.bench.has(s.bench.ownFile(TODAY))
  const { file } = listed
  const { dry_level: _, wrinkle_care: __, ...fields } = file.fields
  const course = { ...(fields.course as FieldFile), values: { ...fields.course?.values, '0x0A': 'New here' } }
  const mine = { ...file, models: ['ALIKE'], fields: { ...fields, course } } as ModelFile
  s.bench.useListed({ name: 'ALIKE', file: mine, stateOnly: false })
  const next = s.bench.pending(TODAY)?.file as Own
  expect(next.extends).toBe('ALIKE')
  expect(Object.keys(next.fields).sort()).toEqual(['course', night])
  expect(next.fields.course?.values).toMatchObject({ '0x03': 'Coton', '0x05': 'Silk', '0x0A': 'New here' })
  expect(s.code('course', 4)).toMatchObject({ from: 'model', checked: 'yes' })
  expect(s.bench.view().settings.map((x) => x.key)).not.toContain('dry_level')
  // Without anything of their own, their file isn't needed any more.
  const plain = sit({ model: 'ALIKE', own: { models: ['ALIKE'], extends: DRYER, fields: {} } })
  plain.bench.useListed({ name: 'ALIKE', file: mine, stateOnly: false })
  expect(plain.bench.pending(TODAY)).toEqual({ file: null })
})
