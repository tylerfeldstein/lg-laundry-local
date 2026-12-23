// Works out which byte of a status record holds what, from records taken while someone sets known things on the panel.
// Only arithmetic: no input, output or network, so tests/decoding.test.ts can try it on every known model.

export type Value = string | number | boolean
// A record, and what was known to be set when it was taken: { course: 'Normal', wash_temperature: 'Cold' }.
export type Sample = { set: Record<string, Value>; rec: number[] }
export type Place = { at: number; mask: number }
export type Clock = { at: number; as: 'h:m' | 'be16' | 'le16' | 'number' }

const FULL = 0xff
const shift = (mask: number) => 31 - Math.clz32(mask & -mask)
export const read = (rec: number[], p: Place) => ((rec[p.at] ?? 0) & p.mask) >> shift(p.mask)

export function readClock(rec: number[], c: Clock): number {
  const a = rec[c.at] ?? 0
  const b = rec[c.at + 1] ?? 0
  if (c.as === 'h:m') return a * 60 + b
  if (c.as === 'be16') return a * 256 + b
  return c.as === 'le16' ? b * 256 + a : a
}

export const clockBytes = (c: Clock) => (c.as === 'number' ? [c.at] : [c.at, c.at + 1])

// The same setting always gives the same code, and another setting another one.
function tellsApart(samples: Sample[], key: string, place: Place): boolean {
  const codes = new Map<Value, number>()
  for (const { set, rec } of samples) {
    const code = read(rec, place)
    const before = codes.get(set[key] as Value)
    if (before !== undefined && before !== code) return false
    codes.set(set[key] as Value, code)
  }
  return codes.size > 1 && new Set(codes.values()).size === codes.size
}

// Where a setting with several values can be. Whole bytes first; parts of a byte only when no whole byte fits.
export function findValue(samples: Sample[], key: string, taken = new Set<number>()): Place[] {
  const known = samples.filter((s) => s.set[key] !== undefined)
  const size = known[0]?.rec.length ?? 0
  for (const masks of [[FULL], [0xf0, 0x0f], [0xe0, 0x1c, 0x0e, 0x07, 0x38, 0x70], [0xc0, 0x30, 0x0c, 0x03]]) {
    const found: Place[] = []
    for (let at = 0; at < size; at++)
      if (!taken.has(at)) for (const mask of masks) if (tellsApart(known, key, { at, mask })) found.push({ at, mask })
    if (found.length) return found
  }
  return []
}

export type Switch = Place & { inverted: boolean }

// Where an option that is on or off can be: a single bit.
export function findSwitch(samples: Sample[], key: string, taken = new Set<number>()): Switch[] {
  const known = samples.filter((s) => typeof s.set[key] === 'boolean')
  const on = known.filter((s) => s.set[key])
  const off = known.filter((s) => !s.set[key])
  if (!on.length || !off.length) return []
  const found: Switch[] = []
  for (let at = 0; at < (known[0]?.rec.length ?? 0); at++) {
    if (taken.has(at)) continue
    for (let mask = 1; mask < 256; mask *= 2) {
      const all = (list: Sample[], bit: number) => list.every((s) => read(s.rec, { at, mask }) === bit)
      if (all(on, 1) && all(off, 0)) found.push({ at, mask, inverted: false })
      else if (all(on, 0) && all(off, 1)) found.push({ at, mask, inverted: true })
    }
  }
  return found
}

// Drops the places that only seem to fit: a counter or a clock changes far more often than a setting someone turns.
export function calmest<P extends Place>(places: P[], records: number[][]): P[] {
  const changes = (p: P) => records.filter((r, i) => i > 0 && read(r, p) !== read(records[i - 1] as number[], p)).length
  const counted = places.map((p) => ({ p, n: changes(p) })).sort((a, b) => a.n - b.n || a.p.at - b.p.at)
  return counted.filter((c) => c.n <= (counted[0]?.n ?? 0) * 1.5 + 2).map((c) => c.p)
}

// Where a time in minutes can be. One wrong answer in five is forgiven: people misread, and the display lags.
export function findClock(samples: Sample[], key: string): Clock[] {
  const known = samples.filter((s) => typeof s.set[key] === 'number')
  if (new Set(known.map((s) => s.set[key])).size < 2) return []
  const size = known[0]?.rec.length ?? 0
  const found: { clock: Clock; wrong: number }[] = []
  for (const as of ['h:m', 'be16', 'le16', 'number'] as const) {
    for (let at = 0; at < size - (as === 'number' ? 0 : 1); at++) {
      const clock = { at, as }
      if (as === 'h:m' && known.some((s) => (s.rec[at + 1] ?? 0) > 59)) continue
      const wrong = known.filter((s) => readClock(s.rec, clock) !== s.set[key]).length
      if (wrong <= known.length / 5) found.push({ clock, wrong })
    }
  }
  const best = Math.min(...found.map((f) => f.wrong))
  const clocks = found.filter((f) => f.wrong === best).map((f) => f.clock)
  // Below 256 minutes the high byte is always 0, and that alone doesn't tell in which order the two bytes are. One byte
  // is then right whichever it is.
  const long = known.some((s) => (s.set[key] as number) > 255)
  return clocks.filter((c) =>
    c.as === 'h:m'
      ? known.some((s) => (s.set[key] as number) > 59) || !clocks.some((o) => o.as === 'number' && o.at === c.at + 1)
      : long
        ? c.as !== 'number'
        : c.as === 'number' &&
          !clocks.some((o) => o.as === 'h:m' && o.at === c.at - 1 && known.some((s) => (s.set[key] as number) > 59)),
  )
}

// Whether byte `b` is what byte `a` was before its latest change: LG's records have the previous state next to the state.
export function follows(records: number[][], a: number, b: number): boolean {
  let changes = 0
  let same = 0
  for (let i = 1; i < records.length; i++) {
    const before = records[i - 1]?.[a]
    if (before === records[i]?.[a]) continue
    changes++
    if (records[i]?.[b] === before) same++
  }
  return changes > 1 && same / changes > 0.6
}

// What is known about the state while the panel is used: these samples have set.state 'idle', 'paused', 'off', or
// 'running' for any part of the cycle.
export function findState(
  samples: Sample[],
  records: number[][],
  tables: Record<number, string>[],
  usual: number[],
): number[] {
  const of = (state: string) => samples.filter((s) => s.set.state === state).map((s) => s.rec)
  const still = ['idle', 'paused', 'off'].map(of).filter((r) => r.length)
  const running = of('running')
  if (still.length < 2 || !running.length) return []
  const found: { at: number; score: number }[] = []
  for (let at = 0; at < (running[0]?.length ?? 0); at++) {
    const codes = still.map((recs) => new Set(recs.map((r) => r[at])))
    if (codes.some((c) => c.size > 1)) continue
    const seen = codes.map((c) => [...c][0])
    if (new Set(seen).size < seen.length || running.some((r) => seen.includes(r[at]))) continue
    const code = (state: string) => of(state)[0]?.[at]
    const agree = tables.map((t) => ['idle', 'paused', 'off'].filter((s) => t[code(s) ?? -1] === s).length)
    found.push({ at, score: Math.max(0, ...agree) * 2 + (code('off') === 0 ? 2 : 0) + (usual.includes(at) ? 1 : 0) })
  }
  const first = found.filter(
    (f) => !found.some((o) => o.at !== f.at && follows(records, o.at, f.at) && !follows(records, f.at, o.at)),
  )
  return (first.length ? first : found).sort((x, y) => y.score - x.score || x.at - y.at).map((f) => f.at)
}

// Of the places that showed the time before the start: the one that counts down, and the one that keeps the length of the
// cycle. `idle` is a record from just before the start.
export function splitClocks(clocks: Clock[], cycle: number[][], idle?: number[]): { remaining?: Clock; total?: Clock } {
  const first = cycle[0]
  const last = cycle.at(-1)
  if (!first || !last) return { remaining: clocks[0] }
  const values = (c: Clock) => cycle.map((r) => readClock(r, c))
  const remaining = clocks.find((c) => readClock(last, c) < readClock(first, c)) ?? clocks[0]
  if (!remaining) return {}
  const left = values(remaining)
  // It may be set anew once the load has been weighed.
  const settled = Math.floor(cycle.length / 3)
  const steady = (c: Clock) => {
    const v = values(c).slice(settled)
    return new Set(v).size === 1 && (v[0] ?? 0) >= Math.max(...left.slice(settled))
  }
  const used = new Set(clockBytes(remaining))
  const free = (c: Clock) => !clockBytes(c).some((b) => used.has(b))
  let total = clocks.find((c) => free(c) && steady(c))
  // Some fill it in only once they run: it is new since the start, and was the same as the time left at first.
  for (let at = 0; at < first.length - 1 && !total && idle; at++) {
    const c = { at, as: remaining.as }
    const v = values(c)
    if (free(c) && steady(c) && readClock(idle, c) !== v[0] && v.some((x, i) => x > 5 && x === left[i])) total = c
  }
  return { remaining, total }
}
