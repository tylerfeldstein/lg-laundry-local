// Offering a machine to the project: what gets into the file, the records that prove it, the address on GitHub, and that
// nothing private leaves the house.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { codeOf } from '../src/decoding/codes.ts'
import {
  type Contribution,
  contribution,
  files,
  format,
  offer,
  problems,
  pullRequest,
  type Report,
  report,
} from '../src/decoding/contribute.ts'
import { type FieldFile, knownModels, type ModelFile, names, whole } from '../src/decoding/models.ts'
import type { Answer, CodeView, FileSample, Heard, SettingView, Value, View } from '../src/decoding/types.ts'
import { Workbench } from '../src/decoding/workbench.ts'
import { addPrivate } from '../src/transcript.ts'
import { put } from './panel.ts'

const FOLDER = join(import.meta.dirname, '../../custom_components/lg_laundry/appliances/models')
const known = (name: string) => knownModels().find((m) => m.models[0] === name) as ModelFile
const raw = (name: string) => JSON.parse(readFileSync(join(FOLDER, `${name}.json`), 'utf8'))
const table = (f: FieldFile) =>
  Object.fromEntries(Object.entries(f.values ?? {}).map(([code, value]) => [Number(code), value]))
const copy = <T>(x: T): T => structuredClone(x)

type Mark = Partial<Pick<CodeView, 'from' | 'checked' | 'seen' | 'rivals'>>
/** The page for a file. `marks`: by setting, or by setting and code ("course 0x03"), what is different from `start`. */
function page(file: ModelFile, start: Mark = {}, marks: Record<string, Mark & Partial<SettingView>> = {}): View {
  const setting = (key: string, f: FieldFile, what: SettingView['what']): SettingView => {
    const mark = marks[key] ?? {}
    const from = mark.from ?? start.from ?? 'similar'
    return {
      key,
      title: key,
      what,
      value: '',
      code: '',
      from,
      certainty: mark.certainty ?? 'sure',
      bytes: [f.at],
      twice: mark.twice ?? [],
      others: [],
      codes: Object.entries(f.values ?? (mark.checked ? { '0x00': false } : {})).map(([code, value]) => ({
        code,
        value: value as Value,
        label: String(value),
        checked: null,
        seen: false,
        now: false,
        answers: [],
        rivals: [],
        ...start,
        from,
        ...mark,
        ...marks[`${key} ${code}`],
      })),
    }
  }
  return {
    at: '',
    settings: [
      setting('state', file.state, 'state'),
      setting('remaining', file.remaining, 'time'),
      ...(file.total ? [setting('total', file.total, 'time')] : []),
      ...Object.entries(file.fields).flatMap(([key, f]) =>
        f
          ? [setting(key, f, f.values ? 'choice' : f.bit || f.not !== undefined ? 'switch' : f.as ? 'time' : 'number')]
          : [],
      ),
    ],
    changes: [],
    answers: [],
    tasks: [],
    needs: [],
    saved: true,
    canUndo: false,
    bytes: [],
  }
}

/** Someone said this at the machine, and it is read right. */
const say = (view: View, key: string, ...labels: string[]) => {
  for (const label of labels)
    view.answers.push({ id: view.answers.length + 1, time: '', key, title: key, label, fits: true })
}

/** Records of a machine that speaks `file`: one for each state, and one for each code of each setting. */
function records(file: ModelFile): Heard[] {
  const out: Heard[] = []
  const tell = (set: (rec: number[]) => void) => {
    const rec = Array(file.size).fill(0)
    put(rec, file.state, Number(Object.entries(file.state.values ?? {}).find(([, v]) => v === 'idle')?.[0] ?? 0))
    put(rec, file.remaining, 65)
    set(rec)
    out.push({ time: new Date(Date.UTC(2026, 0, 1, 10, 0, out.length)).toISOString(), rec })
  }
  for (const code of Object.keys(file.state.values ?? {})) tell((rec) => put(rec, file.state, Number(code)))
  for (const f of Object.values(file.fields))
    if (f) {
      for (const code of Object.keys(f.values ?? (f.bit ? { 0: 0, 1: 1 } : {})))
        tell((rec) => {
          if (f.first !== undefined) rec[f.first] = 0
          put(rec, f, Number(code))
        })
      // Every setting has something else than nothing once.
      if (!f.values && !f.bit) tell((rec) => put(rec, f, 90))
    }
  return out
}

function offered(o: Partial<Contribution> & Pick<Contribution, 'file' | 'view'>) {
  const made = contribution({ own: null, heard: records(o.file), label: 'DLEX0000W', ...o })
  return { ...made, file: JSON.parse(made.text) as Partial<ModelFile> & { samples?: FileSample[] } }
}

/** A new machine that is read like the 24-inch dryer, with what its owner has in Home Assistant. */
function similar(marks: Parameters<typeof page>[2] = {}, change: (f: ModelFile) => void = () => {}) {
  const own = { models: ['RX_NEW_US'], extends: 'RC90U2_WW', fields: {} }
  const file = { ...whole(own), notes: undefined } as ModelFile
  change(file)
  return { own, file, view: page(file, { from: 'similar' }, marks) }
}

describe('a new model that is like another one', () => {
  it('has only what was confirmed, and says so', () => {
    const s = similar({
      'course 0x07': { checked: 'yes', seen: true },
      'course 0x02': { from: 'you', seen: true },
      'course 0x04': { checked: 'no', seen: true },
      'course 0x05': { seen: true }, // seen, but nobody said that the name is right
      'state 0x01': { checked: 'yes' },
      'state 0x02': { checked: 'yes' },
      wrinkle_care: { checked: 'yes' },
    })
    const { name, file } = offered(s)
    expect(name).toBe('RX_NEW_US.json')
    expect(file).toMatchObject({ models: ['RX_NEW_US'], name: 'LG DLEX0000W dryer', extends: 'RC90U2_WW' })
    const { fields, state } = s.file
    expect(file.fields?.course?.values).toEqual({
      '0x07': fields.course?.values?.['0x07'],
      '0x02': fields.course?.values?.['0x02'],
    })
    expect(file.fields?.wrinkle_care).toEqual(fields.wrinkle_care)
    // Everything else of the other model is taken away. Only its state and times stay.
    const rest = Object.keys(fields).filter((k) => !['course', 'wrinkle_care'].includes(k))
    expect(rest.length).toBeGreaterThan(3)
    for (const key of rest) expect(file.fields?.[key], key).toBeNull()
    expect(Object.keys(whole(file).fields).sort()).toEqual(['course', 'wrinkle_care'])
    expect(file).not.toHaveProperty('state')
    expect(whole(file).state).toEqual(state)
    // Nothing is said before what it is about.
    expect(Object.keys(file)).toEqual(['models', 'name', 'extends', 'source', 'notes', 'fields', 'samples'])
    expect(file.notes).toMatch(
      /^Of the states, only .+, .+ were confirmed on the machine\. The others are those of RC90U2_WW\. Nobody compared these with the machine: remaining, total, overrides\.$/,
    )
  })

  it('says that nobody compared the time, until someone does', () => {
    const s = similar({ course: { from: 'you' } })
    expect(offered(s).file.notes).toContain('Nobody compared these with the machine: remaining, total, overrides.')
    expect(offer(s.view)).toMatchObject({ ready: true })
    expect(offer(s.view).missing.join()).toContain('Enter the time on the display once.')
    say(s.view, 'remaining', '1:05')
    expect(offer(s.view).missing).toEqual([])
    expect(offered(s).file.notes).toContain('Nobody compared these with the machine: total, overrides.')
    // Cooling is a state that two bytes tell together on that model. Someone saw it.
    say(s.view, 'total', '1:05')
    const heard = records(s.file)
    const [cooling] = (s.file as unknown as { overrides: { when: { at: number; is: string }[] }[] }).overrides
    const rec = [...(heard[0]?.rec ?? [])]
    for (const { at, is } of cooling?.when ?? []) rec[at] = Number(is)
    heard.push({ time: 'then', rec })
    s.view.answers.push({ id: 9, time: 'then', key: 'state', title: 'Status', label: 'Cooling', fits: true })
    expect(offered({ ...s, heard }).file.notes).not.toContain('Nobody compared')
  })

  it('leaves out a place that was only picked by hand', () => {
    const s = similar({ course: { from: 'you' } }, (f) => {
      f.fields.night_dry = { name: 'Night Dry', at: 14, bit: '0x20' }
      f.fields.lint = { name: 'Lint', at: 20 }
    })
    for (const key of ['night_dry', 'lint'])
      Object.assign(s.view.settings.find((x) => x.key === key) ?? {}, { from: 'you' })
    const { checked } = offer(s.view)
    expect(offered(s).file.fields).not.toHaveProperty('night_dry')
    expect(offered(s).file.fields).not.toHaveProperty('lint')
    expect(offer(s.view).missing.join()).toMatch(
      /what night_dry shows once while it’s on.*Enter what the machine shows for lint/,
    )
    // Off alone could be any bit of the record that is 0.
    say(s.view, 'night_dry', 'Off')
    say(s.view, 'lint', '90')
    expect(offered(s).file.fields).not.toHaveProperty('night_dry')
    expect(offered(s).file.fields).toHaveProperty('lint')
    say(s.view, 'night_dry', 'On')
    expect(offered(s).file.fields).toHaveProperty('night_dry')
    expect(offer(s.view)).toMatchObject({ checked: checked + 2 })
  })

  it('leaves out a code whose name is in doubt', () => {
    // One name was saved for two codes, one of them probably a position too early.
    const twice = [{ value: 'cotton', label: 'Cotton', codes: ['0x07', '0x08'] }]
    const slip = (marks: object = {}) =>
      similar({ course: { from: 'you', twice }, ...marks }, (f) => {
        Object.assign(f.fields.course?.values ?? {}, { '0x08': 'cotton' })
      })
    const made = offered(slip()).file
    expect(made.fields?.course?.values).not.toHaveProperty('0x07')
    expect(made.fields?.course?.values).not.toHaveProperty('0x08')
    expect(made.fields?.course?.values).toHaveProperty('0x02')
    expect(made.samples?.every((x) => x.reads.course !== 'cotton')).toBe(true)
    expect(offer(slip().view).missing.join()).toContain('Check course 0x07 and 0x08 at the machine. You named both')
    const checked = offered(slip({ 'course 0x07': { from: 'you', checked: 'yes' } })).file.fields?.course?.values
    expect(checked).toHaveProperty('0x07')
    expect(checked).not.toHaveProperty('0x08')
    // Two names for one code.
    const both = similar({
      course: { from: 'you' },
      'course 0x07': { from: 'you', rivals: [{ value: 'wool', label: 'Wool' }] },
    })
    expect(offered(both).file.fields?.course?.values).not.toHaveProperty('0x07')
    expect(offer(both.view).missing.join()).toContain(
      'Confirm the name of course 0x07 in the check round. It was called cotton and Wool.',
    )
  })

  it('leaves the other model alone if the status is somewhere else', () => {
    const s = similar({ course: { from: 'you' } }, (f) => {
      f.size += 1
      f.state = { ...f.state, at: f.state.at + 1 }
    })
    const { file } = offered(s)
    expect(file).not.toHaveProperty('extends')
    expect(file).toMatchObject({ kind: 'dryer', size: s.file.size, state: { at: s.file.state.at } })
    expect(Object.keys(file.fields ?? {})).toEqual(['course'])
    expect(file.notes).toContain('The others are those of similar models.')
  })

  it('takes away a state that turned out wrong', () => {
    const [wrong = ''] = Object.keys(similar().file.state.values ?? {}).slice(-1)
    const { file } = offered(similar({ [`state ${wrong}`]: { checked: 'no' }, course: { from: 'you' } }))
    expect(file.state?.values).not.toHaveProperty(wrong)
    expect(Object.keys(file.state?.values ?? {}).length).toBeGreaterThan(2)
  })

  it('doesn’t offer a place that was only guessed', () => {
    const open = similar({ course: { from: 'you' }, dry_level: { from: 'you', certainty: 'open' } })
    expect(offered(open).file.fields?.dry_level).toBeNull()
    const checked = similar({
      dry_level: { from: 'you', certainty: 'open' },
      'dry_level 0x01': { from: 'you', checked: 'yes' },
    })
    expect(offered(checked).file.fields?.dry_level?.values).toHaveProperty('0x01')
    const few = similar({ course: { from: 'you', certainty: 'likely' } })
    expect(offered(few).file.notes).toContain('Found with few answers: course.')
  })

  it('names the codes that nobody could name', () => {
    const s = similar({ course: { from: 'you' }, 'course 0x05': { seen: true } })
    const code = s.view.settings.find((x) => x.key === 'course')?.codes.find((c) => c.code === '0x05')
    Object.assign(code ?? {}, { value: null })
    const { file } = offered(s)
    expect(file.fields?.course?.values).not.toHaveProperty('0x05')
    expect(file.notes).toContain('Codes without a name: course 0x05.')
  })
})

describe('a model that has a file', () => {
  const DRYER = 'UDV_TI4441_US'

  it('comes back as it was if nothing is new', () => {
    // Also all that it can't show, such as how the machine is asked for its status.
    for (const m of knownModels()) {
      const { text } = offered({ file: m, view: page(m, { from: 'model' }) })
      expect(JSON.parse(text), m.models[0]).toEqual(raw(m.models[0] ?? ''))
    }
  })

  it('comes back as it was if it was only just offered, with every kind of note', () => {
    // As the maintainer has it after adding it, when the tests above go through every file.
    const s = similar({
      course: { from: 'you', certainty: 'likely' },
      dry_level: { from: 'you', certainty: 'likely' },
      'state 0x01': { checked: 'yes' },
      'course 0x05': { from: 'you', seen: true },
    })
    const code = s.view.settings.find((x) => x.key === 'course')?.codes.find((c) => c.code === '0x05')
    Object.assign(code ?? {}, { value: null })
    const first = offered(s)
    for (const note of [
      'Of the states',
      'Nobody compared',
      'Codes without a name',
      'Found with few answers: course, dry_level.',
    ])
      expect(first.file.notes).toContain(note)
    const all = files().set('RX_NEW_US', first.file)
    const file = whole(first.file, all as Map<string, ModelFile>)
    const again = (marks: Parameters<typeof page>[2] = {}) => {
      const view = page(file, { from: 'model' }, marks)
      return JSON.parse(contribution({ file, own: null, view, heard: records(file), label: 'DLEX0000W' }, all).text)
    }
    expect(again()).toEqual(first.file)
    // Someone else confirms one course, which proves little, and then several.
    const others = (...codes: string[]) =>
      again(Object.fromEntries(codes.map((c) => [`course ${c}`, { checked: 'yes' }])))
    expect(others('0x07').notes).toBe(first.file.notes)
    expect(others('0x07', '0x02').notes).toContain('Found with few answers: dry_level.')
  })

  it('keeps the names that it got in the project', () => {
    const typed = (f: ModelFile) => {
      f.fields.course = { at: 5, values: { '0x05': 'Heavy Duty', '0x20': 'Nonna’s Quilt' } }
      f.fields.water_level = { name: 'Water level', at: 15, values: { '0x01': 'Low', '0x02': 'Middle' } }
      f.fields.lint = { name: 'Lint', at: 20 }
    }
    const from = { from: 'you' } as const
    const s = similar({ course: from }, typed)
    const mine = (view: View) => {
      for (const key of ['water_level', 'lint']) {
        const setting = view.settings.find((x) => x.key === key)
        Object.assign(setting ?? {}, from)
        for (const c of setting?.codes ?? []) Object.assign(c, from)
      }
      say(view, 'lint', '90')
      return view
    }
    mine(s.view)
    const first = offered(s).file
    expect(first.fields?.course?.values).toEqual({ '0x05': 'heavy_duty', '0x20': 'Nonna’s Quilt' })
    // The maintainer calls the settings something else, gives one another key, and knows one more code.
    const { water_level, lint, ...rest } = first.fields ?? {}
    const known = {
      ...first,
      fields: {
        ...rest,
        water_level: { ...water_level, name: 'Water amount', values: { ...water_level?.values, '0x04': 'Max' } },
        lint_filter: { ...lint, name: 'Lint filter' },
      },
    }
    const all = files().set('RX_NEW_US', known as never)
    // The owner's own file still has what was typed, and one more course.
    const next = similar({ course: from }, (f) => {
      typed(f)
      Object.assign(f.fields.course?.values ?? {}, { '0x21': 'Old jeans' })
    })
    const { text } = contribution(
      { ...next, view: mine(next.view), heard: records(next.file), label: 'DLEX0000W' },
      all,
    )
    const second = JSON.parse(text)
    expect(second.fields.water_level).toEqual(known.fields.water_level)
    expect(second.fields.lint_filter).toEqual(known.fields.lint_filter)
    expect(second.fields).not.toHaveProperty('lint')
    expect(second.fields.course.values).toEqual({ '0x05': 'heavy_duty', '0x20': 'Nonna’s Quilt', '0x21': 'Old jeans' })
    expect(second.samples.map((x: FileSample) => x.reads.course)).toContain('heavy_duty')
    expect(text).not.toContain('Heavy Duty')
  })

  it('gets one more course, and nothing else changes', () => {
    const file = copy(known(DRYER))
    file.fields.course = {
      ...(file.fields.course as FieldFile),
      values: { ...file.fields.course?.values, '0x7B': 'Old jeans' },
    }
    const view = page(file, { from: 'model' }, { 'course 0x7B': { from: 'you', seen: true } })
    const { file: made, text } = offered({ file, view, label: '' })
    const was = raw(DRYER)
    const { samples = [], ...rest } = made
    was.fields.course.values['0x7B'] = 'Old jeans'
    expect(rest).toEqual(was)
    expect(samples).toMatchObject([{ reads: { course: 'Old jeans' } }])
    // Only that line and the sample differ from the file that is there.
    const now = text.split('\n')
    const before = readFileSync(join(FOLDER, `${DRYER}.json`), 'utf8').split('\n')
    expect(before.filter((line) => !now.includes(line)).length).toBeLessThanOrEqual(3)
  })

  it('keeps what an older file of the user doesn’t have', () => {
    const file = copy(known(DRYER))
    file.fields = { course: { ...(file.fields.course as FieldFile), values: { '0x03': 'cotton' } } }
    const { file: made } = offered({
      file,
      view: page(file, { from: 'you' }),
      own: { models: [DRYER], fields: file.fields },
    })
    const was = raw(DRYER)
    was.fields.course.values['0x03'] = 'cotton'
    expect(made.fields).toEqual(was.fields)
    expect(made.source).toBe(`${was.source}${was.source.endsWith('.') ? ' ' : '. '}Checked on an LG DLEX0000W.`)
  })

  it('loses a name that is wrong', () => {
    const file = known(DRYER)
    const { file: made } = offered({ file, view: page(file, { from: 'model' }, { 'course 0x03': { checked: 'no' } }) })
    expect(made.fields?.course?.values).not.toHaveProperty('0x03')
    expect(Object.keys(made.fields?.course?.values ?? {})).toHaveLength(
      Object.keys(file.fields.course?.values ?? {}).length - 1,
    )
  })

  it('gets a file of its own if it shares one, with only what is different', () => {
    const file = copy(known('RC90U2_WW'))
    file.fields.course = {
      ...(file.fields.course as FieldFile),
      values: { ...file.fields.course?.values, '0x7B': 'Old jeans' },
    }
    const view = page(file, { from: 'model' }, { 'course 0x7B': { from: 'you' } })
    const { name, file: made } = offered({ file, view, model: 'RC90V9_WW' })
    expect(name).toBe('RC90V9_WW.json')
    expect(made).toMatchObject({ models: ['RC90V9_WW'], extends: 'RC90U2_WW' })
    expect(Object.keys(made.fields ?? {})).toEqual(['course'])
    expect(whole(made).fields).toEqual(file.fields)
  })
})

describe('samples', () => {
  const machine = () =>
    similar({ course: { from: 'you' }, state: { checked: 'yes' }, wrinkle_care: { checked: 'yes' } })

  it('has every confirmed code, and reads what the integration reads', () => {
    const s = machine()
    const { file } = offered(s)
    const samples = file.samples ?? []
    const now = whole(file)
    const codes = (key: string, f?: FieldFile | null) =>
      new Set(samples.filter((x) => key in x.reads).map((x) => (f ? codeOf(f, [...Buffer.from(x.data, 'hex')]) : -1)))
    for (const key of ['state', 'course']) {
      const f = key === 'state' ? now.state : now.fields[key]
      expect([...codes(key, f)].sort(), key).toEqual(
        Object.keys(f?.values ?? {})
          .map(Number)
          .sort(),
      )
    }
    expect(new Set(samples.map((x) => x.reads.wrinkle_care))).toEqual(new Set([true, false, undefined]))
    for (const { data, reads } of samples) {
      const rec = [...Buffer.from(data, 'hex')]
      for (const [key, f] of [['state', now.state] as const, ['course', now.fields.course] as const])
        if (f && key in reads) expect(reads[key], key).toBe(table(f)[codeOf(f, rec)])
    }
  })

  it('needs few records, and no more than one for each code', () => {
    const s = machine()
    const heard = records(s.file)
    const samples = offered({ ...s, heard }).file.samples ?? []
    // Together they have everything, and without any one of them something is missing.
    const has = (list: FileSample[]) => new Set(list.flatMap((x) => Object.entries(x.reads).map(String)))
    const codes = new Set(samples.map((x) => x.data))
    expect(codes.size).toBe(samples.length)
    expect(samples.length).toBeLessThan(heard.length)
    const course = s.file.fields.course as FieldFile
    // A record with a state and a course that are both new is better than one for each.
    const both = heard.map((h) => ({ ...h, rec: [...h.rec] }))
    const names = Object.keys(course.values ?? {}).map(Number)
    both.forEach((h, i) => {
      put(h.rec, course, names[i % names.length] ?? 0)
    })
    const fewer = offered({ ...s, heard: both }).file.samples ?? []
    expect(fewer.length).toBeLessThan(samples.length)
    expect(has(fewer).size).toBeGreaterThanOrEqual(names.length)
  })

  it('doesn’t claim what nobody confirmed', () => {
    const { file } = offered(similar({ 'course 0x07': { checked: 'yes' } }))
    expect(file.samples).toHaveLength(1)
    expect(Object.keys(file.samples?.[0]?.reads ?? {})).toEqual(['course'])
  })

  it('leaves out records with something private in their bytes', () => {
    const s = machine()
    const id = '0a1b2c3d-4e5f-4a6b-8c7d-02005e102030'
    const secret = [id, 'Casa Example', 'ab']
    const { size } = s.file
    const all = offered({ ...s, secret }).file.samples ?? []
    expect(all, 'two letters are in some record by chance').toEqual(offered(s).file.samples)
    for (const bytes of [
      Buffer.from('02005e102030', 'hex'),
      Buffer.from(id.replaceAll('-', ''), 'hex'),
      Buffer.from('CASA EXAMPLE'),
    ]) {
      // Each course once with it and once without.
      const heard = records(s.file).flatMap((h) => {
        const rec = [...h.rec]
        rec.splice(size - bytes.length, bytes.length, ...bytes)
        return [{ time: h.time, rec }, h]
      })
      const { text, file } = offered({ ...s, heard, secret })
      expect(text).not.toContain(bytes.toString('hex'))
      expect(file.samples?.length).toBeGreaterThan(5)
      const only = heard.filter((_, i) => i % 2 === 0)
      expect(offered({ ...s, heard: only, secret }).file).not.toHaveProperty('samples')
    }
  })

  it('leaves out records of another size, and those that say nothing', () => {
    const s = machine()
    const short = records(s.file).map((h) => ({ ...h, rec: h.rec.slice(1) }))
    expect(offered({ ...s, heard: short }).file).not.toHaveProperty('samples')
    s.file.ignore = [Array(s.file.size).fill('??').with(0, '00').join(' ')]
    const read = offered(s).file.samples ?? []
    expect(read.length).toBeGreaterThan(0)
    expect(read.every((x) => !x.data.startsWith('00'))).toBe(true)
  })
})

describe('from the page', () => {
  const start = (base: string, change: (f: ModelFile) => void = () => {}) => {
    const file = copy(known(base))
    file.models = ['RX_NEW_US']
    change(file)
    const listed = { name: base, file: known(base), stateOnly: false }
    const bench = new Workbench({
      model: 'RX_NEW_US',
      kind: file.kind,
      base: base === 'RC90U2_WW' ? listed : null,
      own: null,
      known: knownModels(),
      names: names(),
      kept: null,
    })
    const heard: Heard[] = []
    const show = (set: Record<string, number>) => {
      const rec = [...(heard.at(-1)?.rec ?? Array(file.size).fill(0))]
      for (const [key, code] of Object.entries(set)) {
        const f = key === 'state' ? file.state : key === 'remaining' ? file.remaining : file.fields[key]
        if (f) put(rec, f, code)
      }
      const one = { time: new Date(Date.UTC(2026, 0, 1, 10, heard.length)).toISOString(), rec }
      heard.push(one)
      bench.hear([one])
    }
    const made = () => {
      const all = bench.file()
      if (!all) throw new Error('nothing to offer')
      return offered({ file: all, own: bench.ownFile('2026-01-01'), view: bench.view(), heard })
    }
    return { bench, show, made }
  }

  it('offers what was checked, even if nothing had to be changed for that', () => {
    const { bench, show, made } = start('RC90U2_WW')
    show({ state: 1, remaining: 60, course: 0x07 })
    expect(offer(bench.view()).ready).toBe(false)
    bench.check('course', '0x07', true)
    bench.check('state', '0x01', true)
    // A switch that is off, and is said to be off, could be any bit.
    bench.answer('child_lock', false)
    expect(offer(bench.view())).toMatchObject({ ready: true, checked: 2 })
    const { file } = made()
    expect(file).toMatchObject({ models: ['RX_NEW_US'], extends: 'RC90U2_WW' })
    expect(file).not.toHaveProperty('state')
    expect(file).not.toHaveProperty('total')
    expect(Object.keys(whole(file).fields)).toEqual(['course'])
    expect(file.samples?.map((x) => x.reads)).toEqual([{ state: 'idle', course: 'cotton' }])
    expect(file.notes).toContain('only Idle 0x01 was confirmed')
    show({ child_lock: 1 })
    bench.answer('child_lock', true)
    expect(Object.keys(whole(made().file).fields).sort()).toEqual(['child_lock', 'course'])
  })

  it('offers the names that were given, and none that were guessed', { timeout: 30_000 }, () => {
    const { bench, show, made } = start('RC90U2_WW')
    for (const [i, name] of ['Normal', 'Towels', 'Nonna’s Quilt'].entries()) {
      show({ state: 1, remaining: 40 + i * 13, course: 0x20 + i })
      bench.answer('course', name)
    }
    show({ course: 0x07 }) // seen, and named as on the other model
    const { file, text, name } = made()
    const { fields } = whole(file)
    expect(fields.course?.values).toMatchObject({ '0x20': 'normal', '0x22': 'Nonna’s Quilt' })
    expect(fields.course?.values).not.toHaveProperty('0x07')
    expect(problems(text)).toEqual([])
    if (python) expect(checked(name, text)).toMatchObject({ status: 0 })
  })
})

describe('a machine whose time can’t be found', () => {
  const made = (o: Partial<Report> = {}) => {
    const s = similar({ course: { from: 'you' }, dry_level: { from: 'you', certainty: 'open' } })
    const heard = records(s.file)
    const answers = heard
      .slice(0, 3)
      .map(({ time, rec }, i): Answer => ({ id: i, time, rec, key: 'course', value: `Old ${i}` }))
    answers.push({ ...(answers[0] as Answer), id: 8, key: 'remaining', value: 65 })
    answers.push({ ...(answers[0] as Answer), id: 9, value: 'Old 9' })
    const view = { ...s.view, needs: ['remaining' as const] }
    return { heard, ...report({ model: 'RX_NEW_US', kind: 'dryer', label: 'dlex0000w', view, answers, heard, ...o }) }
  }

  it('can be sent in an issue, with every name and its record', () => {
    const { name, text, heard } = made()
    const file = JSON.parse(text)
    expect(name).toBe('RX_NEW_US-unfinished.json')
    expect(file).toMatchObject({ models: ['RX_NEW_US'], name: 'LG DLEX0000W dryer', kind: 'dryer' })
    expect(file.unfinished).toContain('couldn’t find the time remaining')
    expect(file.samples).toHaveLength(4)
    const first = Buffer.from(heard[0]?.rec ?? []).toString('hex')
    expect(file.samples[0]).toEqual({ data: first, reads: { course: 'Old 0', remaining: 65 } })
    expect(file.samples[3]).toEqual({ data: first, reads: { course: 'Old 9' } })
    expect(new Set(file.records)).toEqual(new Set(heard.map((h) => Buffer.from(h.rec).toString('hex'))))
    expect(file.found.course.bytes).toEqual([similar().file.fields.course?.at])
    expect(file.found).not.toHaveProperty('dry_level')
    expect(problems(text)).toEqual([])
  })

  it('has nothing private', () => {
    const address = '02005e102030'
    const rec = [...Buffer.from(`${address}${'00'.repeat(19)}`, 'hex')]
    const answers = [{ id: 1, time: '', rec, key: 'course', value: 'Wool' }]
    const { text } = made({ heard: [{ time: '', rec }], answers, secret: ['02:00:5e:10:20:30'] })
    expect(text).not.toContain(address)
    expect(problems(made({ label: 'dlex0000w 305kwxy1z234' }).text).join()).toContain('a serial number')
    const named = { ...(answers[0] as Answer), value: 'nas.lan' }
    expect(problems(made({ answers: [named] }).text).join()).toContain('the name of a server')
  })
})

describe('a second offer of the same machine', () => {
  it('is the same, whatever the order in which things were heard', () => {
    const s = similar({ course: { from: 'you' }, state: { checked: 'yes' }, child_lock: { checked: 'yes' } })
    const first = offered(s)
    const mixed = { ...s, view: { ...s.view, settings: [...s.view.settings].reverse() } }
    mixed.file = { ...s.file, fields: Object.fromEntries(Object.entries(s.file.fields).reverse()) }
    expect(offered({ ...mixed, heard: records(s.file).reverse() }).text).toBe(first.text)
  })

  it('adds to what the project has by then', () => {
    const codes = ['0x02', '0x05', '0x07']
    const s = similar({
      ...Object.fromEntries(codes.map((c) => [`course ${c}`, { checked: 'yes' }])),
      'state 0x01': { checked: 'yes' },
      child_lock: { checked: 'yes' },
    })
    const first = offered(s)
    const all = files().set('RX_NEW_US', { ...first.file, notes: `${first.file.notes} The dial was hard to read.` })
    // Somebody has the same machine, and finds two more courses and a state.
    const file = whole(first.file, all as Map<string, ModelFile>)
    const course = file.fields.course as FieldFile
    const next = {
      ...file,
      fields: {
        ...file.fields,
        course: { ...course, values: { ...course.values, '0x30': 'Old jeans', '0x31': 'wool' } },
      },
    }
    const view = page(
      next,
      { from: 'model' },
      {
        'course 0x30': { from: 'you' },
        'course 0x31': { from: 'you' },
        'state 0x02': { checked: 'yes' },
      },
    )
    const { text } = contribution({ file: next, own: null, view, heard: records(next), label: 'DLEX0001B' }, all)
    const now = JSON.parse(text)
    expect(now.samples.slice(0, first.file.samples?.length)).toEqual(first.file.samples)
    expect(now.samples.length).toBe((first.file.samples?.length ?? 0) + 3)
    expect(now.name).toBe('LG DLEX0000W dryer')
    expect(now.source).toMatch(/ Checked on an LG DLEX0001B\.$/)
    expect(now.notes).toBe(
      'The dial was hard to read. Of the states, only Idle 0x01, Drying 0x02 were confirmed on the machine. The others are those of RC90U2_WW. Nobody compared these with the machine: remaining, total, overrides.',
    )
    const lines = text.split('\n')
    const gone = first.text.split('\n').filter((line) => !lines.includes(line))
    expect(gone.length, gone.join('\n')).toBeLessThanOrEqual(3)
    // And once more, with nothing new, nothing changes.
    all.set('RX_NEW_US', now)
    expect(contribution({ file: next, own: null, view, heard: records(next), label: 'DLEX0001B' }, all).text).toBe(text)
  })
})

describe('how it is written', () => {
  it('looks like the files that are there', () => {
    // Two were wrapped by hand in one place.
    const byHand = ['RC90U2_WW.json', 'Y_VB_Y___W.B32QEUK.json']
    for (const name of readdirSync(FOLDER)) {
      const text = readFileSync(join(FOLDER, name), 'utf8')
      expect(JSON.parse(format(JSON.parse(text))), name).toEqual(JSON.parse(text))
      if (!byHand.includes(name) && !text.includes('"samples"')) expect(format(JSON.parse(text)), name).toBe(text)
    }
  })
})

describe('what is missing', () => {
  it('is said in sentences', () => {
    const { view } = similar()
    expect(offer(view)).toMatchObject({ ready: false, checked: 0 })
    expect(offer(view).unchecked).toBeGreaterThan(20)
    expect(offer({ ...view, settings: [], needs: ['state', 'remaining'] }).missing).toHaveLength(3)
    for (const text of offer({ ...view, needs: ['state', 'remaining'] }).missing) expect(text).toMatch(/^[A-Z].+\.$/)
  })

  it('is nothing once a course was confirmed', () => {
    const { view } = similar({ 'course 0x07': { checked: 'yes' }, 'course 0x02': { from: 'you' } })
    say(view, 'remaining', '1:05')
    expect(offer(view)).toMatchObject({ ready: true, missing: [], checked: 3 })
    expect(offer(similar({ course: { from: 'you', certainty: 'open' } }).view)).toMatchObject({
      ready: false,
      checked: 0,
    })
    // What would be nice to have doesn't stop anyone.
    const better = copy(view)
    better.answers.push({ id: 1, time: '', key: 'course', title: 'Course', label: 'Wool', fits: false })
    const last = better.settings.find((s) => s.key === 'course')?.codes.at(-1)
    Object.assign(last ?? {}, { value: null, seen: true })
    expect(offer(better)).toMatchObject({ ready: true })
    expect(offer(better).missing).toHaveLength(2)
    expect(offer(better).missing[0]).toContain(`course ${last?.code}`)
    // Of a known model the courses have names. One check of anything makes it worth offering.
    const file = known('UDV_TI4441_US')
    expect(offer(page(file, { from: 'model' })).ready).toBe(false)
    expect(offer(page(file, { from: 'model' }, { 'state 0x01': { checked: 'yes' } })).ready).toBe(true)
  })
})

describe('the address on GitHub', () => {
  const NEW =
    'https://github.com/tylerfeldstein/lg-laundry-local/new/main/custom_components/lg_laundry/appliances/models'

  it('brings the text along, in any language', () => {
    const text = '{"a": "Blåbær & Größe + 50% #1 = 綿\\n 🧺"}\n'
    const { url, whole: all } = pullRequest('RX_NEW_US.json', text)
    expect(all).toBe(true)
    expect(url.startsWith(`${NEW}?`)).toBe(true)
    expect(url).toMatch(/^[\x21-\x7e]+$/)
    expect(url).not.toContain('#')
    const { searchParams } = new URL(url)
    expect([...searchParams]).toEqual([
      ['filename', 'RX_NEW_US.json'],
      ['value', text],
    ])
  })

  it('leaves a long text out, counted as it is encoded', () => {
    const longest = (letter: string) => {
      let n = 0
      while (pullRequest('A.json', letter.repeat(n + 1)).whole) n++
      const { url } = pullRequest('A.json', letter.repeat(n))
      expect(url.length).toBeLessThan(8000)
      expect(encodeURIComponent(url).length).toBeLessThanOrEqual(7500)
      return n
    }
    expect(longest('a')).toBeGreaterThan(6500)
    // Nine characters each in the address, and more while signing in.
    expect(longest('綿')).toBeLessThan(500)
    const { url, whole: all } = pullRequest('A.json', 'a'.repeat(9000))
    expect({ url, all }).toEqual({ url: `${NEW}?filename=A.json`, all: false })
  })

  it('edits the file of a model that has one', () => {
    expect(pullRequest('F_V7_Y___W.A__EEUS.json', '{}')).toEqual({
      url: `${NEW.replace('/new/', '/edit/')}/F_V7_Y___W.A__EEUS.json`,
      whole: false,
    })
  })
})

describe('nothing private', () => {
  const file = (name: string) =>
    format({
      models: ['RX_NEW_US'],
      name: 'LG DLEX0000W dryer',
      extends: 'RC90U2_WW',
      fields: { course: { at: 5, values: { '0x01': name } } },
      samples: [{ data: '00'.repeat(20), reads: { course: name } }],
    })

  it('finds nothing in the files that are there and in what is made here', () => {
    for (const name of readdirSync(FOLDER)) expect(problems(readFileSync(join(FOLDER, name), 'utf8')), name).toEqual([])
    const s = similar({ course: { from: 'you' }, state: { checked: 'yes' } })
    expect(problems(offered(s).text)).toEqual([])
    // People type it in small letters too. Not every country has six letters.
    for (const label of ['F4WV709P1E.ABWQPDG', 'f4wv709p1e.abwqpdg', 'F4J6VY2W.ABWPDG']) {
      const { text, file } = offered({ ...s, label })
      expect(problems(text), label).toEqual([])
      expect(file.name).toBe(`LG ${label.toUpperCase()} dryer`)
    }
    expect(problems(offered({ ...s, label: 'dlex0000w 305kwxy1z234' }).text).join()).toContain('a serial number')
    const names = [
      'Normal',
      'Nonna’s Quilt',
      'Baby 60 °C',
      '1:30',
      '40-60',
      'Größe L',
      '綿 60',
      'Smart Wi-Fi',
      'Perm. Press',
      'Cotton+',
      '20/60 min.',
      'Perm.Press',
      'T.Shirt',
      'Baby.Care',
      'Tag.Nacht',
      '120minutes',
    ]
    for (const name of names) expect(problems(file(name)), name).toEqual([])
  })

  it.each([
    ['an e-mail address', 'Ask ann.example+wash@example.org'],
    ['the id of a machine', 'x 01234567-89AB-cdef-0123-456789abcdef'],
    ['the id of a machine', '0123456789abcdef0123456789abcdef'],
    ['the hardware address', 'Washer (02:00:5e:10:20:30)'],
    ['the hardware address', '02-00-5E-10-20-30'],
    ['the hardware address', '02005E102030'],
    ['the address of a device in a network', 'Cotton 192.0.2.17'],
    ['the address of a device in a network', 'Cotton １９２.0.2.17'], // full-width digits
    ['the address of a device in a network', '192.0.\u200b2.17'], // something invisible in between
    ['the address of a device in a network', 'fe80::1ff:fe23:4567:890a'],
    ['the address of a device in a network', '2001:db8:0:0:0:0:0:1'],
    ['the name of a server', 'nas.lan'],
    ['the name of a server', 'homeassistant.local'],
    ['the name of a server', 'NAS.LAN'],
    ['the name of a server', 'nas.mueller.De'],
    ['a space instead of the dot is enough', 'Perm.press'],
    ['a web address', 'http://homeassistant:8123'],
    ['the name of a Wi-Fi', 'SSID Nonna'],
    ['the name of a Wi-Fi', 'Wi-Fi: Nonna'],
    ['the name of a Wi-Fi', 'NETGEAR'],
    ['a serial number', 'DLEX0000W 305KWXY1Z234'],
    ['a serial number', 'dlex0000w 305kwxy1z234'],
  ])('finds %s in a name', (what, name) => {
    const found = problems(file(name))
    expect(found).toHaveLength(1)
    expect(found[0]).toContain(what)
    // Wherever it was typed.
    for (const other of [
      { name },
      { notes: name },
      { models: [name] },
      { fields: { new_one: { at: 3, name } } },
      { samples: [{ data: '00', reads: { [name]: 1 } }] },
    ])
      expect(problems(JSON.stringify({ models: ['A'], fields: {}, ...other })).join(), JSON.stringify(other)).toContain(
        what,
      )
  })

  it('knows the Wi-Fi and the servers that the setup was told', () => {
    expect(problems(file('Quilts of Casa Example'))).toEqual([])
    addPrivate('Casa Example')
    expect(problems(file('Quilts of Casa Example'))).toHaveLength(1)
    // A course that has the name of the Wi-Fi is still a course.
    addPrivate('Delicates')
    expect(problems(file('delicates'))).toEqual([])
  })

  it('finds invisible characters, and files that are broken', () => {
    expect(problems(file('Cot\u200bton'))[0]).toContain('can’t be seen')
    expect(problems('{"models": ')).toHaveLength(1)
    expect(problems('[]')).toHaveLength(1)
    expect(problems('{"models": [], "fields": 1, "samples": [{"data": "xyz", "reads": {}}]}')).toHaveLength(3)
  })
})

/** What the maintainer runs, for any number of files. */
const checkAll = (texts: Record<string, string>) => {
  const folder = mkdtempSync(join(tmpdir(), 'laundry-model-'))
  try {
    for (const [name, text] of Object.entries(texts)) writeFileSync(join(folder, name), text)
    const tool = join(import.meta.dirname, '../../dev/check-model.py')
    const args = ['-B', tool, ...Object.keys(texts).map((name) => join(folder, name))]
    const { status, stdout, stderr } = spawnSync('python3', args, { encoding: 'utf8' })
    return { status, said: stdout + stderr }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}
const checked = (name: string, text: string) => checkAll({ [name]: text })
const python = spawnSync('python3', ['-c', 'import sys; sys.exit(sys.version_info < (3, 12))']).status === 0

describe.runIf(python)('the maintainer’s check', { timeout: 30_000 }, () => {
  it('finds that the integration reads every offered file and its samples the same way', () => {
    const texts = knownModels().map((m) => {
      const { name, text, file } = offered({ file: m, view: page(m, { from: 'model', checked: 'yes' }) })
      expect(file.samples?.length, name).toBeGreaterThan(5)
      return [name, text]
    })
    const { status, said } = checkAll(Object.fromEntries(texts))
    expect(said).not.toContain('Wrong:')
    expect(said.split('None in how it is read')).toHaveLength(texts.length + 1)
    expect(status).toBe(0)
  })

  it('accepts a new model, and lists its new names', () => {
    const s = similar({ course: { from: 'you' }, state: { checked: 'yes' } }, (f) => {
      f.fields.course = { at: 5, values: { '0x07': 'normal', '0x20': 'Nonna’s Quilt' } }
      f.fields.water_level = { name: 'Water level', at: 15, mask: '0xF0' }
    })
    Object.assign(s.view.settings.find((x) => x.key === 'water_level') ?? {}, { from: 'you' })
    say(s.view, 'water_level', '4')
    const { name, text } = offered({ ...s, label: 'F4WV709P1E.ABWQPDG' })
    const { status, said } = checked(name, text)
    expect(status, said).toBe(0)
    expect(said).toContain("New name for course 0x20: 'Nonna’s Quilt'")
    expect(said).toContain('New setting water_level (Water level), a number')
    expect(said).toContain('Add RX_NEW_US to the list')
    expect(said).toContain('Course: 2 of 2 codes shown')
  })

  it.each([
    ['is also in RC90U2_WW.json', { models: ['RC90V9_WW'] }, 'RC90V9_WW.json'],
    ['has to be called RX_NEW_US.json', {}, 'mine.json'],
    ['is heavy_duty', { fields: { course: { at: 5, values: { '0x01': 'Heavy Duty' } } } }],
    ['is the setting water_plus', { fields: { more: { at: 9, bit: '0x01', name: 'Water Plus' } } }],
    ['sample 1', { samples: [{ data: '00'.repeat(25), reads: { state: 'idle' } }] }],
    ['the name of a server', { notes: 'See nas.lan' }],
    ['a serial number', { name: 'LG DLEX0000W 305KWXY1Z234' }],
    ["can't be used", { fields: { course: { at: 99, values: { '0x01': 'normal' } } } }],
    ['would be sent to the machine', { request: 'F0ED00' }],
  ])('finds that something %s', (what, change, name = 'RX_NEW_US.json') => {
    const file = { models: ['RX_NEW_US'], extends: 'RC90U2_WW', fields: {}, ...change }
    const { status, said } = checked(name, JSON.stringify(file))
    expect(said.toLowerCase()).toContain(what.toLowerCase())
    expect(status).toBe(1)
  })

  it('doesn’t let a file write to the terminal, or stop it', () => {
    const file = { models: ['RX_NEW_US'], extends: 'RC90U2_WW', fields: {}, notes: '\u001b[2J all is well' }
    const { status, said } = checked('RX_NEW_US.json', JSON.stringify(file))
    expect(said).not.toContain('\u001b')
    expect(status).toBe(1)
    const broken = ['[]', '{', '{"models": 1}', '{"models": ["A"], "fields": []}', '['.repeat(100_000)]
    const all = checkAll(Object.fromEntries(broken.map((text, i) => [`${i}.json`, text])))
    expect(all.said.split("It can't be used")).toHaveLength(broken.length + 1)
    expect(all.said).not.toContain('Traceback')
    expect(all.status).toBe(1)
  })

  it('finds a code that is there twice, which JSON would pass over', () => {
    const { status, said } = checked(
      'RX_NEW_US.json',
      '{"models": ["RX_NEW_US"], "models": ["RX_NEW_US"], "fields": {}}',
    )
    expect(said).toContain('models is in it twice')
    expect(status).toBe(1)
  })
})
