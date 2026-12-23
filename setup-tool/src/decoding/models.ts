// The model files of the integration and the names of its settings, read from this repository.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const integration = join(import.meta.dirname, '../../../custom_components/lg_laundry')

export type When = { at: number; is: string }
export type FieldFile = {
  at: number
  as?: string
  mask?: string
  bit?: string
  not?: number
  inverted?: boolean
  values?: Record<string, string | number>
  when?: When | When[]
  first?: number
  unit?: string
  name?: string
}
export type ModelFile = {
  models: string[]
  name?: string
  kind: 'washer' | 'dryer'
  extends?: string
  size: number
  source?: string
  notes?: string
  state: FieldFile
  remaining: FieldFile
  total?: FieldFile
  unlisted?: 'all' | 'state'
  ignore?: string[]
  fields: Record<string, FieldFile | null>
}

export const hex = (code: number) => `0x${code.toString(16).toUpperCase().padStart(2, '0')}`

/** By the name of their file. */
function modelFiles(): Map<string, ModelFile> {
  const folder = join(integration, 'appliances/models')
  const raw = new Map<string, ModelFile>()
  for (const file of readdirSync(folder))
    if (file.endsWith('.json')) raw.set(file.slice(0, -5), JSON.parse(readFileSync(join(folder, file), 'utf8')))
  return raw
}

/** With all of the file it extends. */
export function whole(m: Partial<ModelFile>, files = modelFiles()): ModelFile {
  const parent = m.extends && files.get(m.extends)
  if (!parent) return m as ModelFile
  const { unlisted: _, ...base } = whole(parent, files)
  const fields = Object.entries({ ...base.fields, ...m.fields }).filter(([, f]) => f)
  return { ...base, ...m, fields: Object.fromEntries(fields) }
}

export const knownModels = (): ModelFile[] => [...modelFiles().values()].map((m) => whole(m))

/** One of the integration's files, by its name or by its first model, which is how Home Assistant calls it. */
export function modelFile(id: string): { name: string; file: ModelFile } | undefined {
  const files = modelFiles()
  const found = [...files].find(([name, m]) => name === id || m.models[0] === id)
  return found && { name: found[0], file: whole(found[1], files) }
}

type Named = Record<string, { name: string; state?: Record<string, string> }>

// What the entities are called: { sensor: { course: { name, state: { heavy_duty: 'Heavy Duty' } } }, binary_sensor: ... }
export function names(): { sensor: Named; binary_sensor: Named } {
  return JSON.parse(readFileSync(join(integration, 'translations/en.json'), 'utf8')).entity
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, '')

// The integration's word for something a person typed, if it has one: "heavy duty" is heavy_duty.
export function lookUp(text: string, words: Record<string, string>): string | undefined {
  return Object.entries(words).find(([key, label]) => plain(label) === plain(text) || plain(key) === plain(text))?.[0]
}
