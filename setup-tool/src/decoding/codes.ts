// What a machine's status says when it is read with a model file, which codes the file has no name for, and the same file
// with names that someone gave them. Only arithmetic, like find.ts.
import { clockBytes, read, readClock } from './find.ts'
import { type FieldFile, hex, type ModelFile, type names, type When } from './models.ts'

type Names = ReturnType<typeof names>
export type Status = { time: string; rec: number[] }
/** A code that the file has no name for. `now`: the machine reports it right now. */
export type Unnamed = { key: string; title: string; code: string; time: string; now: boolean }
export type Reading = {
  key: string
  title: string
  value: string
  /** Empty for what has no codes with names, such as a time, and what is on or off. */
  code: string
  numbers: boolean
}
export type Byte = { at: number; code: string; of: string; changes: boolean }
export type Look = { readings: Reading[]; unnamed: Unnamed[]; bytes: Byte[] }
/** By setting (`state` is one) and code: 0x1B. */
export type Given = Record<string, Record<string, string | number>>

const table = (f: FieldFile) => new Map(Object.entries(f.values ?? {}).map(([code, value]) => [Number(code), value]))
const isClock = (f: FieldFile): f is FieldFile & { as: 'h:m' | 'be16' | 'le16' } =>
  f.as === 'h:m' || f.as === 'be16' || f.as === 'le16'
const bytesOf = (f: FieldFile) => [
  ...(isClock(f) ? clockBytes({ at: f.at, as: f.as }) : [f.at]),
  ...(f.first === undefined ? [] : [f.first]),
]

/** As custom_components/lg_laundry/appliances/models.py reads it. */
export function codeOf(f: FieldFile, rec: number[]): number {
  const first = f.first === undefined ? 0 : (rec[f.first] ?? 0)
  if (first && table(f).has(first)) return first
  if (isClock(f)) return readClock(rec, { at: f.at, as: f.as })
  const code = read(rec, { at: f.at, mask: Number(f.mask ?? f.bit ?? 0xff) })
  return f.as === 'signed' && code > 127 ? code - 256 : code
}
const holds = (when: When | When[] | undefined, rec: number[]) =>
  !when || [when].flat().every((w) => rec[w.at] === Number(w.is))
const saysNothing = (m: ModelFile, rec: number[]) =>
  (m.ignore ?? []).some((text) =>
    text.split(/\s+/).every((part, i) => part === '??' || rec[i] === Number.parseInt(part, 16)),
  )

const allNumbers = (f: FieldFile) => Object.values(f.values ?? {}).every((v) => typeof v === 'number')
/** Nothing is set, which isn't a code that needs a name. */
const unset = (key: string, f: FieldFile, code: number) =>
  code === 0xff || (code === 0 && (key === 'course' || key === 'error' || allNumbers(f)))

const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`

export function look(file: ModelFile, statuses: Status[], names: Names): Look {
  const title = (key: string, f?: FieldFile | null) =>
    f?.name ?? names.sensor[key === 'state' ? 'status' : key]?.name ?? names.binary_sensor[key]?.name ?? key
  const label = (key: string, value: string | number) =>
    names.sensor[key === 'state' ? 'status' : key]?.state?.[String(value)] ?? String(value)
  const used = statuses.filter((s) => s.rec.length === file.size && !saysNothing(file, s.rec))
  const latest = used.at(-1)?.rec
  if (!latest) return { readings: [], unnamed: [], bytes: [] }
  const fields: [string, FieldFile][] = [
    ['state', file.state],
    ...Object.entries(file.fields).filter((e): e is [string, FieldFile] => !!e[1]),
  ]

  const readings = fields.map(([key, f]): Reading => {
    const code = codeOf(f, latest)
    const row = { key, title: title(key, f), numbers: false }
    if (!holds(f.when, latest)) return { ...row, value: 'Not in use', code: '' }
    if (f.bit !== undefined) return { ...row, value: (code !== 0) !== !!f.inverted ? 'On' : 'Off', code: '' }
    if (f.not !== undefined) return { ...row, value: (code !== f.not) !== !!f.inverted ? 'On' : 'Off', code: '' }
    if (!f.values) return { ...row, value: isClock(f) && !f.unit ? clock(code) : String(code), code: '' }
    const value = table(f).get(code)
    if (value === undefined && unset(key, f, code)) return { ...row, value: 'None', code: '' }
    return {
      ...row,
      value: value === undefined ? '' : label(key, value),
      code: hex(code),
      numbers: allNumbers(f),
    }
  })
  for (const [key, f] of [['cycle_time', file.total] as const, ['remaining', file.remaining] as const])
    if (f) readings.splice(1, 0, { key, title: title(key), value: clock(codeOf(f, latest)), code: '', numbers: false })

  const unnamed = new Map<string, Unnamed>()
  for (const { rec, time } of used)
    for (const [key, f] of fields) {
      if (!f.values || !holds(f.when, rec)) continue
      const code = codeOf(f, rec)
      if (table(f).has(code) || unset(key, f, code)) continue
      const id = `${key} ${code}`
      unnamed.delete(id) // the latest one is the last
      unnamed.set(id, { key, title: title(key, f), code: hex(code), time, now: rec === latest })
    }

  const of = new Map<number, string[]>()
  const all = [
    ...fields.map(([key, f]) => [title(key, f), f] as const),
    [title('remaining'), file.remaining] as const,
    ...(file.total ? [[title('cycle_time'), file.total] as const] : []),
  ]
  for (const [name, f] of all) for (const at of bytesOf(f)) of.set(at, [...(of.get(at) ?? []), name])
  const bytes = latest.map(
    (code, at): Byte => ({
      at,
      code: hex(code),
      of: (of.get(at) ?? []).join(', '),
      changes: used.some((s) => s.rec[at] !== code),
    }),
  )
  return { readings, unnamed: [...unnamed.values()].reverse(), bytes }
}

/** A file of the user's own for this model, which has only what differs from the one it extends. */
export const ownFile = (
  model: string,
  kind: ModelFile['kind'],
  base: { name: string; file: ModelFile; stateOnly: boolean },
  today: string,
): Partial<ModelFile> & Pick<ModelFile, 'models' | 'fields'> => ({
  models: [model],
  name: `LG ${kind} ${model}`,
  extends: base.name,
  source: `Made with Laundry Setup, ${today}`,
  // Of these models only the state and the times are the same in others.
  fields: base.stateOnly ? Object.fromEntries(Object.keys(base.file.fields).map((key) => [key, null])) : {},
})

/** `own` with these names in it. `now` is what the integration makes of `own`, with all that it extends. */
export function named<T extends Partial<ModelFile> & Pick<ModelFile, 'fields'>>(
  own: T,
  now: ModelFile,
  given: Given,
): T {
  const out = { ...own, fields: { ...own.fields } }
  for (const [key, codes] of Object.entries(given)) {
    const f = key === 'state' ? now.state : now.fields[key]
    if (!f) continue
    const values = table(f)
    for (const [code, value] of Object.entries(codes)) values.set(Number(code), value)
    const more = {
      ...f,
      values: Object.fromEntries([...values].sort(([a], [b]) => a - b).map(([code, value]) => [hex(code), value])),
    }
    if (key === 'state') out.state = more
    else out.fields[key] = more
  }
  return out
}

/** The names in `now` that `before` doesn't have, or has differently. */
export function added(
  now: ModelFile,
  before: ModelFile | undefined,
): { setting: string; code: string; name: string }[] {
  const all = (m: ModelFile) => [['state', m.state] as const, ...Object.entries(m.fields)]
  const old = new Map(before ? all(before) : [])
  return all(now).flatMap(([setting, f]) => {
    if (!f) return []
    const was = old.get(setting)
    if (!f.values) return was ? [] : [{ setting, code: f.bit ?? '', name: f.name ?? setting }]
    const known = table(was ?? { at: 0 })
    return [...table(f)]
      .filter(([code, value]) => known.get(code) !== value)
      .map(([code, value]) => ({ setting, code: hex(code), name: String(value) }))
  })
}
