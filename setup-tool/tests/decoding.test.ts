// The decoding tool against every model the integration knows: someone at a simulated panel answers the tool's questions,
// and the tool, which isn't told the layout, has to come to the same model file.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build, type Session, stateByte } from '../src/decoding/build.ts'
import { type Sample, search } from '../src/decoding/find.ts'
import { Guide, minutes, type Talk } from '../src/decoding/guide.ts'
import { type FieldFile, knownModels, lookUp, type ModelFile } from '../src/decoding/models.ts'
import { codes, get, Simulated, words } from './panel.ts'

const known = knownModels()
const recordings = join(import.meta.dirname, '../../tests/recordings')

const start = (m: ModelFile): Session => ({
  model: 'NEW',
  kind: m.kind,
  size: m.size,
  samples: [],
  records: [],
  cycle: [],
  states: {},
  labels: {},
  done: [],
})

describe('every known model, without being told its layout', () => {
  for (const m of known.filter((k) => k.fields.course)) {
    it(m.models[0] as string, async () => {
      for (const seed of [1, 2, 3]) {
        const panel = new Simulated(m, seed)
        const session = start(m)
        // The tool must not get help from the file of the model it is trying to work out.
        const others = known.filter((k) => k !== m)
        await new Guide(session, others, words, panel, panel, () => {}).run()
        const { file, missing } = build(session, others, 'today')
        expect(missing, panel.said.filter((x) => /nothing in|needed|Nothing/.test(x)).join('\n')).toEqual([])
        if (!file) throw new Error('no file')
        expect(file.state.at).toBe(m.state.at)
        for (const [code, state] of Object.entries(file.state.values ?? {}))
          if (session.records.some((r) => r[m.state.at] === Number(code)))
            expect([code, state]).toEqual([code, m.state.values?.[code]])
        const wanted = Object.entries(m.fields).filter(
          ([key, f]) =>
            f &&
            (f.bit ||
              key.startsWith('delay_') ||
              (f.values && !['error', 'downloaded_course'].includes(key) && panel.choices(key).length > 1)),
        )
        for (const [key, f] of wanted) {
          const got = file.fields[key]
          expect(got, key).toBeTruthy()
          // It has to read the same from everything this machine has sent.
          for (const rec of session.records) {
            const read = (x: FieldFile) =>
              x.values
                ? codes(x).find(([c]) => c === get(rec, x))?.[1]
                : x.bit
                  ? (get(rec, x) === 1) !== !!x.inverted
                  : get(rec, x)
            const truth = read(f as FieldFile)
            const mine = read(got as FieldFile)
            // 255 is a copy that this simulation doesn't choose; a value that never came up can't be known.
            if (mine !== undefined && !(['none', 'not_selected'].includes(String(mine)) && truth === undefined))
              expect([key, mine]).toEqual([key, truth])
          }
        }
        for (const rec of session.cycle.slice(1)) {
          expect(get(rec, file.remaining)).toBe(get(rec, m.remaining))
          if (m.total && file.total) expect(get(rec, file.total)).toBe(get(rec, m.total))
        }
        if (m.total) expect(file.total).toBeTruthy()
      }
    })
  }
})

describe('someone who makes mistakes', () => {
  const label = (v: unknown) => words.sensor.course?.state?.[String(v)] ?? String(v)
  // The panel does what it is asked, and what is typed about it is wrong now and then.
  const slip = (
    panel: Simulated,
    m: ModelFile,
    slips: { wrong?: number; early?: boolean; misread?: boolean },
  ): Talk => {
    const at = m.fields.course?.at as number
    const all = panel.choices('course')
    let course = 0
    let time = 0
    return {
      say: (text) => panel.say(text),
      ask: async (question, step) => {
        const text = await panel.ask(question, step)
        if (step.do === 'time') return slips.misread && ++time % 5 === 0 ? '3:33' : text
        if (step.do !== 'next' || step.key !== 'course') return text
        course++
        if (course === 1 && slips.early)
          panel.rec = panel.rec.map((x, i) => (i === at || i === (Reflect.get(panel, 'spare') as number[])[1] ? 0 : x))
        // Downloaded is the first course until something is downloaded.
        if (!text && course === all.length + 1) {
          panel.choose('course', all[0]?.[0] as number)
          return 'My own course'
        }
        return course === slips.wrong ? label(all[course]?.[1]) : text
      },
    }
  }
  const run = async (m: ModelFile, seed: number, slips: Parameters<typeof slip>[2]) => {
    const panel = new Simulated(m, seed)
    const session = start(m)
    const others = known.filter((k) => k !== m)
    await new Guide(session, others, words, slip(panel, m, slips), panel, () => {}).run()
    return { ...build(session, others, 'today'), panel, session }
  }

  for (const m of known.filter((k) => k.fields.course))
    it(`still finds the courses of ${m.models[0]}`, async () => {
      for (const slips of [
        { early: true },
        { wrong: 3 },
        { misread: true },
        { early: true, wrong: 4, misread: true },
      ]) {
        const { file, missing, session } = await run(m, 5, slips)
        expect(missing).toEqual([])
        const mine = file?.fields.course as FieldFile
        const truth = m.fields.course as FieldFile
        // Every code it names has one name, and no code of the machine is read as two.
        const chosen = session.records.filter((r) => get(r, truth))
        const pairs = new Map(chosen.map((r) => [get(r, truth), get(r, mine)]))
        for (const rec of chosen) expect(get(rec, mine)).toBe(pairs.get(get(rec, truth)))
        expect(new Set(pairs.values()).size).toBe(pairs.size)
        expect(file?.remaining).toEqual(m.remaining)
      }
    })

  it('says which answer does not fit', async () => {
    const m = known.find((k) => k.models[0] === 'FATIU21019') as ModelFile
    const { panel, unsure } = await run(m, 5, { misread: true })
    expect(unsure).toContain('time: 213 did not fit the other answers')
    expect(unsure.join()).toContain('My own course have the same code')
    expect(panel.said.join()).toContain('The appliance reports the same for')
  })
})

it('gives settings the integration has no name for a name that is free', async () => {
  const m = known.find((k) => k.models[0] === 'UDV_TI4441_US') as ModelFile
  const { wrinkle_care, ...rest } = m.fields
  const panel = new Simulated(
    { ...m, fields: { ...rest, status: wrinkle_care as FieldFile, nonna: { at: 14, bit: '0x40' } } },
    4,
  )
  const session = start(m)
  await new Guide(session, known, words, panel, panel, () => {}).run()
  // "Status" is an entity already.
  expect(session.labels).toEqual({ status_option: 'status', nonna: 'nonna' })
})

it('finds a temperature and a spin that share a byte', async () => {
  const m = known.find((k) => k.models[0] === 'FATIU21019') as ModelFile
  const half = (f: FieldFile | null | undefined, mask: string, n: number): FieldFile => {
    const all = codes(f as FieldFile).filter(([, v]) => !['none', 'not_selected'].includes(String(v)))
    return { at: f?.at as number, mask, values: Object.fromEntries(all.slice(0, n).map(([, v], i) => [i + 1, v])) }
  }
  const wash_temperature = half(m.fields.wash_temperature, '0x0F', 5)
  const spin = { ...half(m.fields.spin, '0xF0', 4), at: wash_temperature.at }
  for (const seed of [1, 2, 3]) {
    const panel = new Simulated({ ...m, fields: { ...m.fields, wash_temperature, spin } }, seed)
    const session = start(m)
    const others = known.filter((k) => k !== m)
    await new Guide(session, others, words, panel, panel, () => {}).run()
    const { file, missing } = build(session, others, 'today')
    expect(missing).toEqual([])
    for (const [key, truth] of Object.entries({ wash_temperature, spin })) {
      const mine = file?.fields[key] as FieldFile
      expect(mine.at, key).toBe(truth.at)
      for (const rec of session.records) {
        const name = codes(mine).find(([c]) => c === get(rec, mine))?.[1]
        if (name && name !== 'none') expect(name, key).toBe(codes(truth).find(([c]) => c === get(rec, truth))?.[1])
      }
    }
  }
})

describe('the recordings of real machines', () => {
  const load = (name: string, from: number) =>
    readFileSync(join(recordings, name), 'utf8')
      .trim()
      .split('\n')
      .map((l) => JSON.parse(l) as { t: number; data?: string })
      .filter((r) => r.data?.toUpperCase().startsWith('AAFF200A00420'))
      .map((r) => [...Buffer.from(r.data as string, 'hex')].slice(from, from + 48))

  it('finds the state, the time and the total of a WM8900HBA in a Towels cycle', () => {
    const recs = load('washer-towels-extra-rinse.jsonl', 15).slice(1)
    const state = (r: number[]) => r[21] ?? 0
    const cycle = recs.filter((r) => [3, 11, 12, 14].includes(state(r)))
    const samples: Sample[] = [
      ...cycle.slice(0, 4).map((rec) => ({ set: { state: 'running' }, rec })),
      ...recs
        .filter((r) => state(r) === 0x10)
        .slice(0, 1)
        .map((rec) => ({ set: { state: 'idle' }, rec })),
      ...recs
        .filter((r) => state(r) === 0)
        .slice(0, 1)
        .map((rec) => ({ set: { state: 'off' }, rec })),
      // What its display showed.
      ...cycle
        .filter((_, i) => i % 9 === 0)
        .map((rec) => ({ set: { time: (rec[13] ?? 0) * 256 + (rec[14] ?? 0) }, rec })),
    ]
    const washer = start(known.find((m) => m.models[0] === 'FATIU21019') as ModelFile)
    expect(stateByte({ ...washer, samples, records: recs }, [])).toBe(21)
    const { file } = build({ ...washer, samples, records: recs, cycle }, [], '')
    expect(file?.state.at).toBe(21)
    expect(file?.remaining).toEqual({ at: 13, as: 'be16' })
    expect(cycle.every((r) => get(r, file?.total as FieldFile) === (r[15] ?? 0) * 256 + (r[16] ?? 0))).toBe(true)
  })

  it('finds the time left of a 27-inch dryer in a Normal cycle', () => {
    const recs = readFileSync(join(recordings, 'dryer-normal.jsonl'), 'utf8')
      .trim()
      .split('\n')
      .map((l) => (JSON.parse(l) as { data?: string }).data?.toUpperCase() ?? '')
      .filter((d) => d.startsWith('AA4030EC001B'))
      .map((d) => [...Buffer.from(d, 'hex')])
      // Each frame has the previous record and the current one, with their length in front.
      .map((b) => b.slice(35, 62))
    const cycle = recs.filter((r) => [0x32, 0x33].includes(r[0] ?? 0))
    expect(cycle.length).toBeGreaterThan(10)
    const layout = known.find((m) => m.models[0] === 'UDV_TI4441_US') as ModelFile
    const samples: Sample[] = cycle.map((rec) => ({ set: { time: get(rec, layout.remaining) }, rec }))
    // It took under an hour, so the hours were 0 all the time.
    expect(search(samples, 'time', recs).found[0]?.field).toEqual(layout.remaining)
  })
})

describe('finding', () => {
  it('takes no byte for the status that is the same while it is paused', () => {
    // The status, and the hours and minutes that are left. A cycle of 41 minutes takes the hour away when it starts.
    const at = (state: string, code: number, hours: number, left: number, n: number): Sample => ({
      set: { state },
      rec: [0x7a, 0x11, code, 0, hours, left, 0, n],
    })
    const samples = [
      ...[5, 20, 35, 10, 5, 20].map((left, n) => at('idle', 0x21, left === 10 ? 2 : 1, left, n)),
      at('running', 0x31, 0, 41, 6),
      at('paused', 0x22, 0, 41, 7),
      at('running', 0x31, 0, 41, 8),
    ]
    const session: Session = { ...start({ ...(known[0] as ModelFile), kind: 'dryer', size: 8 }), samples }
    expect(stateByte({ ...session, records: samples.map((x) => x.rec) }, known)).toBe(2)
  })

  const s = (set: Sample['set'], ...rec: number[]): Sample => ({ set, rec })
  const first = (samples: Sample[], key: string, records = samples.map((x) => x.rec)) =>
    search(samples, key, records).found[0]?.field

  it('tells a setting from a counter by going back to the first choice', () => {
    const samples = [s({ temp: 'cold' }, 1, 7), s({ temp: 'hot' }, 2, 9), s({ temp: 'cold' }, 3, 7)]
    expect(first(samples, 'temp')).toEqual({ at: 1, values: { '0x07': 'cold', '0x09': 'hot' } })
  })
  it('finds a number in half a byte', () => {
    const samples = [0x03, 0x13, 0x25, 0x04, 0x16, 0x21].map((x) => s({ rinse: x >> 4 }, x))
    expect(first(samples, 'rinse')).toEqual({ at: 0, as: 'number', mask: '0xF0' })
  })
  it('finds an option whose bit is off when it is on', () => {
    const samples = [s({ x: true }, 0b1000), s({ x: false }, 0b1100), s({ x: true }, 0b1000)]
    expect(first(samples, 'x')).toEqual({ at: 0, bit: '0x04', inverted: true })
  })
  it('forgives one misread time in five', () => {
    const times = [65, 41, 90, 130, 15]
    const samples = times.map((t, i) => s({ time: i === 2 ? 91 : t }, 9, Math.floor(t / 60), t % 60))
    expect(first(samples, 'time')).toEqual({ at: 1, as: 'h:m' })
  })
  it('knows the order of two bytes only from a long time', () => {
    const short = search([s({ time: 65 }, 0, 65, 0), s({ time: 90 }, 0, 90, 0)], 'time', [])
    expect(short.certainty).not.toBe('sure')
    expect(short.found.map((f) => f.field.as)).toEqual(expect.arrayContaining(['be16', 'le16']))
    expect(first([s({ time: 65 }, 0, 65, 0), s({ time: 300 }, 0, 44, 1)], 'time')).toEqual({ at: 1, as: 'le16' })
  })
  it('reads what people type', () => {
    expect(['1:05', '0:41', '41', '1h05', '71 min', '1:75', 'soon'].map(minutes)).toEqual([
      65,
      41,
      41,
      65,
      71,
      undefined,
      undefined,
    ])
    expect(lookUp('heavy DUTY', words.sensor.course?.state ?? {})).toBe('heavy_duty')
    expect(lookUp('Rinse+', words.sensor.rinse?.state ?? {})).toBe('rinse_plus')
    expect(lookUp('Rinse++', words.sensor.rinse?.state ?? {})).toBe('rinse_plus_2')
  })
})
