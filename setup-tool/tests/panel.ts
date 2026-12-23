// A machine and someone at its panel, who answers the questions of the decoding: for the tests, and for tests/pretend.ts.
import { readClock } from '../src/decoding/find.ts'
import type { Machine, Step, Talk } from '../src/decoding/guide.ts'
import { type FieldFile, type ModelFile, names } from '../src/decoding/models.ts'

export const words = names()

function random(seed: number) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const mask = (f: FieldFile) => Number(f.mask ?? f.bit ?? 0xff)
const shift = (m: number) => 31 - Math.clz32(m & -m)
export function put(rec: number[], f: FieldFile, code: number) {
  if (f.as === 'h:m') [rec[f.at], rec[f.at + 1]] = [Math.floor(code / 60), code % 60]
  else if (f.as === 'be16') [rec[f.at], rec[f.at + 1]] = [code >> 8, code & 255]
  else if (f.as === 'le16') [rec[f.at], rec[f.at + 1]] = [code & 255, code >> 8]
  else rec[f.at] = ((rec[f.at] ?? 0) & ~mask(f)) | (code << shift(mask(f)))
}
export function get(rec: number[], f: FieldFile): number {
  if (f.as && f.as !== 'number' && f.as !== 'signed') return readClock(rec, { at: f.at, as: f.as as 'h:m' })
  return ((rec[f.at] ?? 0) & mask(f)) >> shift(mask(f))
}
export const codes = (f: FieldFile) => Object.entries(f.values ?? {}).map(([c, v]) => [Number(c), v] as const)

// A machine that keeps its record the way real ones do: a course brings its own temperature, spin and time, the previous
// state stands next to the state, the course is there twice, and a counter runs.
export class Simulated implements Machine, Talk {
  said: string[] = []
  rec: number[]
  private m: ModelFile
  private rnd: () => number
  private pending: { rec: number[]; time: string }[] = []
  private state = 'idle'
  private previous = 0
  private at: Record<string, number> = {}
  private used = new Set<number>()
  private spare: number[]
  private phases: string[] = []
  private left = 0
  private ticks = 0

  constructor(m: ModelFile, seed: number) {
    this.m = m
    this.rnd = random(seed)
    this.rec = Array(m.size).fill(0)
    for (const f of [m.state, m.remaining, m.total, ...Object.values(m.fields)])
      if (f)
        for (const i of f.as && !['number', 'signed'].includes(f.as) ? [f.at, f.at + 1] : [f.at, f.first ?? f.at])
          this.used.add(i)
    this.spare = this.rec.map((_, i) => i).filter((i) => !this.used.has(i))
    for (const i of this.spare) this.rec[i] = Math.floor(this.rnd() * 256)
    for (const f of Object.values(m.fields)) if (f?.not !== undefined) this.rec[f.at] = f.not
    this.code('idle')
    this.choose('course', this.choices('course')[0]?.[0] ?? 0)
  }

  code(state: string) {
    const all = codes(this.m.state)
    const now = all.find(([, v]) => v === state)?.[0]
    if (now === undefined) throw new Error(`no code for ${state}`)
    if (now !== this.rec[this.m.state.at]) this.previous = this.rec[this.m.state.at] ?? 0
    this.rec[this.m.state.at] = now
    this.state = state
    if (this.spare[0] !== undefined) this.rec[this.spare[0]] = this.previous
  }

  choices(key: string) {
    const f = this.m.fields[key]
    const seen = new Set<unknown>()
    // A name stands once on the dial, even if the record has two codes for it.
    return f
      ? codes(f)
          .filter(
            ([c, v]) => c !== 0xff && !['none', 'not_selected'].includes(String(v)) && !seen.has(v) && seen.add(v),
          )
          .slice(0, 14)
      : []
  }

  /** One code of one setting, as it is. */
  set(key: string, code: number) {
    const f = this.m.fields[key]
    if (f) put(this.rec, f, code)
  }

  choose(key: string, code: number) {
    const f = this.m.fields[key]
    if (!f) return
    put(this.rec, f, code)
    if (key !== 'course') return
    if (this.spare[1] !== undefined) this.rec[this.spare[1]] = code
    const time = 15 + ((code * 37) % 200)
    put(this.rec, this.m.remaining, time)
    if (this.m.total) put(this.rec, this.m.total, this.m.models[0]?.startsWith('RC90') ? 0 : time)
    for (const other of ['wash_temperature', 'spin', 'soil', 'temperature_setting', 'dry_level']) {
      const list = this.choices(other)
      const pick = list[code % (list.length || 1)]
      if (pick) this.choose(other, pick[0])
    }
  }

  private emit() {
    this.ticks++
    if (this.spare[2] !== undefined) this.rec[this.spare[2]] = this.ticks & 255
    this.pending.push({ rec: [...this.rec], time: '2026-01-01T10:00:00Z' })
  }

  async settled() {
    this.emit()
    return [...this.rec]
  }
  async since() {
    return this.pending.splice(0)
  }
  async wait() {
    const next = this.phases.shift()
    if (next) this.code(next)
    this.left = Math.max(1, this.left - 7)
    put(this.rec, this.m.remaining, this.left)
    this.emit()
  }

  say(text: string) {
    this.said.push(text)
  }

  private count(key: string): number {
    const n = this.at[key] ?? 0
    this.at[key] = n + 1
    return n
  }

  private flags = () => Object.entries(this.m.fields).filter(([, f]) => f?.bit)
  private label = (key: string, v: string | number) => words.sensor[key]?.state?.[String(v)] ?? String(v)

  async ask(_question: string, step: Step): Promise<string> {
    const { do: what, key = '', value } = step
    const f = this.m.fields[key]
    if (what === 'next') {
      if (!f || key.startsWith('delay_')) {
        const n = this.count(key)
        const time = [180, 240, 330][n]
        if (!f || !time) return ''
        put(this.rec, f, time)
        return `${Math.floor(time / 60)}:${String(time % 60).padStart(2, '0')}`
      }
      const n = this.count(key)
      const pick = this.choices(key)[n]
      if (!pick) return ''
      if (key === 'time_dry' && n === 0) this.choose('course', 0x12)
      this.choose(key, pick[0])
      return this.label(key, pick[1])
    }
    if (what === 'time')
      return `${Math.floor(get(this.rec, this.m.remaining) / 60)}:${String(get(this.rec, this.m.remaining) % 60).padStart(2, '0')}`
    if (what === 'set' && typeof value === 'boolean' && f) put(this.rec, f, value !== !!f.inverted ? 1 : 0)
    else if (what === 'set' && value === 0 && f) put(this.rec, f, 0)
    else if (what === 'set') this.choose(key, this.choices(key).find(([, v]) => v === value)?.[0] ?? -1)
    if (what === 'name' && key === 'options') {
      const n = this.count('options')
      const flag = this.flags()[n]?.[0]
      return flag ? (words.binary_sensor[flag]?.name ?? flag) : ''
    }
    if (what === 'start') {
      const has = (s: string) => codes(this.m.state).some(([, v]) => v === s)
      if (!this.phases.length) {
        const all =
          this.m.kind === 'washer'
            ? ['detecting', 'washing', 'rinsing', 'washing', 'rinsing', 'spinning', 'done']
            : ['drying', 'cooling', 'done']
        this.phases = all.filter(has)
        this.left = 60
        put(this.rec, this.m.remaining, 60)
        if (this.m.total) put(this.rec, this.m.total, 60)
      }
      this.code(this.phases.shift() as string)
      this.phases = this.phases.flatMap((p) => ['', '', p])
    }
    if (what === 'pause') {
      this.phases.unshift(this.state)
      this.phases = this.phases.filter(Boolean)
      this.code('paused')
    }
    if (what === 'off') this.code('off')
    if (what === 'phase') return words.sensor.status?.state?.[this.stateOf(step.code ?? -1)] ?? '?'
    if (what === 'again') return 'n'
    return ''
  }
  private stateOf = (code: number) => String(codes(this.m.state).find(([c]) => c === code)?.[1])
}
