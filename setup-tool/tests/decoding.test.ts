// The decoding tool against every model the integration knows: someone at a simulated panel answers the tool's questions,
// and the tool, which isn't told the layout, has to come to the same model file.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { build, type Session } from '../src/decoding/build.ts'
import { calmest, findClock, findState, findSwitch, findValue, type Sample } from '../src/decoding/find.ts'
import { Guide, minutes } from '../src/decoding/guide.ts'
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
    expect(findState(samples, recs, [], [])[0]).toBe(21)
    const { file } = build(
      { ...start(known.find((m) => m.models[0] === 'FATIU21019') as ModelFile), samples, records: recs, cycle },
      [],
      '',
    )
    expect(file?.state.at).toBe(21)
    expect(file?.remaining.at).toBe(14) // one byte: this cycle is shorter than 256 minutes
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
    expect(findClock(samples, 'time')).toEqual([{ at: layout.remaining.at + 1, as: 'number' }]) // the minutes: it took under an hour
  })
})

describe('finding', () => {
  const s = (set: Sample['set'], ...rec: number[]): Sample => ({ set, rec })

  it('tells a setting from a counter by going back to the first choice', () => {
    const samples = [s({ temp: 'cold' }, 1, 7), s({ temp: 'hot' }, 2, 9), s({ temp: 'cold' }, 3, 7)]
    expect(findValue(samples, 'temp')).toEqual([{ at: 1, mask: 0xff }])
  })
  it('finds a value in half a byte', () => {
    const samples = [s({ rinse: 0 }, 0x03), s({ rinse: 1 }, 0x13), s({ rinse: 2 }, 0x25), s({ rinse: 0 }, 0x04)]
    expect(findValue(samples, 'rinse')).toEqual([{ at: 0, mask: 0xf0 }])
  })
  it('finds an option whose bit is off when it is on', () => {
    expect(findSwitch([s({ x: true }, 0b1000), s({ x: false }, 0b1100), s({ x: true }, 0b1000)], 'x')).toEqual([
      { at: 0, mask: 4, inverted: true },
    ])
  })
  it('prefers a byte that is still to one that keeps changing', () => {
    const records = Array.from({ length: 40 }, (_, i) => [i & 255, i > 20 ? 1 : 0])
    expect(
      calmest(
        [
          { at: 0, mask: 1 },
          { at: 1, mask: 1 },
        ],
        records,
      ),
    ).toEqual([{ at: 1, mask: 1 }])
  })
  it('forgives one misread time in five', () => {
    const times = [65, 41, 90, 130, 15]
    const samples = times.map((t, i) => s({ time: i === 2 ? 91 : t }, 9, Math.floor(t / 60), t % 60))
    expect(findClock(samples, 'time')).toEqual([{ at: 1, as: 'h:m' }])
  })
  it('knows the order of two bytes only from a long time', () => {
    expect(findClock([s({ time: 65 }, 0, 65, 0), s({ time: 90 }, 0, 90, 0)], 'time')).toEqual([{ at: 1, as: 'number' }])
    expect(findClock([s({ time: 65 }, 0, 65, 0), s({ time: 300 }, 0, 44, 1)], 'time')).toEqual([{ at: 1, as: 'le16' }])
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
