// How a status is read with a field of a model file, as custom_components/lg_laundry/appliances/models.py does it, and a new
// file of the user's own. Only arithmetic, like find.ts.
import { clockBytes, read, readClock } from './find.ts'
import type { FieldFile, ModelFile, When } from './models.ts'

/** A model file of the user's own, which may have only what differs from the one it extends. */
export type Own = Partial<ModelFile> & Pick<ModelFile, 'models' | 'fields'>

export const table = (f: FieldFile) =>
  new Map(Object.entries(f.values ?? {}).map(([code, value]) => [Number(code), value]))
export const isClock = (f: FieldFile): f is FieldFile & { as: 'h:m' | 'be16' | 'le16' } =>
  f.as === 'h:m' || f.as === 'be16' || f.as === 'le16'
export const isSwitch = (f: FieldFile) => f.bit !== undefined || f.not !== undefined
export const bytesOf = (f: FieldFile) => [
  ...(isClock(f) ? clockBytes({ at: f.at, as: f.as }) : [f.at]),
  ...(f.first === undefined ? [] : [f.first]),
]

export function codeOf(f: FieldFile, rec: number[]): number {
  const first = f.first === undefined ? 0 : (rec[f.first] ?? 0)
  if (first && table(f).has(first)) return first
  if (isClock(f)) return readClock(rec, { at: f.at, as: f.as })
  const code = read(rec, { at: f.at, mask: Number(f.mask ?? f.bit ?? 0xff) })
  return f.as === 'signed' && code > 127 ? code - 256 : code
}
export const isOn = (f: FieldFile, rec: number[]) =>
  (f.not === undefined ? codeOf(f, rec) !== 0 : codeOf(f, rec) !== f.not) !== !!f.inverted
export const holds = (when: When | When[] | undefined, rec: number[]) =>
  !when || [when].flat().every((w) => rec[w.at] === Number(w.is))
export const saysNothing = (ignore: string[] | undefined, rec: number[]) =>
  (ignore ?? []).some((text) =>
    text.split(/\s+/).every((part, i) => part === '??' || rec[i] === Number.parseInt(part, 16)),
  )

export const allNumbers = (f: FieldFile) => !!f.values && Object.values(f.values).every((v) => typeof v === 'number')
/** The bits of the record that a field is read from: byte and mask. */
export const bitsOf = (f: FieldFile): [number, number][] =>
  bytesOf(f).map((at) => [at, at === f.at && !isClock(f) ? Number(f.mask ?? f.bit ?? 0xff) : 0xff])

/** A state that several bytes tell together, whatever the state's own code says. The last one that holds counts. */
export type Overrides = { overrides?: { state: string; when: When | When[] }[] }
export const overridden = (file: Overrides | null | undefined, rec: number[]): string | undefined =>
  file?.overrides?.findLast((o) => holds(o.when, rec))?.state

/** Nothing is set, which isn't a code that needs a name. */
export const unset = (key: string, f: FieldFile, code: number) =>
  code === 0xff || (code === 0 && (key === 'course' || key === 'error' || allNumbers(f)))

export const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`

/** A file of the user's own for this model, which has only what differs from the one it extends. */
export const ownFile = (
  model: string,
  kind: ModelFile['kind'],
  base: { name: string; file: ModelFile; stateOnly: boolean },
  today: string,
): Own => ({
  models: [model],
  name: `LG ${kind} ${model}`,
  extends: base.name,
  source: `Made with Laundry Setup, ${today}`,
  // Of these models only the state and the times are the same in others.
  fields: base.stateOnly ? Object.fromEntries(Object.keys(base.file.fields).map((key) => [key, null])) : {},
})

/** `own` with all of the file it extends. */
export const over = (base: ModelFile, own: Own): ModelFile => ({
  ...base,
  ...own,
  fields: Object.fromEntries(Object.entries({ ...base.fields, ...own.fields }).filter(([, f]) => f)),
})
