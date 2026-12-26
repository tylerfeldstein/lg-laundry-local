// Offering a machine to the project: one model file with what was confirmed at the machine, records that prove it, and the
// address on GitHub where it becomes a pull request. Nothing here sends anything. docs/other-models.md has the steps.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { isDeepStrictEqual as same } from 'node:util'
import { safe } from '../transcript.ts'
import { codeOf, holds, isOn, isSwitch, overridden, saysNothing, table } from './codes.ts'
import { type FieldFile, hex, lookUp, type ModelFile, names, type When, whole } from './models.ts'
import type { Answer, CodeView, FileSample, Heard, Kind, SettingView, Value, View } from './types.ts'

const REPOSITORY = 'https://github.com/tylerfeldstein/lg-laundry-local'
const FOLDER = 'custom_components/lg_laundry/appliances/models'
const folder = join(import.meta.dirname, '../../..', FOLDER)

/** `missing`: what to do before offering, in sentences, or once it is `ready`, what would make it better. `unchecked`: names that nobody confirmed, which are left out. */
export type Offer = { ready: boolean; missing: string[]; checked: number; unchecked: number }

/** A model file as it is written, which may have more than this tool works with. */
type Raw = Partial<Omit<ModelFile, 'total'>> & {
  total?: FieldFile | null
  overrides?: { state: string; when: When | When[] }[]
  silent_when_off?: boolean
  record?: unknown
  samples?: FileSample[]
}

const words = names()
const total = (key: string) => key === 'total' || key === 'cycle_time'

// ---- What was confirmed

/** It has two names, or its name is also that of another code, and nobody has said yet which is right. */
const doubtful = (s: SettingView, c: CodeView) =>
  c.checked !== 'yes' && (c.rivals.length > 0 || s.twice.some((t) => t.codes.includes(c.code)))

const right = (s: SettingView, c: CodeView) =>
  c.value !== null && c.checked !== 'no' && (c.from === 'you' || c.checked === 'yes') && !doubtful(s, c)
const rightCodes = (s: SettingView) => s.codes.filter((c) => right(s, c))

/** Several places explain the answers equally well, and nobody has checked the one that was taken. */
const guessed = (s: SettingView) =>
  s.from === 'you' && (s.certainty === 'open' || s.certainty === 'none') && !s.codes.some((c) => c.checked === 'yes')

/** For what has no names for its codes: a time, a number, or something that is on or off. */
function rightWithoutCodes(s: SettingView, view: View): boolean {
  if (s.codes.some((c) => c.checked === 'no')) return false
  if (s.codes.some((c) => c.checked === 'yes')) return true
  // Once in two times a switch is right by chance, so it has to be right both on and off. A place that somebody only picked
  // proves nothing.
  return fitting(s, view) > (s.what === 'switch' ? 1 : 0)
}
/** How many different values someone said that are read right. */
const fitting = (s: SettingView, view: View) =>
  new Set(view.answers.filter((a) => a.key === s.key && a.fits).map((a) => a.label)).size

/** Its codes have names. A number may have some too, such as the minutes of Time Dry. */
const coded = (s: SettingView) =>
  s.what === 'choice' || s.what === 'state' || s.codes.some((c) => c.value !== null && typeof c.value !== 'boolean')

export function offer(view: View): Offer {
  let checked = 0
  let unchecked = 0
  for (const s of view.settings) {
    const named = coded(s) ? s.codes.filter((c) => c.value !== null) : []
    const good = guessed(s) ? 0 : coded(s) ? rightCodes(s).length : Number(rightWithoutCodes(s, view))
    checked += good
    unchecked += (coded(s) ? named.length : 1) - good
  }
  const missing: string[] = []
  if (view.needs.includes('state')) missing.push('Say what the machine is doing, so that its status can be found.')
  if (view.needs.includes('remaining'))
    missing.push('Enter the time on the display for a few courses, so that the time remaining can be found.')
  const courses = view.settings.find((s) => s.key === 'course')
  const skipped = view.tasks.some((t) => t.id === 'courses' && t.state === 'skipped')
  if (courses && guessed(courses))
    missing.push('Name a few more courses. The ones so far fit more than one place in the machine’s status.')
  else if (!skipped && !courses?.codes.some((c) => right(courses, c) || (c.from === 'model' && c.checked !== 'no')))
    missing.push('Name the courses on the dial, or confirm the ones that are shown.')
  else if (!checked) missing.push('Confirm at the machine that the names on this page are right.')
  if (view.settings.some((s) => s.key === 'remaining' && s.codes.some((c) => c.checked === 'no')))
    missing.push('Correct the time remaining, which isn’t what the display shows.')
  const ready = !missing.length
  const nameless = view.settings.flatMap((s) =>
    s.codes.filter((c) => c.value === null && c.seen).map((c) => `${s.title} ${c.code}`),
  )
  if (nameless.length)
    missing.push(
      `Name what has no name yet, if the machine shows one: ${nameless.slice(0, 6).join(', ')}${nameless.length > 6 ? ' and others' : ''}.`,
    )
  const list = new Intl.ListFormat('en', { type: 'conjunction' })
  for (const s of view.settings) {
    for (const t of s.twice)
      missing.push(
        `Check ${s.title} ${list.format(t.codes)} at the machine. You named both of them ${t.label}, and one may be a slip.`,
      )
    // Two positions of the dial can have one code, so it may be no slip. Checking the code settles it either way.
    for (const c of s.codes.filter((c) => c.rivals.length && c.checked !== 'yes'))
      missing.push(
        `Confirm the name of ${s.title} ${c.code} in the check round. It was called ${list.format([c.label, ...c.rivals.map((r) => r.label)])}.`,
      )
    // The state and the time are in the file in any case.
    if (coded(s) || s.from !== 'you' || !s.bytes.length || s.key === 'remaining' || total(s.key)) continue
    if (!guessed(s) && !rightWithoutCodes(s, view))
      missing.push(
        s.what === 'switch'
          ? `Say what ${s.title} shows once while it’s on and once while it’s off, so that it can be in the file.`
          : `Enter what the machine shows for ${s.title}, so that it can be in the file.`,
      )
  }
  const time = view.settings.find((s) => s.key === 'remaining')
  if (time?.from === 'similar' && !rightWithoutCodes(time, view))
    missing.push(
      'Enter the time on the display once. The time remaining is read as on a similar model, and nobody has compared it.',
    )
  if (view.answers.some((a) => !a.fits)) missing.push('Correct or delete the answers that don’t fit the others.')
  return { ready, missing, checked, unchecked }
}

// ---- The model file

const ORDER = [...Object.keys(words.sensor), ...Object.keys(words.binary_sensor)]
const place = (key: string) => (ORDER.includes(key) ? ORDER.indexOf(key) : ORDER.length)
const FIELD_KEYS = ['name', 'at', 'first', 'as', 'mask', 'bit', 'not', 'inverted', 'when', 'unit', 'values'] as const

/** Always in the same order, so that a second offer changes only the lines that say something else. */
const tidy = (f: FieldFile): FieldFile =>
  Object.fromEntries(
    FIELD_KEYS.filter((k) => f[k] !== undefined).map((k) => [
      k,
      k === 'values'
        ? Object.fromEntries([...table(f)].sort(([a], [b]) => a - b).map(([code, value]) => [hex(code), value]))
        : f[k],
    ]),
  ) as FieldFile

const equal = (a: FieldFile | null | undefined, b: FieldFile | null | undefined) =>
  !a || !b ? !a && !b : same(tidy(a), tidy(b))

/** Where it is, without what it is called there. */
const spot = ({ values: _, name: __, ...f }: FieldFile) => tidy(f)

/** The integration's files as they are written, without those they extend. */
export function files(): Map<string, Raw> {
  const found = readdirSync(folder).filter((f) => f.endsWith('.json'))
  return new Map(found.map((f) => [f.slice(0, -5), JSON.parse(readFileSync(join(folder, f), 'utf8'))]))
}

/** The field with the names that may stay, or null if nothing of it may. */
function kept(f: FieldFile, s: SettingView, view: View): FieldFile | null {
  if (guessed(s)) return null
  if (!f.values) {
    const wrong = s.codes.some((c) => c.checked === 'no')
    return !wrong && (s.from === 'model' || rightWithoutCodes(s, view)) ? f : null
  }
  const may = new Set(
    s.codes.filter((c) => right(s, c) || (c.from === 'model' && c.checked !== 'no')).map((c) => Number(c.code)),
  )
  const values = [...table(f)].filter(([code]) => may.has(code))
  return values.length ? { ...f, values: Object.fromEntries(values.map(([code, v]) => [hex(code), v])) } : null
}

const without = (f: FieldFile, wrong: (c: CodeView, s: SettingView) => boolean, s?: SettingView): FieldFile => {
  const codes = new Set(s?.codes.filter((c) => wrong(c, s)).map((c) => Number(c.code)))
  const values = [...table(f)].filter(([code]) => !codes.has(code))
  return { ...f, values: Object.fromEntries(values.map(([code, v]) => [hex(code), v])) }
}

/**
 * What the project has for this model stays, even if it isn't in the user's file, which may be older. Only a code that
 * someone found to be wrong goes. The project's name for the setting stays too.
 */
function merged(now: FieldFile | null, before: FieldFile | undefined, s?: SettingView): FieldFile | null {
  if (!before) return now
  if (now && !same(spot(now), spot(before))) return before.name ? { ...now, name: before.name } : now
  const a = now?.values
  const b = before.values
  if (!b) return s?.codes.some((c) => c.checked === 'no') ? null : before
  const rest = without(before, (c) => c.checked === 'no', s)
  const all = { ...rest, values: { ...rest.values, ...(now ? a : {}) } }
  return table(all).size ? all : null
}

/** With the integration's words, which it may have got since somebody typed theirs. What Home Assistant has stays as it is. */
function inOurWords(key: string, f: FieldFile): FieldFile {
  const { name, ...rest } = f
  const ours = words.sensor[key] ?? words.binary_sensor[key]
  const out: FieldFile = name && !ours ? { name, ...rest } : rest
  const { state } = words.sensor[key] ?? {}
  if (!f.values || !state) return out
  const word = (v: string | number) => (typeof v === 'string' && !(v in state) ? (lookUp(v, state) ?? v) : v)
  return { ...out, values: Object.fromEntries(Object.entries(f.values).map(([code, v]) => [code, word(v)])) }
}

/** The status and the times are called the same on every machine. */
const unnamed = ({ name: _, ...f }: FieldFile): FieldFile => f

export type Contribution = {
  file: ModelFile
  /** What Home Assistant has now, for the file it extends. */
  own: Partial<ModelFile> | null
  view: View
  heard: Heard[]
  /** The model on the machine's sticker. */
  label: string
  /** The ThinQ model, if `own` doesn't have it. */
  model?: string
  /** What must not get into the file, not even as bytes of a status: the machine's id, the Wi-Fi's name, addresses. */
  secret?: string[]
}

/** `all`: the project's files, by name. */
export function contribution(
  { own, heard, label, model, secret = [], ...o }: Contribution,
  all = files(),
): { name: string; text: string } {
  const file = { ...o.file, state: unnamed(o.file.state), remaining: unnamed(o.file.remaining) }
  if (o.file.total) file.total = unnamed(o.file.total)
  const thinq = model ?? own?.models?.[0] ?? file.models[0] ?? ''
  const known = all as Map<string, ModelFile>
  const written = all.get(thinq) ?? [...all.values()].find((m) => m.models?.[0] === thinq)
  // One file is for several models. This one gets its own, which has only what is different.
  const shared = written ? undefined : [...all].find(([, m]) => m.models?.includes(thinq))
  const sticker = onSticker(label)

  const [parent, base] = shared ?? (written ? [] : (baseOf(file, own, known) ?? []))
  /** What the project has for this model so far, with all that it extends. */
  const before = (written || shared) && whole((written ?? base) as ModelFile, known)

  // Someone else may have given a setting another key since. It is the one in the same place.
  const keys = new Map(
    Object.entries(file.fields).flatMap(([key, f]) => {
      const others = before && !before.fields[key] && f ? Object.entries(before.fields) : []
      const [now] = others.find(([k, x]) => x && !file.fields[k] && same(spot(x), spot(f as FieldFile))) ?? []
      return now ? [[key, now] as const] : []
    }),
  )
  const renamed = <T extends { key: string }>(x: T): T => (keys.has(x.key) ? { ...x, key: keys.get(x.key) } : x) as T
  const view = { ...o.view, settings: o.view.settings.map(renamed), answers: o.view.answers.map(renamed) }
  file.fields = Object.fromEntries(
    Object.entries(file.fields).map(([old, f]) => {
      const key = keys.get(old) ?? old
      return [key, f && inOurWords(key, f)]
    }),
  )
  const about = new Map(view.settings.map((s) => [s.key, s]))

  const fields: Record<string, FieldFile> = {}
  for (const key of new Set([...Object.keys(before?.fields ?? {}), ...Object.keys(file.fields)])) {
    const f = file.fields[key]
    const s = about.get(key)
    const good = merged(f && s ? kept(f, s, view) : null, before?.fields[key] ?? undefined, s)
    if (good) fields[key] = tidy(good)
  }
  const states = about.get('state')
  const state = tidy(
    merged(
      // The names of similar models may stay here, and the notes say which they are.
      without(file.state, (c, s) => c.checked === 'no' || c.value === null || (!!before && !right(s, c)), states),
      before?.state,
      states,
    ) ?? file.state,
  )
  const timeOf = (field: FieldFile | undefined, old: FieldFile | undefined, is: (key: string) => boolean) => {
    const s = view.settings.find((x) => is(x.key))
    if (s?.codes.some((c) => c.checked === 'no')) return undefined
    return before && !(s && rightWithoutCodes(s, view)) ? old : field
  }
  const remaining = timeOf(file.remaining, before?.remaining, (key) => key === 'remaining') ?? file.remaining
  const length = timeOf(file.total, before?.total, total)

  const out: Raw = written
    ? structuredClone(written)
    : {
        models: [thinq],
        name: sticker ? `LG ${sticker} ${file.kind}` : `LG ${file.kind} ${thinq}`,
        ...(parent ? { extends: parent } : { kind: file.kind, size: file.size }),
        source: SOURCE,
        fields: {},
      }
  const inherited = out.extends ? whole(known.get(out.extends) as ModelFile, known) : undefined
  const was = before ?? inherited
  if (!equal(state, was?.state)) out.state = state
  if (was && was.size !== file.size) out.size = file.size
  if (!equal(remaining, was?.remaining)) out.remaining = tidy(remaining)
  if (!equal(length, was?.total)) out.total = length ? tidy(length) : null
  if (!length && !inherited?.total) delete out.total
  if (!out.extends && !written)
    for (const key of ['overrides', 'ignore', 'silent_when_off'] as const) {
      const value = (file as Raw)[key]
      if (value !== undefined) Object.assign(out, { [key]: value })
    }
  const { record } = file as Raw
  if (record && !same(record, (was as Raw | undefined)?.record)) out.record = record

  const mine: Record<string, FieldFile | null> = { ...out.fields }
  for (const key of new Set([...Object.keys(was?.fields ?? {}), ...Object.keys(fields)])) {
    const now = fields[key]
    if (before && equal(now, before.fields[key])) continue
    // Of a similar model nothing is taken over silently: what was confirmed is written out, and the rest is taken away.
    if (now) mine[key] = now
    else if (inherited?.fields[key]) mine[key] = null
    else delete mine[key]
  }
  const old = Object.keys(written?.fields ?? {})
  const rank = (key: string) => (old.includes(key) ? old.indexOf(key) - old.length : place(key))
  const sorted = Object.entries(mine).sort(
    ([a, x], [b, y]) =>
      (written ? 0 : Number(x === null) - Number(y === null)) || rank(a) - rank(b) || (a < b ? -1 : 1),
  )
  out.fields = Object.fromEntries(sorted)

  const complete = { ...file, state, remaining, fields } as ModelFile & Raw
  if (length) complete.total = length
  else delete complete.total
  const said = heard.filter(({ rec }) => !hasSecret(rec, secret))
  out.samples = samples(complete, view, said, written?.samples ?? [])
  if (!out.samples.length) delete out.samples
  const notes = noted({
    old: written?.notes ?? '',
    file: complete,
    before: before || null,
    view,
    heard,
    proof: out.samples ?? [],
    similar: shared ? '' : (parent ?? ''),
  })
  if (notes) out.notes = notes
  else delete out.notes
  if (written && sticker && offer(view).checked && !`${out.name} ${out.source}`.includes(sticker))
    out.source = [out.source, `Checked on an LG ${sticker}.`]
      .filter(Boolean)
      .join(out.source?.endsWith('.') ? ' ' : '. ')
  return { name: `${thinq.replace(/[^\w.-]/g, '_')}.json`, text: format(inOrder(out)) }
}

/** People type it from the sticker in small letters too, where nothing tells it from a server's name or a serial number. */
const onSticker = (label: string) =>
  [...label.replace(/\s+/g, ' ').trim().toUpperCase().replace(/^LG /, '')].slice(0, 40).join('')

const TOP = [
  ...[
    'models',
    'name',
    'kind',
    'extends',
    'size',
    'source',
    'notes',
    'request',
    'silent_when_off',
    'unlisted',
    'record',
  ],
  ...['state', 'overrides', 'ignore', 'remaining', 'total', 'fields', 'samples'],
]
const inOrder = (file: Raw) =>
  Object.fromEntries(Object.entries(file).sort(([a], [b]) => TOP.indexOf(a) - TOP.indexOf(b)))

const SOURCE = 'Read from the machine by its owner with Laundry Setup.'

/** The similar model whose state and times this one has. If they are anywhere else, the file stands alone. */
function baseOf(file: ModelFile, own: Partial<ModelFile> | null, known: Map<string, ModelFile>) {
  const fits = ([, raw]: [string, ModelFile]) => {
    const base = whole(raw, known)
    const { values: _, ...at } = file.state
    const { values: __, ...there } = base.state
    const alike = base.kind === file.kind && base.size === file.size && equal(at, there)
    return alike && equal(file.remaining, base.remaining)
  }
  const name = own?.extends ?? file.extends
  if (name) return [...known].filter((one) => one[0] === name && fits(one))[0]
  // Nothing was changed about it yet, so there is no file of the user's that would say it.
  const same = [...known].filter((one) => fits(one) && equal(whole(one[1], known).state, file.state))
  return same.find(([, m]) => m.unlisted) ?? same[0]
}

// Sentences for the maintainer. They are written anew with every offer, and what a person wrote around them stays.
const STATES = /Of the states, .*? confirmed on the machine\. The others are those of .*?\.(?= |$)/
const NAMELESS = /Codes without a name: .*?\.(?= |$)/
const FEW = /Found with few answers: (.*?)\.(?= |$)/
const UNCOMPARED = /Nobody compared these with the machine: (.*?)\.(?= |$)/

type Noted = {
  /** The notes the project has. */
  old: string
  file: ModelFile & Raw
  /** What the project has for this model. */
  before: ModelFile | null
  view: View
  heard: Heard[]
  proof: FileSample[]
  /** The similar model it extends. */
  similar: string
}

function noted({ old, file, before, view, heard, proof, similar }: Noted): string {
  const label = (state: unknown) => words.sensor.status?.state?.[String(state)] ?? String(state)
  const states = view.settings.find((s) => s.key === 'state')
  const wasThere = old.match(STATES)?.[0]
  const sure = new Set([
    ...proof.filter((s) => s.reads.state).map((s) => codeOf(file.state, [...Buffer.from(s.data, 'hex')])),
    ...(states ? rightCodes(states).map((c) => Number(c.code)) : []),
  ])
  const all = table(file.state)
  const confirmed = [...all].filter(([code]) => sure.has(code)).map(([code, s]) => `${label(s)} ${hex(code)}`)
  const guesses =
    confirmed.length < all.size && (wasThere || states?.codes.some((c) => c.from === 'similar' && !right(states, c)))
  const others = similar || wasThere?.match(/those of (.*)\.$/)?.[1] || 'similar models'
  const nameless = new Set(
    [...(old.match(NAMELESS)?.[0].matchAll(/(\w+) (0x[0-9A-F]{2})/g) ?? [])]
      .filter(([, key = '', code]) => !table(file.fields[key] ?? { at: 0 }).has(Number(code)))
      .map(([all]) => all),
  )
  for (const s of view.settings.filter(coded))
    for (const c of s.codes) if (c.seen && c.value === null) nameless.add(`${s.key} ${c.code}`)

  const fieldOf = (m: ModelFile | null, key: string) =>
    m && (key === 'total' || key === 'remaining' || key === 'state' ? m[key] : m.fields[key])
  const settingOf = (key: string) => view.settings.find((s) => s.key === key || (key === 'total' && total(s.key)))
  /** What the notes said before, if it is still read in the same place. */
  const still = (sentence: RegExp) =>
    (old.match(sentence)?.[1]?.split(', ') ?? []).filter((key) => {
      if (key === 'overrides') return !!file.overrides?.length
      const [now, then] = [fieldOf(file, key), fieldOf(before, key)]
      return now && then && same(spot(now), spot(then))
    })
  const inOrder = (keys: string[]) =>
    [...new Set(keys)].sort((a, b) => order(a) - order(b) || (a < b ? -1 : 1)).join(', ')

  // One code that was checked says little about the place.
  const proved = (s?: SettingView) => !!s && (coded(s) ? rightCodes(s).length : fitting(s, view)) > 1
  const few = [
    ...still(FEW).filter((key) => !proved(settingOf(key))),
    ...view.settings
      .filter((s) => s.from === 'you' && s.certainty === 'likely')
      .map((s) => (total(s.key) ? 'total' : s.key))
      .filter((key) => fieldOf(file, key)),
  ]

  const compared = (key: string) => {
    const s = settingOf(key)
    if (key !== 'overrides') return !!s && rightWithoutCodes(s, view)
    const said = view.answers.filter((a) => a.key === 'state' && a.fits)
    const shown = (o: { state: string; when: When | When[] }) =>
      said.some((a) => a.label === label(o.state) && heard.some((h) => h.time === a.time && holds(o.when, h.rec)))
    return !!file.overrides?.every(shown)
  }
  // What the project has stays, unless this machine showed something else.
  const taken = (before ? [] : ['remaining', 'total', 'overrides']).filter((key) => {
    if (key === 'overrides') return !!file.overrides?.length
    const s = settingOf(key)
    // A place that was picked by hand is no better than that of a similar model.
    return s && fieldOf(file, key) && (s.from === 'similar' || (s.from === 'you' && s.certainty === 'sure'))
  })
  const uncompared = [...still(UNCOMPARED), ...taken].filter((key) => !compared(key))

  const byPeople = [STATES, NAMELESS, FEW, UNCOMPARED].reduce((text, ours) => text.replace(ours, ''), old)
  return [
    byPeople.replace(/ {2,}/g, ' ').trim(),
    guesses &&
      `Of the states, ${confirmed.length ? `only ${confirmed.join(', ')} ${confirmed.length > 1 ? 'were' : 'was'}` : 'none was'} confirmed on the machine. The others are those of ${others}.`,
    uncompared.length && `Nobody compared these with the machine: ${inOrder(uncompared)}.`,
    nameless.size && `Codes without a name: ${[...nameless].sort().join(', ')}.`,
    few.length && `Found with few answers: ${inOrder(few)}.`,
  ]
    .filter(Boolean)
    .join(' ')
}

/** The state and the times first, as in the file. */
const order = (key: string) => (key === 'state' ? -3 : key === 'remaining' ? -2 : key === 'total' ? -1 : place(key))

// ---- A machine that can't be finished

export type Report = {
  model: string
  kind: Kind
  /** The model on the machine's sticker. */
  label: string
  view: View
  answers: Answer[]
  heard: Heard[]
  secret?: string[]
}

/** Records are 20 to 60 bytes, and an issue takes a file of 25 MB, but somebody has to read it. */
const MOST = 300

/**
 * What was found out about a machine whose status or time can't be found, for an issue: every name with the record it was given
 * for, and the other records. It isn't a model file, and Home Assistant can't use it.
 */
export function report({ model, kind, label, view, answers, heard, secret = [] }: Report): {
  name: string
  text: string
} {
  const data = (rec: number[]) => Buffer.from(rec).toString('hex')
  const title = (key: string) => view.settings.find((s) => s.key === key)?.title ?? key
  const usable = <T extends { rec: number[] }>(all: T[]) => all.filter(({ rec }) => !hasSecret(rec, secret))
  const named: FileSample[] = []
  for (const a of usable(answers)) {
    // What was said about one record is together. If someone gave it two names for one setting, both have to be seen.
    const same = named.find((s) => s.data === data(a.rec) && !(a.key in s.reads))
    if (same) same.reads[a.key] = a.value
    else named.push({ data: data(a.rec), reads: { [a.key]: a.value } })
  }
  // In the order in which they came, and each once: what follows what tells a clock from a counter.
  const others = [...new Set(usable(heard).map((h) => data(h.rec)))].slice(-MOST)
  const found = view.settings.filter((s) => s.bytes.length && !guessed(s))
  const sticker = onSticker(label)
  const file = {
    unfinished: `This isn’t a model file yet, because Laundry Setup couldn’t find ${view.needs.map((key) => (key === 'state' ? 'the status' : 'the time remaining')).join(' and ') || 'everything'} in what the machine reports.`,
    models: [model],
    name: sticker ? `LG ${sticker} ${kind}` : `LG ${kind} ${model}`,
    kind,
    settings: Object.fromEntries(answers.map((a) => [a.key, title(a.key)])),
    found: Object.fromEntries(
      found.map((s) => [
        s.key,
        {
          bytes: s.bytes,
          certainty: s.certainty,
          ...(rightCodes(s).length ? { values: Object.fromEntries(rightCodes(s).map((c) => [c.code, c.value])) } : {}),
        },
      ]),
    ),
    samples: named,
    records: others,
  }
  return { name: `${model.replace(/[^\w.-]/g, '_')}-unfinished.json`, text: format(file) }
}

// ---- Nothing private in the bytes

/** The ways in which something private could be in a record. Two letters are in every other one by chance. */
function asBytes(secret: string): Buffer[] {
  const text = secret.trim()
  const out = ['utf8', 'utf16le'].map((form) => Buffer.from(text, form as BufferEncoding))
  const plain = text.replace(/[\s:.-]/g, '')
  if (/^(?:[0-9a-f]{2}){4,}$/i.test(plain)) {
    const bytes = Buffer.from(plain, 'hex')
    // The last six bytes of a machine's id are its hardware address.
    out.push(bytes, ...(bytes.length === 16 ? [bytes.subarray(-6)] : []))
  }
  return out.filter((bytes) => bytes.length > 2)
}

function hasSecret(rec: number[], secret: string[]): boolean {
  // Text may be written in capitals. For the bytes of an address that hardly makes a difference.
  const small = (bytes: number[]) => Buffer.from(bytes.map((b) => (b > 64 && b < 91 ? b + 32 : b)))
  return secret.some((one) => asBytes(one).some((bytes) => small(rec).includes(small([...bytes]))))
}

// ---- Samples

/** What the integration makes of a record: everything the file has. `code` tells the values of one setting apart. */
function readings(file: ModelFile & Raw, rec: number[]): Map<string, { value: Value; code: number }> {
  const out = new Map<string, { value: Value; code: number }>()
  const code = codeOf(file.state, rec)
  const state = table(file.state).get(code)
  // Several bytes tell this state together, so it says nothing about the code alone.
  if (state !== undefined && (overridden(file, rec) ?? state) === state) out.set('state', { value: state, code })
  const times = [['remaining', file.remaining] as const, ['total', file.total] as const]
  for (const [key, f] of [...times, ...Object.entries(file.fields)]) {
    if (!f || !holds(f.when, rec)) continue
    const now = codeOf(f, rec)
    const value = isSwitch(f) ? isOn(f, rec) : f.values ? table(f).get(now) : now
    if (value !== undefined) out.set(key, { value, code: now })
  }
  return out
}

/** Few records that together have every confirmed code. Those of the file so far stay, as long as they are needed. */
function samples(file: ModelFile & Raw, view: View, heard: Heard[], old: FileSample[]): FileSample[] {
  const codes = new Set<string>()
  const settings = new Set<string>()
  for (const s of view.settings) {
    if (guessed(s)) continue
    const key = total(s.key) ? 'total' : s.key
    if (coded(s)) for (const c of rightCodes(s)) codes.add(`${key} ${Number(c.code)}`)
    else if (rightWithoutCodes(s, view)) settings.add(key)
  }
  const usable = (rec: number[]) => rec.length === file.size && !saysNothing(file.ignore, rec)
  const seen = (rec: number[]) =>
    [...readings(file, rec)].filter(([key, { code }]) => settings.has(key) || codes.has(`${key} ${code}`))
  // A number or a time has no list of codes, so one that isn't 0 is enough. A switch needs both.
  const shows = (rec: number[]) =>
    seen(rec).flatMap(([key, { value, code }]) =>
      codes.has(`${key} ${code}`)
        ? [`${key} ${code}`]
        : typeof value === 'boolean'
          ? [`${key} ${value}`]
          : value
            ? [key]
            : [],
    )

  const covered = new Set<string>()
  const out: FileSample[] = []
  for (const { data, reads } of old) {
    const rec = [...Buffer.from(data, 'hex')]
    const now = readings(file, rec)
    if (!usable(rec)) continue
    const again = Object.keys(reads).flatMap((key) => {
      const r = now.get(key)
      return r ? [[key, r.value] as const] : []
    })
    if (!again.length) continue
    for (const one of shows(rec)) if (again.some(([key]) => key === one.split(' ')[0])) covered.add(one)
    out.push({ data, reads: Object.fromEntries(again) })
  }

  const answered = new Set(view.answers.filter((a) => a.fits).map((a) => a.time))
  const records = new Map<string, { rec: number[]; shows: string[]; proof: boolean }>()
  for (const { rec, time } of heard) {
    if (!usable(rec)) continue
    const data = Buffer.from(rec).toString('hex')
    const proof = answered.has(time) || !!records.get(data)?.proof
    records.set(data, { rec, shows: shows(rec), proof })
  }
  const left = new Set([...records.values()].flatMap((r) => r.shows).filter((one) => !covered.has(one)))
  const chosen: { data: string; shows: string[] }[] = []
  // Always the record with the most that is still left. If two have as much, the one that someone answered about.
  while (left.size) {
    const [best] = [...records]
      .map(([data, r]) => ({ data, ...r, gain: r.shows.filter((one) => left.has(one)).length }))
      .sort((a, b) => b.gain - a.gain || Number(b.proof) - Number(a.proof) || (a.data < b.data ? -1 : 1))
    if (!best?.gain) break
    chosen.push(best)
    for (const one of best.shows) left.delete(one)
  }
  // The later ones together may have all that an early one has.
  for (const c of [...chosen]) {
    const others = new Set([...covered, ...chosen.flatMap((o) => (o === c ? [] : o.shows))])
    if (c.shows.every((x) => others.has(x))) chosen.splice(chosen.indexOf(c), 1)
  }
  // Most switches are off in most records. That is said once for each, and not in every sample.
  const off = new Set([...covered].filter((x) => x.endsWith(' false')))
  const added = chosen.map(({ data }) => {
    const reads = seen([...Buffer.from(data, 'hex')]).filter(
      ([key, { value }]) => value !== false || (!off.has(`${key} false`) && off.add(`${key} false`)),
    )
    reads.sort(([a], [b]) => order(a) - order(b) || (a < b ? -1 : 1))
    return { data, reads: Object.fromEntries(reads.map(([key, { value }]) => [key, value])) }
  })
  return [...out, ...added.sort((a, b) => (a.data < b.data ? -1 : 1))]
}

// ---- How the files are written

const LINE = 98
const SHORT = 80
const one = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(one).join(', ')}]`
    : v && typeof v === 'object'
      ? `{${Object.entries(v)
          .map(([k, x]) => `${JSON.stringify(k)}: ${one(x)}`)
          .join(', ')}}`
      : JSON.stringify(v)

/** Like the files that are there: what is short on one line, and the codes in lines as long as they fit. */
export function format(file: object): string {
  const write = (v: unknown, indent: string, key: string): string => {
    const short = one(v)
    if (!v || typeof v !== 'object' || short.length === 2) return short
    const open = ['', 'models', 'fields', 'samples'].includes(key) || 'values' in v || 'reads' in v
    if (!open && short.length <= SHORT) return short
    const inside = `${indent}  `
    if (Array.isArray(v)) return `[\n${v.map((x) => inside + write(x, inside, '-')).join(',\n')}\n${indent}]`
    const items = Object.entries(v)
    if (key !== 'values' && key !== 'reads')
      return `{\n${items.map(([k, x]) => `${inside}${JSON.stringify(k)}: ${write(x, inside, k)}`).join(',\n')}\n${indent}}`
    const lines: string[] = []
    for (const [i, [k, x]] of items.entries()) {
      const item = `${JSON.stringify(k)}: ${one(x)}${i < items.length - 1 ? ',' : ''}`
      const last = lines.at(-1)
      if (last !== undefined && last.length + 1 + item.length <= LINE) lines[lines.length - 1] = `${last} ${item}`
      else lines.push(item)
    }
    return `{\n${lines.map((l) => inside + l).join('\n')}\n${indent}}`
  }
  return `${write(file, '', '')}\n`
}

// ---- GitHub

// GitHub answers "URI Too Long", but doesn't say from where on. People measured 8,192 bytes for the whole address. Someone who
// isn't signed in is sent to the sign-in first, with this address once more encoded in that one, and there it is lost from
// about 7,600.
const LONGEST = 8000
const LONGEST_SIGNING_IN = 7500

/**
 * Where to offer the file. GitHub makes the copy of the repository and the pull request itself. `whole`: the address has the
 * text. Otherwise it has to be pasted there, always so for a file that exists already.
 */
export function pullRequest(name: string, text: string): { url: string; whole: boolean } {
  if (existsSync(join(folder, name)))
    return { url: `${REPOSITORY}/edit/main/${FOLDER}/${encodeURIComponent(name)}`, whole: false }
  const address = (q: Record<string, string>) => `${REPOSITORY}/new/main/${FOLDER}?${new URLSearchParams(q)}`
  const url = address({ filename: name, value: text })
  // URLSearchParams writes everything but letters, digits and *-._ as %XX in UTF-8, so length is bytes.
  const whole = url.length <= LONGEST && encodeURIComponent(url).length <= LONGEST_SIGNING_IN
  return whole ? { url, whole } : { url: address({ filename: name }), whole }
}

// ---- Nothing private

const PRIVATE: [RegExp, string][] = [
  [/[^\s@]+@[^\s@]+\.[^\s@]+/, 'an e-mail address'],
  [/[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}/i, 'the id of a machine'],
  [/(?<![0-9a-f])(?:[0-9a-f]{2}[:-]){5}[0-9a-f]{2}(?![0-9a-f])/i, 'the hardware address of a device'],
  [/(?<![0-9a-f])[0-9a-f]{4}\.[0-9a-f]{4}\.[0-9a-f]{4}(?![0-9a-f])/i, 'the hardware address of a device'],
  [/(?<![0-9a-z])(?=[a-f]*\d)[0-9a-f]{12}(?![0-9a-z])/i, 'the hardware address of a device'],
  [/(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])/, 'the address of a device in a network'],
  [
    /(?<![\w:])(?:(?:[0-9a-f]{1,4}:){3,7}|(?:[0-9a-f]{1,4}:)+:)[0-9a-f]{0,4}(?![0-9a-z])/i,
    'the address of a device in a network',
  ],
  [/\b[a-z]+:\/\/\S+/i, 'a web address'],
  // nas.lan, but not Perm.Press: with one dot, the part after it is all small or all capital letters.
  [
    /(?<![\w.-])(?:(?:[\p{L}\p{N}-]+\.){2,}\p{L}{2,}|[\p{L}\p{N}-]+\.(?:\p{Ll}{2,}|\p{Lu}{2,}))(?![\p{L}\p{N}_-])/u,
    'the name of a server',
  ],
  [/\blocalhost\b/i, 'the name of a server'],
  [/(?:\/Users|\/home|[a-z]:\\Users)[/\\]\S+/i, 'the name of a folder'],
  [
    /\bssid\b|\bwi-?fi\b[^:=]*[:=]\s*\S|\b(?:netgear|linksys|tp-?link|fritz!?box|xfinity|spectrumsetup)\b/i,
    'the name of a Wi-Fi',
  ],
  [/\bpass(?:word|wort)?\b[^:=]*[:=]\s*\S/i, 'a password'],
  // On the sticker it is next to the model. In small letters it needs one more digit, because "120minutes" isn't one.
  [/(?<![A-Z0-9])\d{3}[A-Z]{2}[A-Z0-9]{5,9}(?![A-Z0-9])/, 'a serial number'],
  [/(?<![a-z0-9])\d{3}[a-z]{2}(?=[a-z]*\d)[a-z0-9]{5,9}(?![a-z0-9])/i, 'a serial number'],
]
const LINKS = /https:\/\/github\.com\/[\w./-]+(?: \([\w./-]+\.ts\))?|\bdocs\/[\w./-]+\.md\b/g

// European stickers have the country after a dot: F4WV709P1E.ABWQPDG.
const STICKER = /\b(?=[A-Z-]*\d)[A-Z0-9-]{4,}\.A[A-Z0-9]{5,6}\b/g

const NAMES = new Set(
  [words.sensor, words.binary_sensor].flatMap((group) =>
    Object.entries(group).flatMap(([key, { name, state = {} }]) => [key, name, ...Object.entries(state).flat()]),
  ),
)

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** What has to be changed before the file, or the report, is offered, in sentences. Empty if it can go. */
export function problems(text: string): string[] {
  let file: unknown
  try {
    file = JSON.parse(text)
  } catch {
    return ['The file isn’t complete. Copy all of it again.']
  }
  const out = new Set<string>()
  if (!isObject(file)) return ['The file has no model in it.']
  type Loose = { models?: unknown; fields?: unknown; samples?: unknown; records?: unknown; unfinished?: unknown }
  const { models, fields, samples: proof = [], records = [], unfinished } = file as Loose
  const model = Array.isArray(models) ? models[0] : undefined
  if (typeof model !== 'string' || !/^[A-Za-z0-9][\w.-]{0,63}$/.test(model))
    out.add('The file doesn’t say which ThinQ model it is for.')
  if (!isObject(fields) && !unfinished) out.add('The file has no settings in it.')
  for (const [i, s] of (Array.isArray(proof) ? proof : [null]).entries())
    if (!isObject(s) || !isObject(s.reads) || typeof s.data !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(s.data))
      out.add(`Sample ${i + 1} isn’t a status of the machine.`)

  const check = (typed: string) => {
    if (NAMES.has(typed)) return
    const invisible = /[\p{C}\u2028\u2029]/u.test(typed)
    // Full-width letters and invisible ones in between must not hide anything.
    const plain = typed.normalize('NFKC').replace(/\p{C}/gu, '').replace(LINKS, ' ').replace(STICKER, ' ')
    const found = PRIVATE.find(([r]) => r.test(plain))?.[1] ?? (hidden(plain) ? 'something private of yours' : '')
    const todo =
      found === 'a serial number'
        ? 'Leave that out.'
        : `Give it another name.${found === 'the name of a server' ? ' If it hasn’t, a space instead of the dot is enough.' : ''}`
    if (found) out.add(`“${typed}” looks like it has ${found} in it. ${todo}`)
    else if (invisible) out.add(`“${typed.replace(/\p{C}/gu, '')}” has characters that can’t be seen. Type it again.`)
  }
  const walk = (v: unknown): void => {
    if (typeof v === 'string') check(v)
    else if (Array.isArray(v)) for (const x of v) walk(x)
    else if (isObject(v))
      for (const [k, x] of Object.entries(v)) {
        check(k)
        walk(x)
      }
  }
  const { samples: _, records: __, unfinished: ___, ...rest } = file
  walk(rest)
  // The records are bytes, in which anything could look like something else.
  const bytes = (r: unknown) => typeof r === 'string' && /^(?:[0-9a-f]{2})+$/.test(r)
  if (Array.isArray(records)) walk(records.filter((r) => !bytes(r)))
  else walk(records)
  for (const s of Array.isArray(proof) ? proof : []) walk(isObject(s) ? { ...s, data: '' } : s)
  return [...out]
}

/** What was typed or found during the setup and never goes into a log: the Wi-Fi's name, passwords, the user's servers. */
function hidden(text: string): boolean {
  const ours = text.replace(/^LG /, '').replace(SOURCE, '')
  return safe(ours) !== ours
}
