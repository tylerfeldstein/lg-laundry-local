// Everything that is known about one model while someone works its codes out: what the integration's file says, what the
// user's own file says, and what they said at the machine, each counting more than the one before. What follows from that is
// worked out anew every time, so an answer that is corrected or taken back leaves nothing behind.
import { isDeepStrictEqual } from 'node:util'
import type { Session } from './build.ts'
import {
  allNumbers,
  bitsOf,
  bytesOf,
  clock,
  codeOf,
  holds,
  isClock,
  isOn,
  isSwitch,
  type Overrides,
  type Own,
  over,
  overridden,
  ownFile,
  saysNothing,
  table,
  unset,
} from './codes.ts'
import { minutes } from './guide.ts'
import * as inference from './infer.ts'
import { usedBits } from './infer.ts'
import { type FieldFile, hex, lookUp, type ModelFile, type names } from './models.ts'
import type {
  Answer,
  AnswerView,
  Certainty,
  Change,
  CodeView,
  Found,
  Heard,
  Kept,
  Kind,
  SettingView,
  Task,
  Value,
  View,
  What,
} from './types.ts'

export type Names = ReturnType<typeof names>
export type Base = { name: string; file: ModelFile; stateOnly: boolean }
export type Inference = Pick<typeof inference, 'infer' | 'certainty' | 'splitTimes'>
/** What is kept has a few things more than the page needs to know about. */
export type Stored = Kept & {
  /** Settings that were taken away. */
  dropped?: string[]
  /** The places that names and checks are about: at another one the same codes mean something else. */
  pins?: Record<string, FieldFile>
  /** The user's file from before anything was said here, and what Home Assistant was given last. */
  own?: Own | null
  sent?: Own | null
  /** The file that is on its way there, or null if it is being taken out. Nobody knows yet whether it arrived. */
  sending?: Own | null
  /** What someone decided about a code: the name that counted then, and the first answer that came after it. */
  settled?: Record<string, Record<string, Settled>>
  /** By answer: what the machine sent in its other kinds of record at that time. Which of them is the status may only turn
   *  out later. */
  also?: Record<string, Heard[]>
  /** Where the status is in a message that LG Laundry doesn't know as one. */
  record?: RecordPlace | null
}
/** As `record` in a model file: which messages have the status, and where in them it is. */
export type RecordPlace = { starts: string; at: number; size: number; length?: number }

type Settled = { before: number; value: Value | null }

type Said = Required<
  Pick<
    Stored,
    'answers' | 'added' | 'places' | 'names' | 'checks' | 'skipped' | 'dropped' | 'pins' | 'settled' | 'also'
  >
> & {
  own: Own | null
}
type From = CodeView['from']
type Named = Map<number, { value: string | number; from: From }>
/** What is known about one setting. */
type Row = {
  key: string
  what: What
  field: FieldFile | null
  from: From
  certainty: Certainty
  /** Found from what someone said, and not chosen by hand, in a file, or confirmed. `explains`: how many of the answers. */
  guess: boolean
  explains: number
  named: Named
  /** Said to be wrong, so it isn't handed on. */
  wrong: Set<number>
  /** By code: the other names that it got. */
  rivals: Map<number, Value[]>
  others: Found[]
  /** For the time that is left: every place that shows it. */
  clocks: Found[]
  /** Answers that don't go with it. */
  against: Set<number>
}

/** Which bits of which bytes have a setting that is sure. */
type Bits = Map<number, number>

/** What a setting is looked for in. `split`: the length of the cycle. `dial`: the bytes of the course. `pass`: which time. */
type Where = { taken: Bits; heard: Heard[]; split?: FieldFile; dial?: Set<number>; pass?: string }

/** How the files read a setting, without what was said here. */
type Layer = { field: FieldFile; from: From; named: Named }

/** As many as Home Assistant keeps. */
const KEPT = 500
const UNDO = 300
const MOST = 2000
const TIMES = ['remaining', 'total']
/** Settings that a file describes outside of its fields. */
const FIXED = ['state', ...TIMES]
const ALIASES: Record<string, string> = { status: 'state', cycle_time: 'total' }
/** Entities that Home Assistant works out itself. */
const OURS = ['status', 'remaining', 'cycle_time', 'progress', 'finishes_at', 'running']
const TASKS: Task['id'][] = ['courses', 'choices', 'switches', 'times', 'states', 'check']
const KEY = /^[a-z][a-z0-9_]{0,39}$/
/** Changes this close to each other are one: a course brings its temperature and its time a moment later. */
const TOGETHER = 1500
const ONE_CHANGE = 5000

const has = (o: object, key: string) => Object.hasOwn(o, key)
const without = <T>(o: Record<string, T>, ...keys: string[]) =>
  Object.fromEntries(Object.entries(o).filter(([key]) => !keys.includes(key)))
const same = (a: unknown, b: unknown) => isDeepStrictEqual(a, b)
const clear = (c: Certainty) => c === 'sure' || c === 'likely'

const spot = (f: FieldFile) =>
  JSON.stringify([
    f.at,
    isClock(f) ? f.as : f.as === 'signed' ? 'signed' : '',
    isClock(f) ? 255 : Number(f.mask ?? f.bit ?? 0xff),
    f.not ?? null,
    isSwitch(f) && !!f.inverted,
  ])
const samePlace = (a: FieldFile, b: FieldFile) => spot(a) === spot(b)
const place = ({ values: _, name: __, ...rest }: FieldFile): FieldFile => rest
/** `used`: only the bits its codes differ in, for a place that was found here. */
const take = (bits: Bits, f: FieldFile, used = false) => {
  for (const [at, mask] of bitsOf(f)) bits.set(at, (bits.get(at) ?? 0) | (used ? usedBits(f) & mask : mask))
}
const overlap = (bits: Bits, f: FieldFile) => bitsOf(f).some(([at, mask]) => ((bits.get(at) ?? 0) & mask) !== 0)
const fitsIn = (f: FieldFile, size: number) => bytesOf(f).every((at) => at < size)

const valuesOf = (named: Named, wrong = new Set<number>()) =>
  Object.fromEntries(
    [...named]
      .filter(([code]) => !wrong.has(code))
      .sort(([a], [b]) => a - b)
      .map(([code, { value }]) => [hex(code), value]),
  )

/** What someone said that goes with a field: every value at the code it has most often, and every code with one value. */
function explained(f: FieldFile, what: What, answers: Answer[], untouched: (a: Answer) => boolean): number {
  if (what === 'switch') return answers.filter((a) => isOn(f, a.rec) === a.value).length
  if (!f.values && (what === 'time' || what === 'number'))
    return answers.filter((a) => codeOf(f, a.rec) === a.value).length
  const pairs = new Map<string, { code: number; value: Value; n: number }>()
  for (const a of answers) {
    if (untouched(a)) continue
    const code = codeOf(f, a.rec)
    const id = `${code} ${a.value}`
    pairs.set(id, { code, value: a.value, n: (pairs.get(id)?.n ?? 0) + 1 })
  }
  const all = [...pairs.values()]
  return all
    .filter((p) => all.every((o) => (o.code !== p.code && o.value !== p.value) || o.n <= p.n))
    .filter((p, i, best) => best.findIndex((o) => o.code === p.code) === i)
    .reduce((sum, p) => sum + p.n, 0)
}

/** A name as Home Assistant can take it. Keyboards and copied text bring spaces of other kinds, and marks that nobody sees. */
const plain = (name: string) =>
  name
    .replace(/\p{Cf}+/gu, '')
    .replace(/[\p{Z}\s]+/gu, ' ')
    .trim()
const plainValue = <T>(v: T) => (typeof v === 'string' ? plain(v) : v)

function named(v: unknown, most: number, ask: string): string {
  const name = typeof v === 'string' ? plain(v) : ''
  if (!name || name.length > most) throw new Error(ask)
  if (/\p{C}/u.test(name))
    throw new Error('This name has a character that Home Assistant can’t show. Leave it out, and save the name again.')
  return name
}

/** What was kept on this computer, if it can be used. A newer version's or a broken file can't, and never throws. */
export function restore(raw: unknown, model: string): Stored | null {
  const isMap = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
  if (!isMap(raw) || raw.v !== 1 || raw.model !== model || !Array.isArray(raw.answers)) return null
  const map = <T>(v: unknown, ok: (x: unknown) => boolean) =>
    Object.fromEntries(Object.entries(isMap(v) ? v : {}).filter(([k, x]) => KEY.test(k) && ok(x))) as Record<string, T>
  const isField = (v: unknown) => isMap(v) && Number.isInteger(v.at)
  const isValue = (v: unknown) => ['string', 'number', 'boolean'].includes(typeof v)
  const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string') : [])
  const isHeard = (v: unknown): v is Heard =>
    isMap(v) && typeof v.time === 'string' && Array.isArray(v.rec) && v.rec.every((b) => Number.isInteger(b))
  const answers = raw.answers.filter(
    (a): a is Answer =>
      isMap(a) &&
      Number.isInteger(a.id) &&
      typeof a.time === 'string' &&
      typeof a.key === 'string' &&
      KEY.test(a.key) &&
      isValue(a.value) &&
      Array.isArray(a.rec) &&
      a.rec.every((b) => Number.isInteger(b)),
  )
  const file = (v: unknown) => (isMap(v) && Array.isArray(v.models) && isMap(v.fields) ? (v as Own) : null)
  const added = map<Kept['added'][string]>(
    raw.added,
    (x) => isMap(x) && typeof x.name === 'string' && typeof x.what === 'string',
  )
  const names = map<Record<string, Value | null>>(raw.names, isMap)
  const also = Object.entries(isMap(raw.also) ? raw.also : {}).filter(
    (one): one is [string, Heard[]] => Array.isArray(one[1]) && one[1].every(isHeard),
  )
  return {
    v: 1,
    model,
    kind: raw.kind === 'dryer' ? 'dryer' : 'washer',
    size: Number.isInteger(raw.size) ? (raw.size as number) : 0,
    answers: answers.map((a) => ({ ...a, value: plainValue(a.value) })),
    added: Object.fromEntries(Object.entries(added).map(([key, a]) => [key, { ...a, name: plain(a.name) }])),
    places: map(raw.places, isField),
    names: Object.fromEntries(
      Object.entries(names).map(([key, codes]) => [
        key,
        Object.fromEntries(Object.entries(codes).map(([code, name]) => [code, plainValue(name)])),
      ]),
    ),
    checks: map(raw.checks, isMap),
    skipped: texts(raw.skipped),
    dropped: texts(raw.dropped),
    pins: map(raw.pins, isField),
    settled: map(
      raw.settled,
      (x) => isMap(x) && Object.values(x).every((s) => isMap(s) && Number.isInteger(s.before) && s.value !== undefined),
    ),
    also: Object.fromEntries(also),
    ...(raw.own === undefined ? {} : { own: file(raw.own) }),
    ...(raw.sent === undefined ? {} : { sent: file(raw.sent) }),
    ...(raw.sending === undefined ? {} : { sending: file(raw.sending) }),
    ...(isMap(raw.record) && Number.isInteger(raw.record.at) && Number.isInteger(raw.record.size)
      ? { record: raw.record as RecordPlace }
      : {}),
  }
}

/** The answers of the earlier version's questions, or of the terminal's tool, as if they had been given here. */
export function fromSession(raw: unknown, model: string, time: string): Stored | null {
  const s = raw as Partial<Session> | null
  if (!s || typeof s !== 'object' || s.model !== model || !Array.isArray(s.samples)) return null
  const answers: Answer[] = []
  for (const { set, rec } of s.samples) {
    if (!set || !Array.isArray(rec)) continue
    const keys = Object.keys(set)
    for (const key of keys) {
      // Every sample says that the machine was idle, which is worth one answer only where nothing else was asked.
      if (key === 'state' && (keys.length > 1 || set.state === 'running')) continue
      answers.push({
        id: answers.length + 1,
        time,
        key: key === 'time' ? 'remaining' : key,
        value: set[key] as Value,
        rec,
      })
    }
  }
  const what = (key: string): What =>
    answers.some((a) => a.key === key && typeof a.value === 'boolean') ? 'switch' : 'choice'
  const added = Object.fromEntries(
    Object.entries(s.labels ?? {}).map(([key, name]) => [key, { name, what: what(key) }]),
  )
  const nothing = { places: {}, names: {}, checks: {}, skipped: [] }
  return restore({ v: 1, model, kind: s.kind, size: s.size, answers, added, ...nothing }, model)
}

export class Workbench {
  readonly model: string
  readonly kind: Kind
  /** Home Assistant's file for this model is the one that was sent from here last, or it never had one. */
  readonly expected: boolean
  private base: Base | null
  private known: ModelFile[]
  private words: Names
  private by: Inference
  private said: Said
  private before: Said[] = []
  private heard: Heard[] = []
  /** How many were heard before those. */
  private earlier = 0
  private size: number
  private next: number
  private message: RecordPlace | null
  /** What Home Assistant has now. */
  private sent: Own | null
  /** What is on its way to Home Assistant, from before the request until `has`. null: its file is being taken out. */
  sending: Own | null | undefined
  // Worked out once until something changes.
  private rows: Map<string, Row> | undefined
  private read: { base: ModelFile | null; own: ModelFile | null } | undefined
  private layers = new Map<string, Layer | undefined>()
  private sized: Answer[] | undefined
  private found = new Map<string, { about: string; heard: number; found: Found[] }>()

  constructor(
    o: {
      model: string
      kind: Kind
      base: Base | null
      own: Partial<ModelFile> | null
      known: ModelFile[]
      names: Names
      kept: Kept | null
    },
    /** For tests. */
    by: Inference = inference,
  ) {
    const kept = o.kept as Stored | null
    this.model = o.model
    this.kind = o.kind
    this.base = o.base
    this.known = o.known
    this.words = o.names
    this.by = by
    this.message = kept?.record ?? null
    this.sent = o.own ? { ...o.own, models: o.own.models ?? [o.model], fields: o.own.fields ?? {} } : null
    this.sending = undefined
    // Whether the last one arrived isn't known if its reply was lost.
    this.expected =
      alikeFiles(kept?.sent ?? null, this.sent) || (kept?.sending !== undefined && alikeFiles(kept.sending, this.sent))
    // The file in Home Assistant has the answers in it that made it, so what counts is the one from before them. If someone
    // changed it since, theirs counts.
    this.said = {
      answers: kept?.answers ?? [],
      added: kept?.added ?? {},
      places: kept?.places ?? {},
      names: kept?.names ?? {},
      checks: kept?.checks ?? {},
      skipped: kept?.skipped ?? [],
      dropped: kept?.dropped ?? [],
      pins: kept?.pins ?? {},
      settled: kept?.settled ?? {},
      also: kept?.also ?? {},
      own: (kept?.sent || kept?.sending) && this.expected ? (kept.own ?? null) : this.sent,
    }
    const decided = Object.values(this.said.settled).flatMap((codes) => Object.values(codes).map((s) => s.before))
    this.next = Math.max(1, ...this.said.answers.map((a) => a.id + 1), ...decided)
    this.size = kept?.size || this.sent?.size || o.base?.file.size || 0
    if (kept?.sent && this.sent && !this.expected) {
      const now = this.sent
      this.sent = kept.sent
      this.theirs(now)
    }
  }

  // ---- What is said

  /** Every change goes through here, so every one can be undone. */
  private change(now: Partial<Said>): void {
    this.before.push(this.said)
    if (this.before.length > UNDO) this.before.shift()
    this.said = { ...this.said, ...now }
    this.stale()
  }

  private stale(): void {
    this.rows = undefined
    this.read = undefined
    this.sized = undefined
    this.layers.clear()
  }

  undo(): void {
    const last = this.before.pop()
    if (!last) throw new Error('There is nothing to undo.')
    this.said = last
    this.stale()
  }

  /** The new records. Home Assistant may hand older ones over again, with other numbers and behind newer ones. */
  hear(heard: Heard[]): void {
    const gone = this.earlier ? (this.heard[0]?.time ?? '') : ''
    let more = false
    for (const h of heard) {
      if (!h.rec.length || h.time < gone || this.heard.some((o) => o.time === h.time && same(o.rec, h.rec))) continue
      this.heard.push(h)
      more = true
    }
    if (!more) return
    this.heard.sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))
    const over = Math.max(0, this.heard.length - KEPT)
    this.heard.splice(0, over)
    this.earlier += over
    this.stale()
    this.size = this.sizeNow()
    this.stale()
  }

  /** Some machines send other kinds of record in between, and nothing says which of them is the status. */
  private sizeNow(): number {
    const latest = this.heard.slice(-20).map((h) => h.rec.length)
    const count = (size: number, all: number[]) => all.filter((s) => s === size).length
    const usual = (all: number[]) => [...all].sort((a, b) => count(a, all) - count(b, all)).at(-1) ?? this.size
    // A machine whose record really has another size now, sends nearly all of them like that.
    if (count(this.size, latest) < latest.length / 4) return usual(latest)
    const file = this.said.own?.size ?? this.base?.file.size
    const all = this.heard.map((h) => h.rec.length)
    const others = [...new Set(all)].filter((size) => size !== this.size && count(size, all) > all.length / 10)
    if (file === this.size || !others.length) return this.size
    // It is the one that explains what someone said. Before that, the one that comes most often.
    const explained = (size: number) => {
      const now = this.size
      this.size = size
      this.stale()
      const rows = [...this.solve().values()].filter((r) => r.field && r.from === 'you' && clear(r.certainty))
      this.size = now
      this.stale()
      return rows.length
    }
    let best = { size: this.size, rows: explained(this.size), n: count(this.size, all) }
    for (const size of others) {
      const o = { size, rows: explained(size), n: count(size, all) }
      if (o.rows > best.rows || (o.rows === best.rows && !o.rows && o.n > best.n)) best = o
    }
    return best.size
  }

  private get usable(): Heard[] {
    const ignore = [this.said.own?.ignore, this.base?.file.size === this.size ? this.base.file.ignore : undefined]
    return this.heard.filter((h) => h.rec.length === this.size && !ignore.some((i) => saysNothing(i, h.rec)))
  }
  /** The answers, each with the record of the size that is the status. */
  private get answers(): Answer[] {
    this.sized ??= this.said.answers.map((a) => {
      if (a.rec.length === this.size) return a
      const other = this.said.also[a.id]?.find((h) => h.rec.length === this.size)
      return other ? { ...a, time: other.time, rec: other.rec } : a
    })
    return this.sized
  }
  private get latest(): Heard | undefined {
    return this.usable.at(-1)
  }

  /** The integration's name for a setting that the page calls by another one. Throws if there is no such setting. */
  private key(key: string): string {
    const k = has(ALIASES, key) ? (ALIASES[key] as string) : key
    if (!KEY.test(k) || !this.whatOf(k)) throw new Error('This setting isn’t on the page. Add it first.')
    return k
  }

  private whatOf(key: string, field = this.layer(key)?.field): What | undefined {
    if (key === 'state') return 'state'
    if (TIMES.includes(key)) return 'time'
    if (field) {
      if (isSwitch(field)) return 'switch'
      if (field.values) return allNumbers(field) ? 'number' : 'choice'
      if (isClock(field) && field.unit !== 'Wh') return 'time'
      if (!has(this.said.added, key)) return 'number'
    }
    const { sensor, binary_sensor } = this.words
    if (key === 'error') return 'choice'
    if (!OURS.includes(key)) {
      if (has(binary_sensor, key)) return 'switch'
      if (has(sensor, key)) return /^delay_/.test(key) ? 'time' : sensor[key]?.state ? 'choice' : 'number'
    }
    return has(this.said.added, key) ? this.said.added[key]?.what : undefined
  }

  private title(key: string): string {
    const { sensor, binary_sensor } = this.words
    const known = { state: 'status', total: 'cycle_time' }[key] ?? key
    const of = (group: Names['sensor']) => (has(group, known) ? group[known]?.name : undefined)
    return this.said.added[key]?.name ?? this.layer(key)?.field.name ?? of(sensor) ?? of(binary_sensor) ?? key
  }

  private choices(key: string): Record<string, string> {
    const name = key === 'state' ? 'status' : key
    return (has(this.words.sensor, name) && this.words.sensor[name]?.state) || {}
  }
  private label(key: string, what: What, value: Value): string {
    if (typeof value === 'boolean') return value ? 'On' : 'Off'
    if (what === 'time') return clock(Number(value))
    const words = this.choices(key)
    return (has(words, String(value)) ? words[String(value)] : undefined) ?? String(value)
  }

  /** What was entered, as a model file has it. */
  private clean(key: string, value: Value): Value {
    const what = this.whatOf(key)
    if (what === 'switch') {
      if (typeof value === 'boolean') return value
      throw new Error('Say whether it is on or off.')
    }
    if (what === 'time') {
      const time = typeof value === 'string' ? minutes(value) : value
      if (typeof time === 'number' && Number.isInteger(time) && time >= 0 && time <= 5999) return time
      throw new Error('Enter the time as the display shows it, such as 1:05 or 41.')
    }
    if (what === 'number') {
      const n = typeof value === 'string' && value.trim() ? Number(value) : value
      if (typeof n === 'number' && Number.isInteger(n) && Math.abs(n) <= 65535) return n
      throw new Error('Enter a whole number.')
    }
    if (what === 'state') {
      const state = typeof value === 'string' && lookUp(value, this.choices(key))
      if (state) return state
      throw new Error('Choose what the machine is doing.')
    }
    const typed = named(value, 60, 'Enter the name as the machine shows it, with at most 60 letters.')
    return lookUp(typed, this.choices(key)) ?? typed
  }

  /** Someone says what the machine shows now, or what it showed when it sent `about`. */
  answer(key: string, value: Value, about?: Heard): number {
    const k = this.key(key)
    const v = this.clean(k, value)
    const heard = about ?? this.latest
    if (!heard) throw new Error('The machine hasn’t reported anything yet. Turn it on first.')
    const row = this.solve().get(k)
    const other = k === 'state' ? this.overridden(heard.rec) : undefined
    const code = row?.field && other === undefined ? codeOf(row.field, heard.rec) : undefined
    const now = other ?? (code === undefined ? undefined : row?.named.get(code)?.value)
    if (k === 'state' && v === 'off' && now !== undefined && now !== 'off')
      throw new Error(
        `The last thing the machine reported was “${this.label(k, 'state', now)}”. Many machines report nothing once they are off, so there is no code to name.`,
      )
    // A second click.
    const last = this.said.answers.findLast((a) => a.key === k)
    if (last && last.time === heard.time && last.value === v && same(last.rec, heard.rec)) return last.id
    if (this.said.answers.length >= MOST)
      throw new Error('There are too many answers. Delete some that you don’t need.')
    const id = this.next++
    const { answers, dropped, also } = this.said
    const sizes = new Map(this.heard.filter((h) => h.rec.length !== heard.rec.length).map((h) => [h.rec.length, h]))
    this.change({
      answers: [...answers, { id, time: heard.time, key: k, value: v, rec: heard.rec }],
      dropped: dropped.filter((d) => d !== k),
      ...(sizes.size ? { also: { ...also, [id]: [...sizes.values()] } } : {}),
      ...(code === undefined ? {} : this.doubted(k, code, v, now, id)),
    })
    return id
  }

  /** A name that someone confirmed stays when an answer says something else, until they say which of the two is right. One
   *  that they said is wrong doesn't come back. */
  private doubted(key: string, code: number, value: Value, now: Value | undefined, id: number): Partial<Said> {
    const c = hex(code)
    const { names, checks, settled } = this.said
    const check = checks[key]?.[c]
    const settle = (name: Value | null) => ({
      settled: { ...settled, [key]: { ...settled[key], [c]: { before: id, value: name } } },
    })
    if (check === true && value !== now && now !== undefined && !settled[key]?.[c]) return settle(now)
    if (check !== false) return {}
    const cleared = { checks: { ...checks, [key]: without(checks[key] ?? {}, c) } }
    return value === now
      ? cleared
      : { ...cleared, names: { ...names, [key]: { ...names[key], [c]: null } }, ...settle(null) }
  }

  /** Nothing that was said about the name of a code directly counts any more. */
  private forgetCode(key: string, code: number): Partial<Said> {
    const { names, checks, settled } = this.said
    const c = hex(code)
    const less = <T>(all: Record<string, Record<string, T>>) => {
      const mine = all[key]
      return mine && has(mine, c) ? { ...all, [key]: without(mine, c) } : all
    }
    return { names: less(names), checks: less(checks), settled: less(settled) }
  }

  private find(id: number): Answer {
    const found = this.said.answers.find((a) => a.id === id)
    if (!found) throw new Error('This answer isn’t there any more.')
    return found
  }

  correct(id: number, value: Value): void {
    const old = this.find(id)
    const v = this.clean(old.key, value)
    if (v === old.value) return
    const row = this.solve().get(old.key)
    const { rec } = this.answers.find((a) => a.id === id) as Answer
    const code = row?.field ? codeOf(row.field, rec) : undefined
    const now = code === undefined ? undefined : row?.named.get(code)?.value
    // The one that is corrected only disagreed with a name that was confirmed.
    const mark = code === undefined ? undefined : this.said.settled[old.key]?.[hex(code)]
    const stays =
      v === now || (old.value !== now && !!mark && id >= mark.before && this.checked(old.key, code as number))
    this.change({
      answers: this.said.answers.map((a) => (a === old ? { ...a, value: v } : a)),
      ...(code === undefined || stays ? {} : this.forgetCode(old.key, code)),
    })
  }
  private checked = (key: string, code: number) => this.said.checks[key]?.[hex(code)] === true

  remove(id: number): void {
    const old = this.find(id)
    this.change({
      answers: this.said.answers.filter((a) => a !== old),
      also: without(this.said.also, String(id)),
    })
  }

  /** Returns the key of the new setting, or of the one that has this name already. */
  add(name: string, what: What): string {
    const typed = named(name, 40, 'Enter the name of the setting, with at most 40 letters.')
    if (!['choice', 'switch', 'number', 'time'].includes(what)) throw new Error('Choose what kind of setting it is.')
    const { sensor, binary_sensor } = this.words
    const byName = (group: Names['sensor'], keys: string[]) =>
      lookUp(typed, Object.fromEntries(keys.map((k) => [k, group[k]?.name ?? k])))
    const fixed = byName(sensor, ['status', 'remaining', 'cycle_time'])
    const mine = lookUp(typed, Object.fromEntries([...this.solve().keys()].map((k) => [k, this.title(k)])))
    const group = what === 'switch' ? binary_sensor : sensor
    // Both kinds of machine have one that is called Temperature.
    const others = this.kind === 'dryer' ? ['wash_temperature', 'delay_wash'] : ['temperature_setting', 'delay_dry']
    const official = byName(
      group,
      Object.keys(group).filter((k) => !OURS.includes(k) && !others.includes(k)),
    )
    const known = fixed ? (ALIASES[fixed] ?? fixed) : (mine ?? official)
    const key = known ?? this.newKey(typed, what)
    const { added, dropped } = this.said
    if (!dropped.includes(key) && (this.solve().has(key) || has(added, key))) return key
    this.change({
      added: { ...added, [key]: { name: known ? this.title(key) : typed, what: this.whatOf(key) ?? what } },
      dropped: dropped.filter((d) => d !== key),
    })
    return key
  }

  private newKey(name: string, what: What): string {
    const slug = name
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
    const start = (/^[a-z]/.test(slug) ? slug : `setting_${slug}`).slice(0, 30).replace(/_+$/, '')
    const { sensor, binary_sensor } = this.words
    const taken = (k: string) =>
      [sensor, binary_sensor, this.said.added].some((g) => has(g, k)) ||
      [...FIXED, 'setting'].includes(k) ||
      !!this.layer(k) ||
      this.known.some((m) => has(m.fields, k))
    if (!taken(start)) return start
    const kind = `${start}_${what === 'switch' ? 'option' : 'choice'}`
    if (!taken(kind)) return kind
    let n = 2
    while (taken(`${start}_${n}`)) n++
    return `${start}_${n}`
  }

  /** The setting isn't there on this machine, or was added by mistake. */
  drop(key: string): void {
    const k = this.key(key)
    if (k === 'state' || k === 'remaining')
      throw new Error('Home Assistant needs this one. You can correct it, but not take it away.')
    const { dropped } = this.said
    this.change({
      ...this.nothingAbout(this.said, k),
      // Nobody added the length of the cycle, so it would come back.
      dropped: (this.layer(k) || k === 'total') && !dropped.includes(k) ? [...dropped, k] : dropped,
    })
  }

  private nothingAbout(said: Said, key: string) {
    const { answers, added, places, names, checks, pins, settled } = said
    return {
      answers: answers.filter((a) => a.key !== key),
      added: without(added, key),
      places: without(places, key),
      names: without(names, key),
      checks: without(checks, key),
      pins: without(pins, key),
      settled: without(settled, key),
    }
  }

  place(key: string, field: FieldFile | null): void {
    const k = this.key(key)
    const { places, names, checks, pins, settled, dropped } = this.said
    if (!field) {
      if (has(places, k)) this.change({ places: without(places, k) })
      return
    }
    const f = this.checkPlace(k, field)
    const now = this.solve().get(k)?.field
    // At another place the same codes mean something else.
    const moved = !now || !samePlace(now, f)
    this.change({
      places: { ...places, [k]: f },
      dropped: dropped.filter((d) => d !== k),
      ...(moved
        ? {
            names: without(names, k),
            checks: without(checks, k),
            pins: without(pins, k),
            settled: without(settled, k),
          }
        : {}),
    })
  }

  /** It comes from the page, and Home Assistant must be able to use it. */
  private checkPlace(key: string, raw: FieldFile): FieldFile {
    const no = (): never => {
      throw new Error('This place can’t be used for this setting.')
    }
    if (!raw || typeof raw !== 'object') return no()
    const what = this.whatOf(key) as What
    const { size } = this
    const byte = (v: unknown) =>
      typeof v === 'string' && /^0x[0-9a-f]{2}$/i.test(v) && Number(v) ? hex(Number(v)) : no()
    const as = raw.as === undefined || raw.as === 'number' ? undefined : raw.as
    if (as !== undefined && !['signed', 'be16', 'le16', 'h:m'].includes(as)) return no()
    const f: FieldFile = { at: raw.at, ...(as ? { as } : {}) }
    if (!Number.isInteger(f.at) || f.at < 0 || bytesOf(f).some((at) => at >= size)) return no()
    if (what === 'switch') {
      if (as || (raw.bit === undefined) === (raw.not === undefined)) return no()
      if (raw.bit !== undefined) f.bit = byte(raw.bit)
      else if (Number.isInteger(raw.not) && (raw.not as number) >= 0 && (raw.not as number) < 256)
        f.not = raw.not as number
      else return no()
      if (raw.inverted === true) f.inverted = true
    } else {
      if (raw.bit !== undefined || raw.not !== undefined) return no()
      if (raw.mask !== undefined && Number(raw.mask) !== 0xff) f.mask = as ? no() : byte(raw.mask)
      if (as && as !== 'signed' && (what === 'choice' || what === 'state')) return no()
      if (raw.values && what !== 'time') {
        const values = new Map<string, string | number>()
        for (const [code, value] of Object.entries(raw.values)) {
          const v = this.clean(key, value)
          if (typeof v !== 'boolean') values.set(byte0(code) ?? no(), v)
        }
        if (values.size) f.values = Object.fromEntries(values)
      }
    }
    if (raw.when !== undefined) {
      const all = [raw.when].flat()
      if (!all.every((w) => Number.isInteger(w?.at) && w.at >= 0 && w.at < size && byte0(w.is))) return no()
      f.when = all.map((w) => ({ at: w.at, is: byte0(w.is) as string }))
    }
    if (raw.first !== undefined && f.values) {
      if (!Number.isInteger(raw.first) || raw.first < 0 || raw.first >= size) return no()
      f.first = raw.first
    }
    return f
  }

  private codeRow(key: string, code: string): { row: Row; code: number; field: FieldFile } {
    const row = this.solve().get(this.key(key))
    const c = byte0(code)
    if (!row?.field || !c || !(row.field.values || row.what === 'choice' || row.what === 'state'))
      throw new Error('This code can’t get a name.')
    return { row, code: Number(c), field: row.field }
  }
  /** Names and checks at the place it is read from now. Those at another one are gone with it. */
  private at(row: Row, field: FieldFile) {
    const { names, checks, pins, settled } = this.said
    const stay = !pins[row.key] || samePlace(pins[row.key] as FieldFile, field)
    return {
      names: { ...names, [row.key]: (stay && names[row.key]) || {} },
      checks: { ...checks, [row.key]: (stay && checks[row.key]) || {} },
      settled: { ...settled, [row.key]: (stay && settled[row.key]) || {} },
      pins: { ...pins, [row.key]: place(field) },
    }
  }

  /** null takes the name of a code away. */
  rename(key: string, code: string, value: Value | null): void {
    const { row, code: c, field } = this.codeRow(key, code)
    const v = value === null ? null : this.clean(row.key, value)
    if (v === (row.named.get(c)?.value ?? null) && !row.wrong.has(c) && !row.rivals.has(c)) return
    const { names, checks, pins, settled } = this.at(row, field)
    this.change({
      pins,
      names: { ...names, [row.key]: { ...names[row.key], [hex(c)]: v } },
      checks: { ...checks, [row.key]: without(checks[row.key] ?? {}, hex(c)) },
      settled: { ...settled, [row.key]: { ...settled[row.key], [hex(c)]: { before: this.next, value: v } } },
    })
  }

  /** Someone saw that the page and the machine's display agree, or that they don't. `value`: the name that the page showed
   *  them. It may have another one by now, such as after a double click. */
  check(key: string, code: string, right: boolean, value?: Value): void {
    const { row, code: c, field } = this.codeRow(key, code)
    const now = row.named.get(c)?.value
    if (now === undefined) throw new Error('This code has no name yet.')
    if (value !== undefined && plainValue(value) !== now && plainValue(value) !== this.label(row.key, row.what, now))
      throw new Error(
        `This code is called ${this.label(row.key, row.what, now)} by now. Compare that with the machine.`,
      )
    const { names, checks, pins, settled } = this.at(row, field)
    if (checks[row.key]?.[hex(c)] === right && !row.rivals.has(c)) return
    this.change({
      pins,
      names,
      checks: { ...checks, [row.key]: { ...checks[row.key], [hex(c)]: right } },
      settled: { ...settled, [row.key]: { ...settled[row.key], [hex(c)]: { before: this.next, value: now } } },
    })
  }

  skip(task: string, on: boolean): void {
    if (!(TASKS as string[]).includes(task)) throw new Error('There is no such task.')
    const { skipped } = this.said
    if (skipped.includes(task) !== on)
      this.change({ skipped: on ? [...skipped, task] : skipped.filter((t) => t !== task) })
  }

  /** As it was before anything was said here, and without the user's own file. It is deleted, so there is no way back. */
  forget(): void {
    const nothing = { answers: [], added: {}, places: {}, names: {}, checks: {}, skipped: [], dropped: [], pins: {} }
    this.said = { ...nothing, settled: {}, also: {}, own: null }
    this.before = []
    this.stale()
  }

  /** Home Assistant has this file now. */
  has(file: Own | null): void {
    this.sent = file
    this.sending = undefined
    this.stale()
  }

  /**
   * Home Assistant's file was changed by hand or from another computer. What differs from what was sent counts as theirs, so
   * what was said here about it goes. null: the file is gone. What was said here stays then, and whoever asks for `pending`
   * has to know whether it should go there again.
   */
  theirs(own: Own | null): void {
    const file = own && { ...own, models: own.models ?? [this.model] }
    const whole = (f: Own | null) => (f ? this.over(f) : (this.base?.file ?? null))
    const [was, now] = [whole(this.sent), whole(file)]
    const theirs = (said: Said): Said => ({ ...(file ? this.yielded(said, was, now) : said), own: file })
    this.said = theirs(this.said)
    // Undo mustn't bring it back.
    this.before = this.before.map(theirs)
    this.sent = file
    this.sending = undefined
    this.stale()
  }

  private yielded(said: Said, was: ModelFile | null, now: ModelFile | null): Said {
    let out = said
    const keys = [...FIXED, ...Object.keys({ ...was?.fields, ...now?.fields })]
    for (const key of new Set(keys)) {
      const [a, b] = [this.inFile(was, key), this.inFile(now, key)]
      if (alike(a, b)) continue
      if (!a || !b || !samePlace(a, b)) {
        out = { ...out, ...this.nothingAbout(out, key), dropped: out.dropped.filter((d) => d !== key) }
        continue
      }
      const [before, after] = [table(a), table(b)]
      const differ = [...new Set([...before.keys(), ...after.keys()])].filter((c) => before.get(c) !== after.get(c))
      const less = <T>(all: Record<string, Record<string, T>>) =>
        all[key] ? { ...all, [key]: without(all[key], ...differ.map(hex)) } : all
      const goes = (x: Answer) => {
        const code = x.key === key && x.rec.length === this.size ? codeOf(b, x.rec) : -1
        return differ.includes(code) && after.get(code) !== x.value
      }
      const mine = out.added[key]
      out = {
        ...out,
        names: less(out.names),
        checks: less(out.checks),
        settled: less(out.settled),
        answers: out.answers.filter((x) => !goes(x)),
        added: mine && b.name && a.name !== b.name ? { ...out.added, [key]: { ...mine, name: b.name } } : out.added,
      }
    }
    return out
  }

  /**
   * The integration has a file for this very model now, and the user's own one still goes by a similar model. Of what was
   * kept, only the names, checks and places that the person gave stay, on top of the new file.
   */
  useListed(base: Base): void {
    const rows = this.solve()
    const { answers, places, skipped, checks, also } = this.said
    const next: Said = { ...this.said, added: {}, names: {}, checks: {}, pins: {}, settled: {}, dropped: [], own: null }
    const said = { ...next, answers, places: { ...places }, skipped, also }
    for (const row of rows.values()) {
      const listed = this.inFile(base.file, row.key)
      const { field, key } = row
      if (!listed) {
        // Nobody else knows this one.
        const mine = has(this.said.added, key) || (field && row.from === 'you')
        if (!mine) continue
        if (!has(this.words.sensor, key) && !has(this.words.binary_sensor, key))
          said.added[key] = this.said.added[key] ?? { name: this.title(key), what: row.what }
        if (field && !answers.some((a) => a.key === key)) {
          said.added[key] ??= { name: this.title(key), what: row.what }
          said.places[key] ??= field
        }
        continue
      }
      // At another place the same codes mean something else.
      if (!field || !samePlace(field, listed)) continue
      const theirs = table(listed)
      for (const [code, { value, from }] of row.named) {
        const c = hex(code)
        const mine = from === 'you' && theirs.get(code) !== value
        const check = checks[key]?.[c]
        if (mine) said.names[key] = { ...said.names[key], [c]: value }
        // What was compared with the machine was the old name.
        else if (check === undefined || theirs.get(code) !== value) continue
        if (check !== undefined) said.checks[key] = { ...said.checks[key], [c]: check }
        said.settled[key] = { ...said.settled[key], [c]: { before: this.next, value } }
        said.pins[key] = place(listed)
      }
    }
    this.base = base
    this.said = said
    this.before = []
    this.stale()
  }

  /** Home Assistant found out what the machine is like only after the page was opened. */
  use(base: Base | null): void {
    this.base = base
    this.stale()
  }

  /** The status is in a message that Home Assistant doesn't know as one, so what was heard before was something else. */
  locate(record: RecordPlace | null): void {
    if (same(record, this.message)) return
    this.message = record
    this.heard = []
    if (record && !this.said.answers.length) this.size = record.size
    this.stale()
  }
  get located(): RecordPlace | null {
    return this.message
  }

  /** What Home Assistant should get now. undefined: nothing, because it has it, or can't read the machine yet. */
  pending(today: string): { file: Own | null } | undefined {
    if (this.saidAnything && !this.file()) return undefined
    // Without anything that was said here, it is as it was: with the user's own file, even one that doesn't fit, or without.
    const { own } = this.said
    const file = (this.saidAnything && this.ownFile(today)) || (own && { ...own, models: [this.model] })
    return alikeFiles(file, this.sent) ? undefined : { file }
  }

  /** Whether the file Home Assistant has is for records of the size that the machine sends. */
  get fits(): boolean {
    const size = this.sent?.size ?? this.base?.file.size
    return !size || !this.heard.length || size === this.size
  }
  get isOwn(): boolean {
    return !!this.sent
  }
  /** Everything that was heard or answered, oldest first. */
  get records(): Heard[] {
    const answered = this.answers.filter((a) => !this.heard.some((h) => h.time === a.time && same(h.rec, a.rec)))
    return [...answered, ...this.heard]
      .map(({ time, rec }) => ({ time, rec }))
      .sort((a, b) => (a.time < b.time ? -1 : 1))
  }

  // ---- What follows from it

  /** The files, without what was said here. A file for records of another size reads nonsense. */
  private get files(): { base: ModelFile | null; own: ModelFile | null } {
    if (this.read) return this.read
    const { base, size } = this
    const { own } = this.said
    const mine = own && this.over(own)
    const right = (m: ModelFile | null | undefined) => (m && (!size || (m.size ?? size) === size) ? m : null)
    const theirs = right(base?.file)
    this.read = { base: theirs && base?.stateOnly ? { ...theirs, fields: {} } : theirs, own: right(mine) }
    return this.read
  }
  /** The user's file with all of the one it extends. */
  private over = (own: Own): ModelFile => (own.extends && this.base ? over(this.base.file, own) : (own as ModelFile))
  /** What several bytes of a record say about the state, as Home Assistant reads it with the files. */
  private overridden(rec: number[]): string | undefined {
    const { base, own } = this.files
    return overridden((own ?? base) as Overrides | null, rec)
  }
  private inFile(m: ModelFile | null, key: string): FieldFile | undefined {
    if (!m) return undefined
    return (
      (key === 'state' || key === 'remaining' || key === 'total' ? m[key] : has(m.fields, key) && m.fields[key]) ||
      undefined
    )
  }

  private layer(key: string): Layer | undefined {
    if (!this.layers.has(key)) this.layers.set(key, this.readLayer(key))
    return this.layers.get(key)
  }
  private readLayer(key: string): Layer | undefined {
    const { base, own } = this.files
    const theirs = this.inFile(base, key)
    const from: From = base?.models.includes(this.model) ? 'model' : 'similar'
    const raw = own ? this.inFile(own, key) : theirs
    if (!raw) return undefined
    const values = [...table(raw)].map(([code, value]) => [hex(code), plainValue(value)])
    const field: FieldFile = {
      ...raw,
      ...(raw.name ? { name: plain(raw.name) } : {}),
      ...(raw.values ? { values: Object.fromEntries(values) } : {}),
    }
    const old = theirs && samePlace(theirs, field) ? table(theirs) : undefined
    const named: Named = new Map(
      [...table(field)].map(([code, value]) => [code, { value, from: old?.get(code) === value ? from : 'you' }]),
    )
    return { field, from: old ? from : 'you', named }
  }

  private solve(): Map<string, Row> {
    if (this.rows) return this.rows
    const { base, own } = this.files
    const { said } = this
    const keys = new Set([
      ...TIMES,
      'state',
      'course',
      ...Object.keys((own ?? base)?.fields ?? {}),
      ...Object.keys(said.added),
      ...Object.keys(said.places),
      ...said.answers.map((a) => a.key),
    ])
    const heard = this.usable
    const taken: Bits = new Map()
    const split = this.length(taken, heard)
    // What is known already comes first: nothing else can be in those bytes.
    const answers = (key: string) => said.answers.filter((a) => a.key === key).length
    const rank = (key: string) =>
      TIMES.includes(key)
        ? 0
        : has(said.places, key)
          ? 1
          : key === 'state'
            ? 2
            : key === 'course'
              ? 3
              : this.layer(key)
                ? 4
                : 5
    const order = [...keys]
      .filter((key) => !said.dropped.includes(key) && this.whatOf(key))
      .sort((a, b) => rank(a) - rank(b) || answers(b) - answers(a))
    /** `course`: its row, if it was looked for again. */
    const all = (course?: Row) => {
      const rows = new Map<string, Row>()
      const taken: Bits = new Map()
      // Without the course, which may be at the wrong place itself.
      const others: Bits = new Map()
      let dial: Set<number> | undefined
      for (const key of order) {
        const found = key === 'course' ? course : undefined
        const row =
          found ?? this.row(key, { taken, heard, split, dial, pass: course && !TIMES.includes(key) ? 'again' : '' })
        if (!row) continue
        rows.set(key, row)
        const part = !FIXED.includes(key) && key !== 'course' && row.guess
        const both = (f: FieldFile) => {
          // What goes along with the dial isn't free of it, which `dial` says.
          if (key !== 'course' || !row.guess) take(taken, f, part)
          if (key !== 'course') take(others, f, part)
        }
        // Until the machine runs, nothing tells the time that is left from the length of the cycle, but both are times.
        if (key === 'remaining' && row.certainty === 'open' && row.clocks[0] && row.clocks[0].score >= 0.7)
          for (const f of row.clocks) if (f.score >= row.clocks[0].score * 0.9) both(f.field)
        if (key === 'course' && row.field && clear(row.certainty)) dial = new Set(bytesOf(row.field))
        if (row.field && (row.certainty === 'sure' || (FIXED.includes(key) && clear(row.certainty)))) both(row.field)
      }
      // One that was found first may have the bits of another one in its codes, which was the same all the time then.
      const found = [...rows.values()].filter((r) => r.field && clear(r.certainty))
      for (const { key, field, guess, certainty } of found) {
        if (certainty !== 'sure') continue
        if (!field?.values || field.mask || !guess || key === 'course' || FIXED.includes(key)) continue
        if (!found.some((o) => o.key !== key && o.field && bytesOf(o.field).includes(field.at))) continue
        const rest: Bits = new Map()
        for (const [k, o] of rows)
          if (k !== key && o.field && clear(o.certainty) && (k !== 'course' || o.certainty === 'sure'))
            take(rest, o.field, !!o.guess && k !== 'course' && !FIXED.includes(k))
        const again = this.row(key, { taken: rest, heard, split, dial, pass: 'rest' })
        if (again?.field?.at === field.at && clear(again.certainty)) rows.set(key, again)
      }
      return { rows, others, dial }
    }
    let { rows, others, dial } = all()
    const course = rows.get('course')
    if (course?.field && course.guess && course.certainty !== 'sure') {
      // The course brings the others along, so they explain it as well as its own place does. Once it is known what they
      // are, they are out. One that is sure without the course counts more than a course that is only likely.
      const seen: Bits = new Map(others)
      if (dial)
        for (const { key } of rows.values()) {
          if (FIXED.includes(key) || key === 'course' || !answers(key)) continue
          const alone = this.row(key, { taken: others, heard, split, dial: undefined, pass: 'alone' })
          if (alone?.field && alone.certainty === 'sure' && !this.layer(key)) take(seen, alone.field)
        }
      if (!dial || overlap(seen, course.field)) {
        const again = this.row('course', { taken: seen, heard, split, dial: undefined, pass: 'again' })
        if (!dial && again && clear(again.certainty)) rows.set('course', again)
        // Another place has to explain the names nearly as well, or it was the course after all.
        if (dial && again?.field && again.explains >= course.explains - 1) rows = all(again).rows
      }
    }
    this.settleLikely(rows, { taken: others, heard, split, pass: 'free' })
    this.rows = new Map([...rows].sort(([a], [b]) => this.position(a) - this.position(b)))
    return this.rows
  }

  /** What Home Assistant has for a setting, if the machine still sends records of that size. */
  private given(key: string): FieldFile | undefined {
    const { sent, size } = this
    if (!sent) return undefined
    const file = this.over(sent)
    const field = (file.size ?? size) === size ? this.inFile(file, key) : undefined
    return field && fitsIn(field, size) ? field : undefined
  }

  /** A place that is only likely doesn't take the byte of another setting that Home Assistant reads there already. */
  private settleLikely(rows: Map<string, Row>, where: Where): void {
    const there: Bits = new Map()
    const isThere = (r: Row) => {
      const field = this.given(r.key)
      return !!field && !!r.field && samePlace(field, r.field)
    }
    for (const r of rows.values()) if (r.field && clear(r.certainty) && isThere(r)) take(there, r.field)
    for (const [key, r] of rows)
      if (r.guess && r.field && r.certainty === 'likely' && !isThere(r) && overlap(there, r.field)) {
        const taken = new Map([...where.taken].map(([at, mask]) => [at, mask | (there.get(at) ?? 0)] as const))
        for (const [at, mask] of there) if (!taken.has(at)) taken.set(at, mask)
        const free = this.row(key, { ...where, taken })
        rows.set(key, free?.field && clear(free.certainty) ? free : { ...r, certainty: 'open' })
      }
  }

  private position(key: string): number {
    const first = ['state', 'remaining', 'total', 'course'].indexOf(key)
    if (first >= 0) return first - 4
    const all = [...Object.keys(this.words.sensor), ...Object.keys(this.words.binary_sensor)]
    return all.includes(key) ? all.indexOf(key) : all.length
  }

  /** Where other models have it. */
  private hints(key: string): FieldFile[] {
    const near = (m: ModelFile) => Number(m.kind === this.kind) * 2 + Number(m.size === this.size)
    const files = [...this.known].sort((a, b) => near(b) - near(a))
    if (this.base) files.unshift(this.base.file)
    const all = files.flatMap((m) => this.inFile(m, key) ?? []).filter((f) => fitsIn(f, this.size))
    return all.filter((f, i) => all.findIndex((o) => samePlace(o, f)) === i)
  }

  private search(
    key: string,
    what: What,
    answers: Answer[],
    { taken, heard, dial, pass = '' }: Pick<Where, 'taken' | 'heard'> & Partial<Where>,
  ): Found[] {
    const about = JSON.stringify([
      this.size,
      what,
      answers.map((a) => [a.id, a.value]),
      [...taken].sort(([a], [b]) => a - b),
      [...(dial ?? [])],
    ])
    const id = `${key} ${pass} ${this.size}`
    const old = this.found.get(id)
    const count = this.earlier + this.heard.length
    // Every record that comes tells a little more, but not enough to go through all of them each time.
    if (old?.about === about && count - old.heard < 10) return old.found
    const q = { what, key, answers, heard, taken, hints: this.hints(key), ...(dial ? { dial } : {}) }
    if (key === 'course') {
      // The time and the rest follow the dial, so they explain the courses as well as the dial itself does. Where they are
      // is known, so they are taken out.
      const blank = <T extends { rec: number[] }>(x: T): T => ({
        ...x,
        rec: x.rec.map((b, at) => b & ~(taken.get(at) ?? 0)),
      })
      Object.assign(q, { answers: answers.map(blank), heard: heard.map(blank) })
    }
    const all = this.by.infer(q).filter((f) => fitsIn(f.field, this.size))
    this.found.set(id, { about, heard: count, found: all })
    return all
  }

  /** The length of the cycle is the time that is left until the machine runs, so nobody has to be asked for it. */
  private length(taken: Bits, heard: Heard[]): FieldFile | undefined {
    const answers = this.answers.filter((a) => a.key === 'remaining' && a.rec.length === this.size)
    if (!answers.length) return undefined
    // What was heard on another day isn't there any more, but the answers have their records.
    const all = this.records.filter((h) => h.rec.length === this.size)
    return this.by.splitTimes(this.search('remaining', 'time', answers, { taken, heard }), all).total
  }

  private row(key: string, where: Where): Row | undefined {
    const { split } = where
    const { said } = this
    const what = this.whatOf(key) as What
    const layer = this.layer(key)
    const all = this.answers.filter((a) => a.key === key)
    // What several bytes tell together says nothing about the code alone.
    const together = (a: Answer) => (key === 'state' ? this.overridden(a.rec) : undefined)
    const answers = all.filter((a) => a.rec.length === this.size && together(a) === undefined)
    const pin = said.pins[key] && fitsIn(said.pins[key], this.size) ? said.pins[key] : undefined
    const hand = said.places[key] && fitsIn(said.places[key], this.size) ? said.places[key] : undefined

    const found = answers.length && !hand ? this.search(key, what, answers, where) : []
    const untouched = (f: FieldFile) => (a: Answer) => this.untouched(key, f, a)
    const explains = (f: FieldFile) => explained(f, what, answers, untouched(f))
    const best = found[0]
    const sure = found.length ? this.by.certainty(found, answers.length) : 'none'
    let field: FieldFile | null = null
    let from: From = 'you'
    let certainty: Certainty = 'none'
    // What the files say, or where someone checked it, stays until the answers clearly say something else.
    const usual = pin && layer && samePlace(pin, layer.field) ? layer.field : (pin ?? layer?.field)
    const margin = !layer || layer.from === 'similar' ? 0 : 1
    // Whether the best place is clearly better than another one.
    const beats = (f: FieldFile, by: number) =>
      !!best && !samePlace(best.field, f) && clear(sure) && explains(best.field) > explains(f) + by
    // Home Assistant has it already, and what was said since fits that as well: it doesn't lose it again because other
    // places fit too now.
    const given = this.given(key)
    const stays =
      !!given &&
      !hand &&
      !clear(sure) &&
      answers.length > 1 &&
      explains(given) > 1 &&
      explains(given) >= answers.length * (2 / 3) &&
      !(usual && explains(given) <= explains(usual) + margin) &&
      !overlap(where.taken, given)
    if (hand) {
      field = hand
      certainty = 'sure'
    } else if (stays) {
      field = given
      certainty = 'likely'
    } else if (usual && !beats(usual, margin)) {
      field = usual
      const mine = layer && samePlace(layer.field, usual)
      from = mine ? layer.from : 'you'
      const checked = Object.values(said.checks[key] ?? {}).some(Boolean)
      const right = explains(usual)
      if (!mine) certainty = best && samePlace(best.field, usual) && !checked ? sure : 'sure'
      else if (answers.length && !right) certainty = from === 'similar' ? 'open' : 'likely'
      else certainty = from !== 'similar' || checked || right > 1 ? 'sure' : 'likely'
    } else if (best) {
      field = best.field
      certainty = sure
    }
    if (!field && key === 'total' && split && !this.layer('remaining')) {
      field = split
      certainty = 'likely'
    }
    // Nobody is asked for the length, so it only goes with the time that it was found with.
    if (!field && key === 'total' && given && !all.length && this.hasTime()) {
      field = given
      certainty = 'likely'
    }
    // A setting nobody has said anything about isn't there.
    if (!field && !all.length && !has(said.added, key)) return undefined

    const match = field && found.find((f) => samePlace(f.field, field as FieldFile))
    const { named, wrong, rivals } = field
      ? this.namesAt(key, field, answers, match)
      : { named: new Map(), wrong: new Set<number>(), rivals: new Map() }
    if (field && (what === 'choice' || what === 'state' || field.values)) field = { ...field, values: valuesOf(named) }
    const shared = (a: Answer) => match?.shared.some((s) => s.includes(a.value)) ?? false
    const against = new Set(
      all
        .filter((a) => {
          if (a.rec.length !== this.size) return true
          const other = together(a)
          if (other !== undefined) return other !== a.value
          if (!field) return false
          if (match) return match.against.includes(a.id)
          if (what === 'switch') return isOn(field, a.rec) !== a.value
          const code = codeOf(field, a.rec)
          if (!field.values) return code !== a.value
          const fits = named.get(code)?.value === a.value || rivals.get(code)?.includes(a.value)
          return !fits && !untouched(field)(a) && !shared(a)
        })
        .map((a) => a.id),
    )
    const others = found.filter((f) => !field || !samePlace(f.field, field))
    return {
      key,
      what,
      field,
      from,
      certainty,
      guess: from === 'you' && !hand && field !== usual,
      explains: field ? explains(field) : 0,
      named,
      wrong,
      rivals,
      others,
      clocks: key === 'remaining' ? found : [],
      against,
    }
  }

  /** The course is 0 until the dial is turned for the first time, whatever the display shows. Its real code is another one. */
  private untouched(key: string, f: FieldFile, a: Answer): boolean {
    if (key !== 'course' || codeOf(f, a.rec) !== 0) return false
    const layer = this.layer(key)
    if (layer && samePlace(layer.field, f) && [...layer.named].some(([code, n]) => code !== 0 && n.value === a.value))
      return true
    return this.answers.some(
      (o) => o.key === key && o.value === a.value && o.rec.length === a.rec.length && codeOf(f, o.rec) !== 0,
    )
  }

  /** The names of the codes at a place. `rivals`: what someone also called them, until they say which name is right. */
  private namesAt(key: string, field: FieldFile, answers: Answer[], match: Found | null | undefined) {
    const layer = this.layer(key)
    const here = layer && samePlace(layer.field, field)
    const file: Named = new Map(here ? layer.named : [])
    const named: Named = new Map(file)
    const wrong = new Set<number>()
    const rivals = new Map<number, Value[]>()
    const what = this.whatOf(key)
    if (what !== 'choice' && what !== 'state' && !field.values) return { named, wrong, rivals }
    // Chosen by hand before anything was said about it.
    if (!here && !answers.length) for (const [code, value] of table(field)) file.set(code, { value, from: 'you' })
    const byCode = new Map<number, Answer[]>()
    for (const a of answers) {
      const code = codeOf(field, a.rec)
      if (code < 0 || code > 255 || typeof a.value === 'boolean' || this.untouched(key, field, a)) continue
      byCode.set(code, [...(byCode.get(code) ?? []), a])
    }
    const theirs = match ? table(match.field) : undefined
    const best = (code: number, all: Answer[]) => {
      const count = (v: Value) => all.filter((a) => a.value === v).length
      const found = theirs?.get(code)
      if (found !== undefined && count(found)) return found
      return [...all].sort((a, b) => count(a.value) - count(b.value) || a.id - b.id).at(-1)?.value
    }
    if (key === 'state' && !here) {
      const first: Named = new Map(file)
      for (const [code, all] of byCode) first.set(code, { value: best(code, all) as string, from: 'you' })
      for (const [code, value] of this.family(first)) file.set(code, { value, from: 'similar' })
    }

    const pin = this.said.pins[key]
    const pinned = !pin || samePlace(pin, field)
    const about = <T>(all: Record<string, Record<string, T>>) => (pinned && all[key]) || {}
    const [names, checks, settled] = [about(this.said.names), about(this.said.checks), about(this.said.settled)]
    for (const code of new Set([...file.keys(), ...byCode.keys(), ...Object.keys(names).map(Number)])) {
      const c = hex(code)
      const old = file.get(code)
      const mark = settled[c]
      const given = names[c]
      const all = byCode.get(code) ?? []
      // What was said after someone had decided about this code, or all of it if nobody has.
      const late = mark ? all.filter((a) => a.id >= mark.before) : all
      const known = [given, old?.value, ...all.map((a) => a.value)]
      let value: Value | null | undefined
      const others: (Value | null | undefined)[] = []
      if (checks[c] === true && mark && known.includes(mark.value)) value = mark.value
      else if (given !== undefined) {
        value = late.length ? best(code, late) : given
        others.push(given)
      } else if (old?.from === 'model') value = old.value
      else if (all.length) {
        value = best(code, all)
        // A similar model's names are only a guess. The user's own were given by someone.
        if (!mark && old?.from === 'you') others.push(old.value)
      } else value = old?.value
      if (late.length) for (const a of late) if (!match?.against.includes(a.id)) others.push(a.value)
      const more = [...new Set(others)].filter((v): v is Value => v !== value && v !== undefined && v !== null)
      if (late.length && more.length) rivals.set(code, more)
      if (value === null || value === undefined || typeof value === 'boolean') {
        named.delete(code)
        continue
      }
      const said = given !== undefined || all.some((a) => a.value === value)
      const same = old?.value === value && (old.from === 'model' || !said)
      named.set(code, same ? old : { value, from: 'you' })
      if (checks[c] === false) wrong.add(code)
    }
    return { named, wrong, rivals }
  }

  /** The other states of models whose codes agree with every one that is known here. */
  private family(named: Named): Map<number, string | number> {
    let most = 2
    let best = new Map<number, string | number>()
    for (const m of this.known.filter((k) => k.kind === this.kind)) {
      const theirs = table(m.state)
      if ([...named].some(([code, { value }]) => theirs.has(code) && theirs.get(code) !== value)) continue
      const agree = [...named.keys()].filter((code) => theirs.has(code)).length + (m.size === this.size ? 0.5 : 0)
      if (agree <= most) continue
      most = agree
      best = theirs
    }
    return new Map([...best].filter(([code]) => !named.has(code)))
  }

  // ---- For the page

  view(): View {
    const rows = this.solve()
    const heard = this.usable
    const latest = heard.at(-1)
    const settings = [...rows.values()].map((r) => this.setting(r, heard))
    const of = new Map<number, string[]>()
    for (const r of rows.values())
      if (r.field && clear(r.certainty))
        for (const at of bytesOf(r.field)) of.set(at, [...new Set([...(of.get(at) ?? []), r.key])])
    return {
      at: latest?.time ?? '',
      settings,
      changes: this.changes(rows, of),
      answers: this.answers
        .map((a): AnswerView => {
          const what = this.whatOf(a.key) ?? 'choice'
          const label = this.label(a.key, what, a.value)
          const fits = !rows.get(a.key)?.against.has(a.id)
          return { id: a.id, time: a.time, key: a.key, title: this.title(a.key), label, fits }
        })
        .reverse(),
      tasks: this.tasks(rows, settings),
      needs: (['state', 'remaining'] as const).filter((key) => !this.isKnown(rows.get(key))),
      saved: !this.pending('') && (!this.saidAnything || !!this.file()),
      canUndo: this.before.length > 0,
      bytes: (latest?.rec ?? []).map((code, at) => ({
        at,
        code: hex(code),
        of: of.get(at) ?? [],
        changes: heard.some((h) => h.rec[at] !== code),
      })),
    }
  }

  private get saidAnything(): boolean {
    const { answers, places, names, checks, dropped } = this.said
    return answers.length + dropped.length > 0 || [places, names, checks].some((o) => Object.keys(o).length > 0)
  }

  private setting(r: Row, heard: Heard[]): SettingView {
    const latest = heard.at(-1)?.rec
    const { key, what, field } = r
    const view: SettingView = {
      key,
      title: this.title(key),
      what,
      value: '',
      code: '',
      from: r.from,
      certainty: r.certainty,
      bytes: field ? bytesOf(field) : [],
      codes: [],
      twice: [],
      others: r.others,
    }
    if (!field) return view
    if (!field.values) {
      if (!latest) return view
      const now = what === 'switch' ? isOn(field, latest) : codeOf(field, latest)
      const written = isClock(field) && !field.unit ? 'time' : what === 'time' ? 'time' : what
      return { ...view, value: holds(field.when, latest) ? this.label(key, written, now) : 'Not in use' }
    }
    const together = (rec: number[]) => (key === 'state' ? this.overridden(rec) : undefined)
    const answers = this.answers.filter(
      (a) => a.key === key && a.rec.length === this.size && together(a.rec) === undefined,
    )
    const at = new Map<number, number[]>()
    for (const a of answers) {
      if (this.untouched(key, field, a)) continue
      at.set(codeOf(field, a.rec), [...(at.get(codeOf(field, a.rec)) ?? []), a.id])
    }
    const seen = new Set(
      [...heard, ...answers]
        .filter((h) => holds(field.when, h.rec) && together(h.rec) === undefined)
        .map((h) => codeOf(field, h.rec)),
    )
    const other = latest && together(latest)
    const now = latest && holds(field.when, latest) && other === undefined ? codeOf(field, latest) : undefined
    const pin = this.said.pins[key]
    const checks = !pin || samePlace(pin, field) ? (this.said.checks[key] ?? {}) : {}
    const layer = this.layer(key)
    const file = layer && samePlace(layer.field, field) ? layer.named : undefined
    const codes = [...new Set([...r.named.keys(), ...[...seen].filter((c) => !unset(key, field, c))])]
      .filter((code) => code >= 0 && code <= 255)
      .sort((a, b) => a - b)
    const isRight = (code: number) => {
      const said = checks[hex(code)]
      if (said !== undefined) return said
      const value = r.named.get(code)?.value
      const by = answers.filter((a) => at.get(code)?.includes(a.id))
      const agree = by.filter((a) => a.value === value).length
      // The same name twice, or the one that was there already.
      return agree > 0 && agree === by.length && (agree > 1 || file?.get(code)?.value === value) ? true : null
    }
    view.codes = codes.map((code): CodeView => {
      const name = r.named.get(code)
      const right = name ? isRight(code) : null
      return {
        code: hex(code),
        value: name?.value ?? null,
        label: name ? this.label(key, what, name.value) : '',
        from: name?.from ?? 'you',
        checked: right === null ? null : right ? 'yes' : 'no',
        seen: seen.has(code),
        now: code === now,
        answers: at.get(code) ?? [],
        rivals: (r.rivals.get(code) ?? []).map((v) => ({ value: v, label: this.label(key, what, v) })),
      }
    })
    view.twice = this.twice(view.codes, (code) => file?.get(code)?.value)
    if (!latest) return view
    // It has no code of its own.
    if (other !== undefined) return { ...view, value: this.label(key, what, other) }
    if (now === undefined) return { ...view, value: 'Not in use' }
    const name = r.named.get(now)
    if (name) return { ...view, value: this.label(key, what, name.value), code: hex(now) }
    // Nothing is chosen. For the course the page says what to do about it.
    if (unset(key, field, now)) return key === 'course' ? { ...view, code: hex(now) } : { ...view, value: 'None' }
    return { ...view, code: hex(now) }
  }

  /** One name for two codes that the machine sent: one of them may be a slip. `theirs`: the name that the file has. */
  private twice(codes: CodeView[], theirs: (code: number) => unknown) {
    const all = Map.groupBy(
      codes.filter(
        (c) => c.value !== null && c.checked !== 'no' && !['none', 'not_selected'].includes(String(c.value)),
      ),
      (c) => c.value as Value,
    )
    return [...all].flatMap(([value, same]) => {
      // What the file for this very model has was seen by someone.
      const seen = same.filter((c) => c.seen || c.from === 'model')
      const isNew = seen.some((c) => c.answers.length && theirs(Number(c.code)) !== value)
      if (seen.length < 2 || !isNew || seen.every((c) => c.checked === 'yes')) return []
      return [{ value, label: seen[0]?.label ?? '', codes: seen.map((c) => c.code) }]
    })
  }

  /** Bytes that go on by themselves: a counter, a clock that runs, a checksum. */
  private noisy(pairs: [Heard, Heard][], known: Set<number>): Set<number> {
    type Step = { by: number; at: number; alone: boolean }
    const steps: Step[][] = Array.from({ length: this.size }, () => [])
    const values = Array.from({ length: this.size }, () => new Set<number>())
    for (const [a, b] of pairs) {
      const diff = a.rec.flatMap((old, at) => (b.rec[at] === old ? [] : [at]))
      for (const at of diff) {
        const by = ((b.rec[at] ?? 0) - (a.rec[at] ?? 0) + 256) % 256
        steps[at]?.push({ by: by > 127 ? by - 256 : by, at: Date.parse(b.time), alone: diff.length === 1 })
        values[at]?.add(b.rec[at] ?? 0)
      }
    }
    const regular = (list: Step[], within: number) => {
      const waits = list.slice(1).map((s, i) => s.at - (list[i] as Step).at)
      const middle = [...waits].sort((a, b) => a - b)[Math.floor(waits.length / 2)] ?? 0
      return (
        waits.length > 0 &&
        middle > 0 &&
        waits.filter((w) => Math.abs(w - middle) <= middle * within).length / waits.length >= 0.7
      )
    }
    const out = new Set<number>()
    for (const [at, list] of steps.entries()) {
      if (known.has(at)) continue
      const often = list.length >= 20 && list.length > pairs.length * 0.6 && (values[at]?.size ?? 0) >= 20
      // Small steps in one direction. Now and then one is larger, where it begins again.
      const way = Math.sign(list.reduce((sum, s) => sum + Math.sign(s.by), 0))
      const small = list.filter((s) => Math.sign(s.by) === way && Math.abs(s.by) <= 5).length
      const ticks = way !== 0 && small / list.length >= 0.8
      // Nobody turns a dial as evenly as that.
      if (often || (ticks && ((list.length >= 4 && regular(list, 0.1)) || (list.length >= 8 && regular(list, 0.5)))))
        out.add(at)
    }
    return out
  }

  private changes(rows: Map<string, Row>, of: Map<number, string[]>): Change[] {
    const pairs: { pair: [Heard, Heard]; n: number }[] = []
    for (const [i, b] of this.heard.entries()) {
      const a = this.heard[i - 1]
      if (a && a.rec.length === this.size && b.rec.length === this.size)
        pairs.push({ pair: [a, b], n: this.earlier + i })
    }
    const clocks = TIMES.map((key) => rows.get(key)).flatMap((r) => (r?.field && clear(r.certainty) ? [r.field] : []))
    const clockBytes = new Set(clocks.flatMap(bytesOf))
    const noisy = this.noisy(
      pairs.map((p) => p.pair),
      new Set([...of.keys()].filter((at) => !clockBytes.has(at))),
    )
    type Open = {
      n: number
      time: string
      start: number
      end: number
      bytes: Map<number, { from: number; to: number }>
    }
    const groups: Open[] = []
    for (const { pair, n } of pairs) {
      const [a, b] = pair
      const diff = a.rec.flatMap((old, at) => (b.rec[at] === old || (noisy.has(at) && !clockBytes.has(at)) ? [] : [at]))
      // The time goes on by itself while the machine runs.
      const ran = clocks.every((f) => Math.abs(codeOf(f, a.rec) - codeOf(f, b.rec)) <= 2)
      if (!diff.length || (ran && diff.every((at) => clockBytes.has(at)))) continue
      const now = Date.parse(b.time)
      let open = groups.at(-1)
      if (!open || !(now - open.end <= TOGETHER && now - open.start <= ONE_CHANGE)) {
        open = { n, time: b.time, start: now, end: now, bytes: new Map() }
        groups.push(open)
      }
      open.end = now
      open.time = b.time
      for (const at of diff)
        open.bytes.set(at, { from: open.bytes.get(at)?.from ?? a.rec[at] ?? 0, to: b.rec[at] ?? 0 })
    }
    return groups
      .map(({ n, time, bytes }) => ({
        n,
        time,
        bytes: [...bytes]
          .filter(([, { from, to }]) => from !== to)
          .sort(([a], [b]) => a - b)
          .map(([at, { from, to }]) => ({ at, from: hex(from), to: hex(to), of: of.get(at) ?? [] })),
      }))
      .filter((c) => c.bytes.length)
      .slice(-30)
      .reverse()
  }

  private tasks(rows: Map<string, Row>, settings: SettingView[]): Task[] {
    const { base, own } = this.files
    const { skipped } = this.said
    const view = (key: string) => settings.find((s) => s.key === key)
    const named = (s?: SettingView) =>
      s?.codes.filter((c) => c.value !== null && !['none', 'not_selected'].includes(String(c.value))) ?? []
    const nameless = (s?: SettingView) => s?.codes.filter((c) => c.value === null && c.seen).length ?? 0
    const file = own ?? base
    const task = (id: Task['id'], done: number, of: number | null, isDone: boolean, needed = false): Task => {
      // Nobody but the user can know how many there are, so to leave the rest out means that they had them all.
      const state =
        isDone || (skipped.includes(id) && of === null && done > 0) ? 'done' : skipped.includes(id) ? 'skipped' : 'open'
      return { id, done, of, state, needed }
    }
    const course = view('course')
    const listed = !!file && this.layer('course') !== undefined
    const courses = named(course).length
    const group = (id: 'choices' | 'switches') => {
      const all = settings.filter(
        (s) =>
          !FIXED.includes(s.key) &&
          !['course', 'error'].includes(s.key) &&
          (s.what === 'switch') === (id === 'switches'),
      )
      const open = all.filter((s) => !clear(s.certainty) || nameless(s)).length
      // A file for this model has all of them, as far as anyone knows.
      const complete = !!file && (listed || all.some((s) => this.layer(s.key)))
      return task(id, all.length - open, complete ? all.length : null, complete && !open)
    }
    const state = view('state')
    const readable = this.isKnown(rows.get('state'))
    const states = named(state).length
    const time = this.isKnown(rows.get('remaining'))
    // What is in the file for this very model was seen by someone.
    const checkable = settings
      .filter((s) => clear(s.certainty))
      .flatMap((s) =>
        named(s).filter((c) => c.checked !== null || (c.from !== 'model' && (c.seen || c.from === 'you'))),
      )
    const checked = checkable.filter((c) => c.checked === 'yes').length
    return [
      task('courses', courses, listed ? courses + nameless(course) : null, listed && !nameless(course)),
      group('choices'),
      group('switches'),
      task('times', Number(time), 1, time, !time),
      task(
        'states',
        states,
        this.layer('state') ? states + nameless(state) : null,
        readable && !nameless(state) && states > 5,
        !readable,
      ),
      task(
        'check',
        checked,
        checkable.length,
        checkable.length ? checked === checkable.length : listed && base?.models.includes(this.model) === true,
      ),
    ]
  }

  // ---- For Home Assistant

  /** The time that is left is still read where Home Assistant reads it. */
  private hasTime(): boolean {
    const given = this.given('remaining')
    const answers = this.answers.filter((a) => a.key === 'remaining' && a.rec.length === this.size)
    return !!given && explained(given, 'time', answers, () => false) > 1
  }

  /** Whether it may go into a file: a guess that others are as good as doesn't. */
  private isKnown(r: Row | undefined): boolean {
    if (!r?.field || !clear(r.certainty)) return false
    return !r.field.values || [...r.named.keys()].some((code) => !r.wrong.has(code))
  }
  private fieldOf(r: Row): FieldFile {
    const f = r.field as FieldFile
    const name = f.name ?? (this.isNew(r.key) ? this.title(r.key) : undefined)
    return { ...f, ...(name ? { name } : {}), ...(f.values ? { values: valuesOf(r.named, r.wrong) } : {}) }
  }
  private isNew = (key: string) =>
    !FIXED.includes(key) && !has(this.words.sensor, key) && !has(this.words.binary_sensor, key)

  /** The files as they are now, or one for a machine that has none yet. */
  private get start(): Partial<ModelFile> {
    const { base, own } = this.files
    return own ?? (base ? { ...base, unlisted: undefined } : {})
  }

  file(): ModelFile | null {
    const rows = this.solve()
    const [state, remaining, total] = FIXED.map((key) => rows.get(key))
    if (!state || !remaining || !this.isKnown(state) || !this.isKnown(remaining)) return null
    const { unlisted: _, extends: __, total: ___, ...start } = this.start
    const fields = [...rows.values()].filter((r) => !FIXED.includes(r.key) && this.isKnown(r))
    return {
      ...start,
      models: [this.model],
      name: this.said.own?.name ?? `LG ${this.kind} ${this.model}`,
      kind: this.kind,
      size: this.size,
      ...(this.message ? { record: this.message } : {}),
      state: this.fieldOf(state),
      remaining: this.fieldOf(remaining),
      ...(total && this.isKnown(total) ? { total: this.fieldOf(total) } : {}),
      fields: Object.fromEntries(fields.map((r) => [r.key, this.fieldOf(r)])),
    }
  }

  /**
   * What goes to Home Assistant: only what differs from the file it extends. null: nothing, because it can't read the
   * machine yet, or because nothing is different from what it has itself.
   */
  ownFile(today: string): Own | null {
    const now = this.file()
    if (!now) return null
    const { base, own } = this.files
    const mine = own ? this.said.own : null
    const blank = (): Own => ({
      models: [this.model],
      name: `LG ${this.kind} ${this.model}`,
      kind: this.kind,
      size: this.size,
      source: `Made with Laundry Setup, ${today}`,
      fields: {},
    })
    const start: Own = mine ?? (base && this.base ? ownFile(this.model, this.kind, this.base, today) : blank())
    const before = own ?? base
    const parent = start.extends && this.base ? this.base.file : undefined
    // Another file of theirs may be for this model and others. Only one that is named after the model counts more.
    const out: Own = { ...start, models: [this.model], fields: { ...start.fields } }
    let changed = false
    if (this.message && !same((start as { record?: unknown }).record, this.message)) {
      Object.assign(out, { record: this.message })
      changed = true
    }
    for (const key of FIXED) {
      const k = key as 'state' | 'remaining' | 'total'
      if (alike(now[k], before?.[k])) continue
      if (now[k]) Object.assign(out, { [k]: now[k] })
      else if (parent?.total) Object.assign(out, { [k]: null })
      else delete out[k]
      changed = true
    }
    for (const key of new Set([...Object.keys(before?.fields ?? {}), ...Object.keys(now.fields)])) {
      const field = now.fields[key]
      if (alike(field, before?.fields[key])) continue
      if (field) out.fields[key] = field
      else if (parent?.fields[key]) out.fields[key] = null
      else delete out.fields[key]
      changed = true
    }
    return changed || mine ? out : null
  }

  keep(): Stored {
    const { model, kind, size, said, sent, sending } = this
    return {
      v: 1,
      model,
      kind,
      size,
      ...said,
      sent,
      ...(sending === undefined ? {} : { sending }),
      record: this.message,
    }
  }
}

const byte0 = (code: unknown) =>
  typeof code === 'string' && /^0x[0-9a-f]{2}$/i.test(code) ? hex(Number(code)) : undefined
/** The same field, however its codes are written. */
const alike = (a: FieldFile | null | undefined, b: FieldFile | null | undefined) => {
  const plain = (f: FieldFile) => ({ ...f, values: f.values && Object.fromEntries(table(f)) })
  return a && b ? same(plain(a), plain(b)) : !a && !b
}
/** The same for this model. The day it was made says nothing about what is in it, and it may be for other models too. */
const alikeFiles = (a: Own | null, b: Own | null) => {
  const inside = (own: Own | null) => own && { ...own, source: '', models: [] }
  return same(inside(a), inside(b))
}
