// The model files of the integration and the names of its settings, read from this repository.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const integration = join(import.meta.dirname, '../../../custom_components/lg_laundry')

export type FieldFile = {
  at: number
  as?: string
  mask?: string
  bit?: string
  not?: number
  inverted?: boolean
  values?: Record<string, string | number>
  when?: unknown
  first?: number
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
  fields: Record<string, FieldFile | null>
}

export const hex = (code: number) => `0x${code.toString(16).toUpperCase().padStart(2, '0')}`

export function knownModels(): ModelFile[] {
  const folder = join(integration, 'appliances/models')
  const raw = new Map<string, ModelFile>()
  for (const file of readdirSync(folder))
    if (file.endsWith('.json')) raw.set(file.slice(0, -5), JSON.parse(readFileSync(join(folder, file), 'utf8')))
  const whole = (m: ModelFile): ModelFile => {
    const parent = m.extends && raw.get(m.extends)
    if (!parent) return m
    const base = whole(parent)
    return { ...base, ...m, fields: { ...base.fields, ...m.fields } }
  }
  return [...raw.values()].map(whole)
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
