// The codes of a machine in the browser's setup: reading them, naming one, and working out a setting, with a simulated panel.
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { config } from '../src/config.ts'
import { added, look, named, ownFile } from '../src/decoding/codes.ts'
import { knownModels, type ModelFile, modelFile, whole } from '../src/decoding/models.ts'
import { Codes } from '../src/web/codes.ts'
import { type HomeAssistant, type Machine, Refused } from '../src/web/home.ts'
import type { CodesState, DecodingState } from '../src/web/state.ts'
import { Simulated, words } from './panel.ts'

const DRYER = 'UDV_TI4441_US'
const dryer = knownModels().find((m) => m.models[0] === DRYER) as ModelFile
const ID = '01234567-89ab-cdef-0123-456789abcdef'

let captures = ''
const kept = config.capturesDir
beforeEach(() => {
  captures = mkdtempSync(join(tmpdir(), 'laundry-codes-'))
  config.capturesDir = captures
})
afterEach(() => {
  config.capturesDir = kept
  rmSync(captures, { recursive: true, force: true })
})

/** Home Assistant with a machine whose panel someone uses. `file`: what it really speaks. */
function start(file: ModelFile, about: Partial<Machine> = {}, old = false) {
  const panel = new Simulated(file, 5)
  const machine: Machine = {
    id: ID,
    name: 'Nonna’s dryer',
    type: file.kind,
    model: DRYER,
    prefix: 'dryer',
    added_here: true,
    connected: true,
    state: 'idle',
    remaining: null,
    total: null,
    model_file: DRYER,
    listed: true,
    own_file: false,
    ...about,
  }
  const records: { number: number; time: string; data: string }[] = []
  let own: Partial<ModelFile> | null = null
  let asked = 0
  const cycle = { runs: false }
  const report = async () => {
    // A cycle gets on by itself, but slower than anyone answers.
    if (cycle.runs && ++asked % 15 === 0) await panel.wait()
    const data = Buffer.from(panel.rec).toString('hex')
    if (records.at(-1)?.data !== data)
      records.push({ number: records.length + 1, time: '2026-01-01T10:00:00.123Z', data })
  }
  const ha = {
    records: async (_: string, after: number) => {
      await report()
      return { age: 0, last: records.length, records: records.filter((r) => r.number > after) }
    },
    appliances: async () => ({
      appliances: [{ ...machine, own_file: !!own, listed: !!own || machine.listed }],
      new: [],
    }),
    saveModel: async (now: Partial<ModelFile>) => {
      own = JSON.parse(JSON.stringify(now))
    },
    ownModel: async () => {
      if (old) throw new Refused('Home Assistant answered 405', '405')
      return own
    },
    forgetModel: async () => {
      own = null
    },
  } as unknown as HomeAssistant
  let state: CodesState | undefined
  const codes = new Codes(
    ha,
    machine,
    (now) => {
      state = now
    },
    0.004,
  )
  return { panel, cycle, codes, ha, machine, now: () => state as CodesState, own: () => own }
}

describe('reading', () => {
  it('shows what each code means, and the ones without a name', async () => {
    const { panel, codes, now } = start(dryer)
    panel.set('course', 0x03)
    await codes.open()
    expect(now().known).toBe('listed')
    expect(now().readings.find((r) => r.key === 'course')).toMatchObject({ value: 'Normal', code: '0x03' })
    expect(now().readings.find((r) => r.key === 'state')).toMatchObject({ value: 'Idle', code: '0x01' })
    expect(now().unnamed).toEqual([])
    panel.set('course', 0x7b)
    await codes.poll()
    expect(now().unnamed).toMatchObject([{ key: 'course', title: 'Course', code: '0x7B', now: true }])
    panel.set('course', 0x03)
    await codes.poll()
    expect(now().unnamed).toMatchObject([{ code: '0x7B', now: false }])
    expect(now().bytes).toHaveLength(dryer.size)
    expect(now().bytes[5]).toMatchObject({ of: 'Course', changes: true })
  })

  it('takes the codes for nothing set for what they are', () => {
    const rec = Array(dryer.size).fill(0)
    rec[8] = 0xff
    expect(look(dryer, [{ time: '', rec }], words).unnamed).toEqual([])
    // A record of another size isn't this model's.
    expect(look(dryer, [{ time: '', rec: [...rec, 0] }], words).readings).toEqual([])
  })

  it('reads every known model as its file says', () => {
    for (const m of knownModels()) {
      const panel = new Simulated(m, 2)
      const { readings } = look(m, [{ time: '', rec: panel.rec }], words)
      expect(readings.find((r) => r.key === 'state')?.value, m.models[0]).toBe('Idle')
    }
  })
})

describe('naming', () => {
  it('gives a code a name, keeps the others, and takes it back', async () => {
    const { panel, codes, now, own } = start(dryer)
    panel.set('course', 0x7b)
    await codes.open()
    await codes.name('course', '0x7B', '  Nonna’s Quilt ')
    expect(own()).toMatchObject({ models: [DRYER], extends: DRYER })
    expect(now()).toMatchObject({ known: 'own', unnamed: [] })
    expect(now().readings.find((r) => r.key === 'course')?.value).toBe('Nonna’s Quilt')
    const file = whole(own() as ModelFile)
    expect(file.fields.course?.values).toMatchObject({ '0x03': 'normal', '0x7B': 'Nonna’s Quilt' })
    expect(file.fields.dry_level).toEqual(dryer.fields.dry_level)
    // What the integration has a word for gets that one.
    await codes.name('course', '0x7B', 'heavy duty')
    expect(whole(own() as ModelFile).fields.course?.values?.['0x7B']).toBe('heavy_duty')
    await codes.forget()
    expect(own()).toBeNull()
    expect(now()).toMatchObject({ known: 'listed', unnamed: [{ code: '0x7B' }] })
  })

  it('refuses what the integration couldn’t use', async () => {
    const { codes } = start(dryer)
    await codes.open()
    await expect(codes.name('course', '0x7B', ' ')).rejects.toThrow('Enter the name')
    await expect(codes.name('state', '0x7B', 'flying')).rejects.toThrow('Choose what')
    await expect(codes.name('nothing', '0x7B', 'x')).rejects.toThrow('can’t get a name')
    await expect(codes.name('course', '__proto__', 'x')).rejects.toThrow('can’t get a name')
  })

  it('leaves out what isn’t known to be the same in a similar model', () => {
    const base = modelFile('T1789EFH_F') as { name: string; file: ModelFile }
    const own = ownFile('NEW', 'washer', { ...base, stateOnly: true }, 'today')
    const file = named(own, whole(own), { state: { '0x77': 'spinning' } })
    expect(file.state?.values).toMatchObject({ '0x77': 'spinning' })
    expect(whole(file).fields).toEqual({})
    expect(whole(file).models).toEqual(['NEW'])
    expect(added(whole(file), base.file)).toEqual([{ setting: 'state', code: '0x77', name: 'spinning' }])
  })

  it('finds its own file again when Home Assistant is too old to hand it over', async () => {
    const { codes, ha, machine, now } = start(dryer, {}, true)
    await codes.open()
    await codes.name('course', '0x7B', 'Nonna’s Quilt')
    let again: CodesState | undefined
    const later = new Codes(
      ha,
      { ...machine, own_file: true },
      (s) => {
        again = s
      },
      0.004,
    )
    await later.open()
    expect(again?.known).toBe('own')
    expect(now().known).toBe('own')
  })
})

/** Answers the questions as someone at the panel does. */
async function play(
  { panel, codes, cycle }: ReturnType<typeof start>,
  what: 'all' | 'panel' | 'more',
  names: string[] = [],
  again = false,
  about: (part: string) => void = () => {},
) {
  let starts = 0
  let last: DecodingState | null = null
  const seen = new Set<number>()
  const left = [...names]
  await codes.decode(
    what,
    again,
    (now) => {
      last = now
      const { step } = now ?? {}
      if (!step || seen.has(step.n)) return
      about(now?.part ?? '')
      seen.add(step.n)
      void (async () => {
        const answer =
          what === 'more' && step.do === 'name'
            ? step.key === 'options'
              ? (left.shift() ?? '')
              : ''
            : await panel.ask('', step)
        if (step.do === 'start' && ++starts === 2) cycle.runs = true
        codes.answer(step.n - 1, 'late') // for a question that is over
        codes.answer(step.n, answer)
      })()
    },
    new AbortController().signal,
  )
  return last as DecodingState | null
}

describe('working it out', () => {
  it('finds a button that the file doesn’t have, and adds it to the file', async () => {
    const { wrinkle_care, ...fields } = dryer.fields
    // The integration's file says nothing of a second button in the same byte.
    const real = {
      ...dryer,
      fields: { ...fields, wrinkle_care, nonna: { at: 14, bit: '0x40', name: 'Nonna' } } as ModelFile['fields'],
    }
    const home = start(real)
    const { codes, own, now } = home
    await codes.open()
    const end = await play(home, 'more', ['Nonna'])
    expect(end?.result).toMatchObject({ usable: true, found: ['Nonna'], missing: [] })
    await codes.use()
    expect(own()).toMatchObject({ extends: DRYER, fields: { nonna: { at: 14, bit: '0x40', name: 'Nonna' } } })
    expect(now().readings.find((r) => r.key === 'nonna')?.value).toMatch(/On|Off/)
  }, 20_000)

  it('works a whole model out that has no file', async () => {
    const home = start(dryer, { model: 'NEW_DRYER', model_file: null, listed: false })
    const { codes, own, now } = home
    await codes.open()
    expect(now().known).toBe('no')
    const end = await play(home, 'all')
    expect(end?.result).toMatchObject({ usable: true, missing: [] })
    await codes.use()
    expect(own()).toMatchObject({ models: ['NEW_DRYER'], state: { at: dryer.state.at }, fields: { course: { at: 5 } } })
    expect(now().known).toBe('own')
  }, 40_000)

  // A 24-inch dryer of a model without a file is read like another one, but only its state and times.
  const like = modelFile('RC90U2_WW') as { name: string; file: ModelFile }
  it('adds the courses and settings of a model that is read like a similar one, without a cycle', async () => {
    const real = knownModels().find((m) => m.models[0] === 'RC90V9_USA') as ModelFile
    const home = start(real, { model: 'NEW_DRYER', model_file: 'RC90U2_WW', listed: false })
    const { codes, own, now } = home
    await codes.open()
    expect(now()).toMatchObject({ known: 'similar', fits: true })
    expect(now().readings.map((r) => r.key)).not.toContain('course')
    const end = await play(home, 'panel')
    expect(end?.parts).not.toContain('cycle')
    expect(end?.result).toMatchObject({ usable: true, missing: [] })
    await codes.use()
    const file = whole(own() as ModelFile)
    expect(file.models).toEqual(['NEW_DRYER'])
    expect(file.state).toEqual(like.file.state)
    expect(file.fields.course?.values).toMatchObject({ '0x04': 'bulky_large', '0x0E': 'heated_dry' })
    // The other model's settings are still not taken for this one's.
    expect(Object.keys(file.fields).sort()).toEqual(['course', 'dry_level'])
    expect(now().known).toBe('own')
  }, 40_000)

  it('asks only for the cycle again when that went wrong', async () => {
    const home = start(dryer, { model: 'NEW_DRYER', model_file: null, listed: false })
    const { panel, cycle, codes, own, now } = home
    await codes.open()
    // Pause does nothing, so that nothing tells what the machine is doing.
    const ask = panel.ask.bind(panel)
    panel.ask = async (q, step) => (step.do === 'start' || step.do === 'pause' ? '' : ask(q, step))
    const failed = await play(home, 'all')
    expect(failed?.result).toMatchObject({ usable: false, kept: true })
    expect(failed?.result?.found).toContain('Course')
    expect(own()).toBeNull()
    await codes.poll()
    expect(now().resumable).toBe(true)
    panel.ask = ask
    cycle.runs = false
    const asked: string[] = []
    const end = await play(home, 'all', [], true, (part) => asked.push(part))
    expect([...new Set(asked)]).toEqual(['cycle'])
    expect(end?.result).toMatchObject({ usable: true, missing: [] })
    await codes.use()
    expect(own()).toMatchObject({ state: { at: dryer.state.at }, fields: { course: { at: 5 } } })
  }, 40_000)

  it('stops when the user stops it', async () => {
    const { codes } = start(dryer)
    await codes.open()
    const stop = new AbortController()
    const work = codes.decode('more', false, (now) => now?.step && stop.abort(), stop.signal)
    await expect(work).rejects.toThrow()
  })
})

it('shares nothing that says whose machine it is', async () => {
  const { panel, codes } = start(dryer)
  panel.set('course', 0x7b)
  await codes.open()
  await codes.name('course', '0x7B', 'Quilt')
  panel.set('course', 0x7c)
  await codes.poll()
  const { name, text } = codes.share('2026.12.3')
  expect(name).toBe(`${DRYER}-codes.json`)
  expect(text).not.toContain(ID)
  expect(text).not.toContain('Nonna')
  const file = JSON.parse(text)
  expect(file).toMatchObject({
    model: DRYER,
    names: [{ setting: 'course', code: '0x7B', name: 'Quilt' }],
    without_a_name: [{ setting: 'course', code: '0x7C' }],
    model_file: { extends: DRYER },
  })
  expect(file.records.at(-1).data).toHaveLength(dryer.size * 2)
})
