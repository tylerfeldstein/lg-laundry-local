// Makes the model file from everything that was recorded.
import {
  type Clock,
  calmest,
  clockBytes,
  findClock,
  findState,
  findSwitch,
  findValue,
  read,
  type Sample,
  splitClocks,
} from './find.ts'
import { type FieldFile, hex, type ModelFile } from './models.ts'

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

export const stateByte = (s: Session, known: ModelFile[]) =>
  findState(s.samples, s.records, known.filter((m) => m.kind === s.kind).map(stateTable), [
    ...new Set(known.map((m) => m.state.at)),
  ])[0]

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

const clockFile = (c: Clock): FieldFile => (c.as === 'number' ? { at: c.at } : { at: c.at, as: c.as })

export function build(s: Session, known: ModelFile[], today: string): Result {
  const found: string[] = []
  const missing: string[] = []
  const unsure: string[] = []
  const clocks = findClock(s.samples, 'time')
  const { remaining, total } = splitClocks(clocks, s.cycle, s.samples.findLast((x) => x.set.state === 'idle')?.rec)
  const at = stateByte(s, known)
  const taken = new Set([
    ...(s.taken ?? []),
    ...clocks.flatMap(clockBytes),
    ...(remaining ? clockBytes(remaining) : []),
    ...(total ? clockBytes(total) : []),
  ])
  if (at !== undefined) taken.add(at)

  const fields: Record<string, FieldFile> = {}
  const keys = [...new Set(s.samples.flatMap((x) => Object.keys(x.set)))].filter((k) => k !== 'time' && k !== 'state')
  for (const key of keys) {
    const name = s.labels[key] ? { name: s.labels[key] } : {}
    const known = s.samples.filter((x) => x.set[key] !== undefined)
    if (typeof known[0]?.set[key] === 'boolean') {
      const [bit, ...more] = calmest(findSwitch(s.samples, key, taken), s.records)
      if (!bit) missing.push(key)
      else {
        fields[key] = { ...name, at: bit.at, bit: hex(bit.mask), ...(bit.inverted ? { inverted: true } : {}) }
        found.push(key)
        if (more.length) unsure.push(`${key}: also ${more.map((p) => `byte ${p.at} bit ${hex(p.mask)}`).join(', ')}`)
      }
      continue
    }
    if (key === 'delay_wash' || key === 'delay_dry') {
      const [clock] = findClock(s.samples, key)
      if (clock) {
        fields[key] = clockFile(clock)
        found.push(key)
        for (const b of clockBytes(clock)) taken.add(b)
      } else missing.push(key)
      continue
    }
    const [place, ...more] = calmest(findValue(s.samples, key, taken), s.records)
    if (!place) {
      missing.push(key)
      continue
    }
    const values = new Map<number, string | number>()
    for (const x of known) values.set(read(x.rec, place), x.set[key] as string | number)
    // Courses that don't have the setting report 0.
    if (!values.has(0) && typeof known[0]?.set[key] === 'string')
      values.set(0, key === 'soil' ? 'not_selected' : 'none')
    fields[key] = {
      ...name,
      at: place.at,
      ...(place.mask === 0xff ? {} : { mask: hex(place.mask) }),
      values: Object.fromEntries([...values].sort(([a], [b]) => a - b).map(([code, value]) => [hex(code), value])),
    }
    found.push(key)
    // A copy that always has the same code is as good.
    const other = more.filter((p) => known.some((x) => read(x.rec, p) !== read(x.rec, place)))
    if (other.length) unsure.push(`${key}: also byte ${other.map((p) => p.at).join(', ')}`)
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
    remaining: clockFile(remaining),
    ...(total ? { total: clockFile(total) } : {}),
    fields,
  }
  return { file, fields, found, missing, unsure, ...(like?.models[0] ? { like: like.models[0] } : {}) }
}
