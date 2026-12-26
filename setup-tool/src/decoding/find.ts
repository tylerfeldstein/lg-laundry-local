// What the terminal tool knows about a machine, as infer.ts wants it: its answers are kept as samples, which say
// everything that was set on the panel when a record was taken.
import { certainty, infer, type Place, read } from './infer.ts'
import type { FieldFile } from './models.ts'
import type { Answer, Certainty, Found, Heard, Value, What } from './types.ts'

export { type Clock, clockBytes, follows, type Place, read, readClock, splitTimes } from './infer.ts'
export type { Value } from './types.ts'

// A record, and what was known to be set when it was taken: { course: 'Normal', wash_temperature: 'Cold' }.
export type Sample = { set: Record<string, Value>; rec: number[] }

const moment = (i: number) => String(i).padStart(9, '0')

/** Records as they were heard. The tool doesn't keep when they came, only their order. */
export const heardOf = (records: number[][]): Heard[] => records.map((rec, i) => ({ time: moment(i), rec }))

/** The answers for one setting. The id of an answer is the number of its sample. */
function answersOf(samples: Sample[], key: string, records: number[][]): Answer[] {
  const same = (a: number[] | undefined, b: number[]) => a?.length === b.length && b.every((x, i) => x === a[i])
  const answers: Answer[] = []
  let from = 0
  for (const [id, { set, rec }] of samples.entries()) {
    const at = records.findIndex((r, i) => i >= from && same(r, rec))
    if (at >= 0) from = at
    const value = set[key]
    // One that isn't among the records belongs behind the last one that is.
    if (value !== undefined)
      answers.push({ id, key, value, rec, time: at < 0 ? `${moment(from)}.${moment(id)}` : moment(at) })
  }
  return answers
}

const isDelay = (key: string) => key === 'delay_wash' || key === 'delay_dry'

/** What a setting is like, from what was typed for it. */
export function whatOf(key: string, samples: Sample[]): What {
  if (key === 'state') return 'state'
  if (key === 'time' || isDelay(key)) return 'time'
  const value = samples.find((s) => s.set[key] !== undefined)?.set[key]
  return typeof value === 'boolean' ? 'switch' : typeof value === 'number' ? 'number' : 'choice'
}

export type Search = { found: Found[]; certainty: Certainty; answers: Answer[] }

/** Where a setting is, best first. */
export function search(
  samples: Sample[],
  key: string,
  records: number[][],
  o: { taken?: ReadonlyMap<number, number>; hints?: FieldFile[]; dial?: ReadonlySet<number> } = {},
): Search {
  const answers = answersOf(samples, key, records)
  const found = infer({
    what: whatOf(key, samples),
    key,
    answers,
    heard: heardOf(records),
    taken: o.taken ?? new Map(),
    hints: o.hints ?? [],
    ...(o.dial ? { dial: o.dial } : {}),
  })
  return { found, certainty: certainty(found, answers.length), answers }
}

export const placeOf = (f: FieldFile): Place => ({ at: f.at, mask: Number(f.mask ?? f.bit ?? 0xff) })
export const codeIn = (rec: number[], f: FieldFile) => read(rec, placeOf(f))
