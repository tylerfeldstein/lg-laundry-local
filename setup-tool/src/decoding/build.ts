// Makes the model file from everything that was recorded.
import { heardOf, type Sample, search } from './find.ts'
import { clockBytes, splitTimes, usedBits } from './infer.ts'
import { type FieldFile, hex, type ModelFile } from './models.ts'
import type { Found } from './types.ts'

export type Session = {
  model: string
  kind: 'washer' | 'dryer'
  size: number
  samples: Sample[]
  records: number[][] // everything it sent while the tool ran, in order
  cycle: number[][] // those of the cycle
  states: Record<string, string> // state code (hex) to state, as answered during the cycle
  labels: Record<string, string> // the names of settings the integration doesn't know, by key
  done: string[] // the parts that are finished
  taken?: number[] // bytes whose meaning is known already
}

export type Result = {
  file?: ModelFile
  fields: Record<string, FieldFile>
  found: string[]
  missing: string[]
  unsure: string[]
  like?: string
}

const stateTable = (m: ModelFile) =>
  Object.fromEntries(Object.entries(m.state.values ?? {}).map(([code, state]) => [Number(code), String(state)]))

// Of the bytes that tell the states apart, the one whose codes mean the same on other models too is the likeliest.
export function stateByte(s: Session, known: ModelFile[]): number | undefined {
  const same = known.filter((m) => m.kind === s.kind)
  const still = ['idle', 'paused', 'off']
  // Before the cycle the state is always the same, and nothing can be said.
  if (!s.samples.some((x) => x.set.state === 'running')) return undefined
  if (still.filter((state) => s.samples.some((x) => x.set.state === state)).length < 2) return undefined
  const { found } = search(s.samples, 'state', s.records, { hints: same.map((m) => m.state) })
  const agree = ({ field }: Found) => {
    const seen = Object.entries(field.values ?? {}).filter(([, state]) => still.includes(String(state)))
    const alike = same.map((m) => seen.filter(([code, state]) => stateTable(m)[Number(code)] === state).length)
    return Math.max(0, ...alike)
  }
  // The hours of the time that is left change when a cycle starts, too, but are the same while it is paused.
  const apart = found.filter((f) => !f.shared.length)
  return (apart.length ? apart : found)
    .map((f) => ({ at: f.field.at, n: f.score + 0.15 * agree(f) }))
    .sort((x, y) => y.n - x.n)[0]?.at
}

// The state codes of the known model whose codes agree with every one seen here.
export function stateFamily(s: Session, known: ModelFile[], at: number): Record<number, string> | undefined {
  const seen: Record<number, string> = {}
  for (const sample of s.samples) {
    const state = sample.set.state
    if (typeof state === 'string' && state !== 'running') seen[sample.rec[at] ?? -1] = state
  }
  for (const [code, state] of Object.entries(s.states)) seen[Number(code)] = state
  const codes = Object.keys(seen).map(Number)
  let best: Record<number, string> | undefined
  let most = 2
  for (const m of known.filter((k) => k.kind === s.kind)) {
    const table = stateTable(m)
    if (codes.some((c) => table[c] !== undefined && table[c] !== seen[c])) continue
    const agree = codes.filter((c) => table[c] === seen[c]).length + (m.size === s.size && m.state.at === at ? 0.5 : 0)
    if (agree > most) {
      most = agree
      best = table
    }
  }
  return best
}

const bytesOf = (f: FieldFile) =>
  clockBytes({ at: f.at, as: f.as === 'h:m' || f.as === 'be16' || f.as === 'le16' ? f.as : 'number' })
/** The bits it uses belong to it now. The course has a whole byte. */
const take = (taken: Map<number, number>, f: FieldFile, key = '') => {
  for (const byte of bytesOf(f)) taken.set(byte, (taken.get(byte) ?? 0) | (key === 'course' ? 0xff : usedBits(f)))
}
const describe = (f: FieldFile) =>
  `byte ${bytesOf(f).join(' and ')}${f.bit || f.mask ? ` (bits ${f.bit ?? f.mask})` : ''}`

/** What has been found so far, from everything that was answered. */
export function locate(s: Session, known: ModelFile[]) {
  const same = known.filter((m) => m.kind === s.kind)
  const times = search(s.samples, 'time', s.records, { hints: same.map((m) => m.remaining) })
  const { remaining, total } = splitTimes(times.found, heardOf(s.records))
  const at = stateByte(s, known)
  const taken = new Map([...(s.taken ?? []), ...(at === undefined ? [] : [at])].map((byte) => [byte, 0xff]))
  for (const f of [remaining, total]) if (f) take(taken, f)
  const names = new Set(s.samples.flatMap((x) => Object.keys(x.set)))
  for (const other of ['time', 'state']) names.delete(other)
  // The course first: it brings the others along, so where it is says a lot about them.
  const keys = [...names].sort((a, b) => Number(b === 'course') - Number(a === 'course'))
  const all = new Map<string, ReturnType<typeof search>>()
  let dial: Set<number> | undefined
  const look = (key: string, bits: ReadonlyMap<number, number>) => {
    const hints = same.flatMap((m) => m.fields[key] ?? [])
    return search(s.samples, key, s.records, { taken: bits, hints, ...(dial ? { dial } : {}) })
  }
  const before = new Map(taken)
  for (const key of keys) {
    const one = look(key, taken)
    all.set(key, one)
    const best = one.found[0]?.field
    if (!best) continue
    if (key === 'course' && ['sure', 'likely'].includes(one.certainty)) dial = new Set(bytesOf(best))
    if (one.certainty === 'sure') take(taken, best, key)
  }
  // One that was found first may have the bits of another one in its codes, which was the same all the time then.
  const sure = [...all].flatMap(([key, { found, certainty }]) =>
    found[0] && certainty === 'sure' ? [{ key, field: found[0].field }] : [],
  )
  for (const { key, field } of sure) {
    const others = sure.filter((o) => o.key !== key)
    if (key === 'course' || field.mask || field.bit || !others.some((o) => o.field.at === field.at)) continue
    const rest = new Map(before)
    for (const o of others) take(rest, o.field, o.key)
    const again = look(key, rest)
    if (again.found[0]?.field.at === field.at) all.set(key, again)
  }
  return { at, remaining, total, taken, times, settings: all }
}

/** Whether more than chance speaks for a place. */
export const isFound = (f: Found | undefined): f is Found => !!f && f.score >= 0.05

export function build(s: Session, known: ModelFile[], today: string): Result {
  const found: string[] = []
  const missing: string[] = []
  const unsure: string[] = []
  const { at, remaining, total, taken, times, settings } = locate(s, known)
  const odd = (key: string, ids: number[]) => {
    if (!ids.length) return
    const said = ids.map((id) => s.samples[id]?.set[key]).map(String)
    unsure.push(`${key}: ${[...new Set(said)].join(', ')} did not fit the other answers`)
  }
  odd('time', times.found[0]?.against ?? [])

  const fields: Record<string, FieldFile> = {}
  for (const [key, { found: places, certainty }] of settings) {
    const [best, ...more] = places
    if (!isFound(best)) {
      missing.push(key)
      continue
    }
    const { values, ...place } = best.field
    const field: FieldFile = { ...(s.labels[key] ? { name: s.labels[key] } : {}), ...place }
    if (values) {
      field.values = values
      // Courses that don't have the setting report 0.
      if (values['0x00'] === undefined && Object.values(values).every((v) => typeof v === 'string'))
        field.values = { '0x00': key === 'soil' ? 'not_selected' : 'none', ...values }
    }
    fields[key] = field
    found.push(key)
    take(taken, field)
    if (certainty === 'open') {
      const near = more.filter((f) => f.score > best.score * 0.8).map((f) => describe(f.field))
      unsure.push(`${key}: ${near.length ? `it may be ${near.join(' or ')} too` : 'too few answers to be certain'}`)
    }
    odd(key, best.against)
    for (const same of best.shared) unsure.push(`${key}: ${same.join(' and ')} have the same code`)
  }
  if (at === undefined) missing.unshift('state')
  if (!remaining) missing.unshift('time remaining')
  if (at === undefined || !remaining) return { fields, found, missing, unsure }

  const states = new Map<number, string>()
  const family = stateFamily(s, known, at)
  for (const [code, state] of Object.entries(family ?? {})) states.set(Number(code), state)
  for (const x of s.samples)
    if (typeof x.set.state === 'string' && x.set.state !== 'running') states.set(x.rec[at] ?? 0, x.set.state)
  for (const [code, state] of Object.entries(s.states)) states.set(Number(code), state)
  if (!states.has(0)) states.set(0, 'off') // on every model known so far

  // A model with the same things in the same places has its error code in the same place too.
  const like = known.find((m) => {
    if (m.kind !== s.kind || m.state.at !== at) return false
    const shared = Object.keys(fields).filter((k) => m.fields[k])
    const same = shared.filter((k) => m.fields[k]?.at === fields[k]?.at)
    return shared.length > 2 && same.length === shared.length
  })
  const error = like?.fields.error
  if (error && error.at < s.size && !fields.error && !taken.has(error.at) && s.records.every((r) => r[error.at] === 0))
    fields.error = error

  const notes = [
    family && 'The states that did not come up are those of other LG models with the same codes.',
    like && `Laid out like ${like.models[0]}; the error codes are that model's.`,
    missing.length && `Not found: ${missing.join(', ')}.`,
    unsure.length && `Not certain: ${unsure.join('; ')}.`,
  ].filter(Boolean)
  const file: ModelFile = {
    models: [s.model],
    name: `LG ${s.kind} ${s.model}`,
    kind: s.kind,
    size: s.size,
    source: `Made with the decoding tool, ${today}`,
    ...(notes.length ? { notes: notes.join(' ') } : {}),
    state: { at, values: Object.fromEntries([...states].sort(([a], [b]) => a - b).map(([c, v]) => [hex(c), v])) },
    remaining,
    ...(total ? { total } : {}),
    fields,
  }
  return { file, fields, found, missing, unsure, ...(like?.models[0] ? { like: like.models[0] } : {}) }
}
