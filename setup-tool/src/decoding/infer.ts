// Which part of a status record holds a setting, from what someone said about it at the machine. People misread, go back,
// and turn two things at once, so every place in the record is weighed: how much likelier are the answers if the setting is
// there, than if that byte had nothing to do with it? The unit is a bit: one more means twice as likely. Only arithmetic: no
// input, output or network, so tests/infer.test.ts can try it on every known model.
import { type FieldFile, hex } from './models.ts'
import type { Answer, Certainty, Found, Heard, Value, What } from './types.ts'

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

// How often people and machines do what makes an answer look wrong.
const WRONG = 0.06 // a name for another position, or a press too early
const SHARED = 0.2 // two positions have one code
const SECOND = 0.05 // one position has two codes
const MISREAD = 0.1 // a time

/** Bits that make a score of a half. */
const HALF = 4
/** Both needed to be sure: how much speaks for the best place, and how much less for the next one. */
const SURE = 5
const CLEAR = 4.5
const LIKELY = SURE * 0.9
/** Below this nothing has been told from chance. */
const NOTHING = 0.15
/** A hint from a related model settles a tie, and nothing more. */
const HINT = 0.3

const { log2 } = Math
const toScore = (bits: number) => (bits <= 0 ? 0 : bits / (bits + HALF))
const toBits = (score: number) => (score >= 1 ? 99 : (HALF * score) / (1 - score))

/** `n`: the number of its value, which is quicker to compare. */
type Seen = { id: number; value: Value; n: number; rec: number[]; at: number }
/** `slips`: answers it doesn't explain, and those that share a code. `most`: the most that can be said for it.
 *  `hint`: a related model has it there. */
type Candidate = { place: Place; found: Found; bits: number; slips: number; most?: number; hint?: boolean }

/** Everything the machine sent, oldest first, and where in it each answer belongs. */
function lineUp(answers: Answer[], heard: Heard[]): { recs: number[][]; seen: Seen[]; odd: number[] } {
  const sizes = new Map<number, number>()
  for (const a of answers) sizes.set(a.rec.length, (sizes.get(a.rec.length) ?? 0) + 1)
  const size = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0
  const same = (a: number[], b: number[]) => a.length === b.length && a.every((x, i) => x === b[i])
  const line: { time: string; rec: number[]; of: Answer[] }[] = heard
    .filter((h) => h.rec.length === size)
    .map((h) => ({ ...h, of: [] }))
  const lost: typeof line = []
  // Several records can have the same time, so answers of one time go to them in the order they were given.
  let from = 0
  for (const a of answers.filter((x) => x.rec.length === size).sort((x, y) => (x.time < y.time ? -1 : 1))) {
    let i = line.findIndex((h, n) => n >= from && h.time === a.time && same(h.rec, a.rec))
    if (i < 0) i = line.findIndex((h) => h.time === a.time && same(h.rec, a.rec))
    if (i < 0) lost.push({ time: a.time, rec: a.rec, of: [a] })
    else {
      line[i]?.of.push(a)
      from = i
    }
  }
  const all = lost.length ? [...line, ...lost].sort((x, y) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0)) : line
  const values = [...new Set(answers.map((a) => a.value))]
  return {
    recs: all.map((h) => h.rec),
    seen: all.flatMap((h, at) =>
      h.of.map((a) => ({ id: a.id, value: a.value, n: values.indexOf(a.value), rec: a.rec, at })),
    ),
    odd: answers.filter((a) => a.rec.length !== size).map((a) => a.id),
  }
}

// How likely it is that a byte which has nothing to do with the answers takes codes that come up this often: each time it is
// a new one or one it had before, the likelier the more often it had it.
function chance(counts: Iterable<number>, fresh = 2): number {
  let bits = 0
  let n = 0
  for (const count of counts)
    for (let i = 0; i < count; i++) {
      bits += log2(i === 0 ? fresh : i) - log2(fresh + n)
      n++
    }
  return bits
}

type Reading = {
  bits: number
  /** The value each code stands for. */
  values: Map<number, Value>
  wrong: number[]
  shared: Value[][]
  /** Answers that share a code with another value. */
  sharing: number
}

// Reads a code for each answer, and says which value each code stands for and how well that explains the answers. Every value
// gets a code of its own where possible; what is left shares one, is a second code, or is a wrong answer.
function explain(seen: Seen[], code: (s: Seen) => number, many = false): Reading {
  // Saying the same thing again without having changed anything tells nothing new.
  const told = seen.filter((s, i) => {
    const before = seen[i - 1]
    return !before || before.value !== s.value || code(before) !== code(s)
  })
  const counts = new Map<number, number>()
  const edges = new Map<number, { key: number; value: Value; code: number; n: number }>()
  const link = (n: number, c: number) => n * 256 + c
  for (const s of told) {
    const c = code(s)
    counts.set(c, (counts.get(c) ?? 0) + 1)
    const key = link(s.n, c)
    const edge = edges.get(key)
    if (edge) edge.n++
    else edges.set(key, { key, value: s.value, code: c, n: 1 })
  }
  const list = [...edges.values()]
  const ofValue = Map.groupBy(list, (e) => e.value)
  const ofCode = Map.groupBy(list, (e) => e.code)
  const crowd = (e: (typeof list)[number]) => (ofValue.get(e.value)?.length ?? 0) + (ofCode.get(e.code)?.length ?? 0)
  list.sort((a, b) => b.n - a.n || crowd(a) - crowd(b))
  const owner = new Map<number, Value>()
  const main = new Map<Value, number>()
  for (const e of list)
    if (!owner.has(e.code) && !main.has(e.value)) {
      owner.set(e.code, e.value)
      main.set(e.value, e.code)
    }
  const own = main.size
  const sharers = new Map<number, Value[]>()
  for (const e of list)
    if (!main.has(e.value)) {
      main.set(e.value, e.code)
      sharers.set(e.code, [...(sharers.get(e.code) ?? []), e.value])
    }

  // One or two positions share a code. Where most of them do, it is a byte that only follows the setting, as the
  // temperature follows the course.
  const crowded = main.size - own
  // The first one has nothing to share a code with.
  let bits = -chance(counts.values()) + (own - 1) * log2(1 - SHARED) + crowded * log2(SHARED)
  bits -= 0.3 * crowded * (crowded - 1)
  const bad = new Set<number>()
  const mine = new Map<Value, number[]>()
  const right = log2(1 - WRONG)
  for (const e of list) {
    if (main.get(e.value) === e.code || !owner.has(e.code)) {
      if (main.get(e.value) !== e.code) {
        owner.set(e.code, e.value)
        if (!many) bits += log2(SECOND)
      }
      bits += (e.n - 1) * right
      mine.set(e.value, [...(mine.get(e.value) ?? []), e.n])
    } else if (owner.get(e.code) !== e.value) {
      bits += e.n * log2(WRONG / counts.size)
      bad.add(e.key)
    }
  }
  // A phase of the cycle can have several codes, as long as it isn't any code at any time.
  if (many) for (const codes of mine.values()) bits += chance(codes, 0.5)
  const isBad = (s: Seen) => bad.has(link(s.n, code(s)))
  return {
    bits,
    values: owner,
    wrong: bad.size ? seen.filter(isBad).map((s) => s.id) : [],
    shared: [...sharers].map(([c, more]) => [owner.get(c) as Value, ...more]),
    sharing: told.filter((s) => sharers.get(code(s))?.includes(s.value)).length,
  }
}

// Whether byte `b` is what byte `a` was before its latest change: LG's records have the previous state next to the state.
export function follows(records: number[][], a: number, b: number): boolean {
  let changes = 0
  let same = 0
  let alike = 0
  for (let i = 1; i < records.length; i++) {
    const before = records[i - 1]?.[a]
    const now = records[i]?.[a]
    if (before === now) continue
    changes++
    if (records[i]?.[b] === before) same++
    if (records[i]?.[b] === now) alike++
  }
  return changes > 1 && same / changes > 0.6 && same > alike
}

// A counter or a clock changes far more often than a setting someone turns.
function restless(codes: number[], needed: number): number {
  let changes = 0
  for (let i = 1; i < codes.length; i++) if (codes[i] !== codes[i - 1]) changes++
  const over = (n: number) => Math.max(0, log2((changes + 2) / (n + 2)))
  return 0.5 * over(needed) + 2 * over(3 * needed)
}

const changes = (recs: number[][], p: Place) =>
  recs.filter((r, i) => i > 0 && read(r, p) !== read(recs[i - 1] ?? [], p)).length

// Whether it changes nearly every time, though the setting was changed much less often: a sensor, or a clock.
const uneasy = (recs: number[][], p: Place, turns: number) =>
  recs.length > 3 * turns + 6 && changes(recs, p) > 0.6 * (recs.length - 1)

// A dial that someone turns round to have a look changes every time as well, but it comes back to the codes that got a
// name. A sensor goes on to others, which a few bits of it don't show.
function wanders(recs: number[][], at: number, seen: Seen[]): boolean {
  const named = new Set(seen.map((s) => s.rec[at]))
  const news = recs.filter((r, i) => i > 0 && r[at] !== recs[i - 1]?.[at]).map((r) => r[at])
  const others = news.filter((code) => !named.has(code)).length
  return new Set(news).size > 0.4 * news.length && others > 0.1 * news.length
}

// Whether it goes up by the same every time something is sent, whatever is done at the machine: that is a counter. A dial
// whose codes follow each other looks the same as long as nothing is sent but what someone answered for (`turns`).
function counts(recs: number[][], at: number, turns: number): boolean {
  const steps = new Map<number, number>()
  for (let i = 1; i < recs.length; i++) {
    const by = ((recs[i]?.[at] ?? 0) - (recs[i - 1]?.[at] ?? 0)) & FULL
    if (by) steps.set(by, (steps.get(by) ?? 0) + 1)
  }
  return recs.length > Math.max(6, 1.5 * (turns + 1)) && Math.max(0, ...steps.values()) >= 0.9 * (recs.length - 1)
}

// Whether it runs down by itself while nobody is asked about it: that is the time left.
const runsDown = (recs: number[][], at: number) => {
  let most = 0
  let n = 0
  for (let i = 1; i < recs.length; i++) {
    const by = (recs[i - 1]?.[at] ?? 0) - (recs[i]?.[at] ?? 0)
    if (by > 0 && by <= 15) n++
    else if (by !== 0) n = 0
    most = Math.max(most, n)
  }
  return most > 4
}

// Courses have times of their own, so a time can look like the course. It gives itself away while a cycle runs, and by the
// length of the cycle, which is the same until then and stands right behind it on every known model.
function timeBytes(recs: number[][], from: number, to: number): (at: number) => 'yes' | 'maybe' | 'no' {
  const size = recs[0]?.length ?? 0
  const all = Array.from({ length: size }, (_, at) => at)
  const alike = (a: number, b: number) => recs.slice(from, to + 1).every((r) => r[a] === r[b])
  const down = all.filter((at) => runsDown(recs.slice(to), at) || runsDown(recs.slice(0, from), at))
  const pairs = all.filter((at) => at > 0 && at + 2 < size && alike(at, at + 2) && alike(at - 1, at + 1))
  return (at) => {
    if (down.some((d) => d === at || alike(d, at))) return 'yes'
    return pairs.some((p) => p === at || p + 2 === at) ? 'maybe' : 'no'
  }
}

// Whether it could be the minutes of a time, behind an hour that changes too.
const likeMinutes = (recs: number[][], at: number) =>
  recs.every((r) => (r[at] ?? 0) < 60 && (r[at - 1] ?? FULL) < 24) && recs.some((r) => r[at - 1] !== recs[0]?.[at - 1])

const samePlace = (a: FieldFile, b: FieldFile) =>
  a.at === b.at &&
  (a.as ?? 'number') === (b.as ?? 'number') &&
  (a.mask ?? a.bit) === (b.mask ?? b.bit) &&
  a.not === b.not

// Nearly every setting has a whole byte. Some bits of one can hide a wrong answer, so they need much better evidence.
const MASKS: [number, number][] = []
for (let bits = 8; bits > 0; bits--)
  for (let low = 0; low + bits <= 8; low++) {
    const mask = ((1 << bits) - 1) << low
    MASKS.push([mask, bits === 8 ? 0 : mask === 0xf0 || mask === 0x0f ? 4 : 6])
  }

/** The bits of a byte that no sure setting uses. */
const left = (taken: ReadonlyMap<number, number>, at: number) => FULL & ~(taken.get(at) ?? 0)

/** The bits that a setting is told by. What all of its codes have in common may be another setting, which wasn't changed. */
export function usedBits(f: FieldFile): number {
  if (f.mask || f.bit) return Number(f.mask ?? f.bit)
  const [first, ...codes] = Object.keys(f.values ?? {}).map(Number)
  const used = codes.reduce((bits, code) => bits | (code ^ (first as number)), 0)
  return used || FULL
}

const plain = (value: Value) => (typeof value === 'boolean' ? String(value) : value)

/** `span`: the records from the first answer to the last. `turns`: how often the setting was changed between them. */
type Situation = { recs: number[][]; span: number[][]; seen: Seen[]; turns: number }

// A setting whose choices have a code each: in a whole byte, or in some bits of one.
function choices(s: Situation, what: What, free: (at: number) => number, dial = false): Candidate[] {
  const { recs, span, seen, turns } = s
  const out: Candidate[] = []
  const faint: Candidate[] = []
  // 0 until the dial is touched: nothing is chosen yet, whatever the panel shows.
  const untouched = (at: number): Set<Seen> => {
    const first = recs.findIndex((r) => r[at] !== 0)
    if (what !== 'choice' || first < 1 || recs.some((r, i) => i > first && r[at] === 0)) return new Set()
    const later = new Set(seen.filter((x) => x.at >= first).map((x) => x.value))
    return new Set(seen.filter((x) => x.at < first && later.has(x.value)))
  }
  for (let at = 0; at < (seen[0]?.rec.length ?? 0); at++) {
    const open = free(at)
    if (seen.every((x) => ((x.rec[at] ?? 0) & open) === ((seen[0]?.rec[at] ?? 0) & open))) continue
    const early = untouched(at)
    const told = early.size ? seen.filter((x) => !early.has(x)) : seen
    let best: (Candidate & { alone: number; codes: number; tight: boolean }) | undefined
    const many = own(told)
    let entire = 0
    let wrong = 0
    let perfect = false
    let part = false
    const moves = moved(seen, at)
    for (const [mask, less] of what === 'state' ? MASKS.slice(0, 1) : MASKS) {
      if (mask & ~open) continue
      const place = { at, mask }
      const r = explain(told, (x) => read(x.rec, place), what === 'state')
      let bits = r.bits - less - (early.size ? 1 : 0)
      if (mask !== FULL && open === FULL && r.bits > less && apart(told, place) < 2) bits -= 4
      const codes = [...r.values].sort(([a], [b]) => a - b)
      // A number that is its own code is no coincidence, and codes that never came up can be read as well.
      const same = codes.filter(([code, value]) => code === value).length
      const counts = what === 'number' && same > 1 && same >= codes.length * 0.6
      if (counts) bits += 1.5 * same
      // Part of a byte can't do better than a whole one that explains it all.
      if (mask === FULL) entire = bits
      else if (perfect) break
      if (mask === FULL) wrong = r.wrong.length
      const weak = bits <= 0 || r.wrong.length > told.length / 3
      // More bits than it needs would take in those of another setting, and every code of that looks like one more of this.
      // The course has a whole byte on every known model.
      const tight = !weak && mask !== FULL && what === 'choice' && !dial && enough(r, told, place)
      const wide = !!best && best.codes > many
      part ||= wide && !dial && mask !== FULL && !r.sharing && r.values.size <= many && r.wrong.length <= wrong
      if (weak ? mask !== FULL || moves < 0.8 : !(tight && wide) && bits <= (best?.bits ?? 0)) continue
      if (best?.tight && !tight) continue
      const field: FieldFile = {
        at,
        ...(counts ? { as: 'number' } : {}),
        ...(mask === FULL ? {} : { mask: hex(mask) }),
        ...(counts ? {} : { values: Object.fromEntries(codes.map(([c, v]) => [hex(c), plain(v) as string | number])) }),
      }
      const against = counts ? told.filter((x) => read(x.rec, place) !== x.value).map((x) => x.id) : r.wrong
      const one = {
        codes: r.values.size,
        tight,
        alone: 1 - r.shared.flatMap((x) => x.slice(1)).length / own(told),
        place,
        bits,
        slips: r.wrong.length + r.sharing,
        found: { field, score: 0, fits: seen.length - against.length, against, shared: counts ? [] : r.shared },
      }
      if (weak)
        faint.push({
          ...one,
          bits:
            NOTHING *
            0.9 *
            moves *
            0.9 **
              restless(
                span.map((x) => x[at] ?? 0),
                turns,
              ),
        })
      else best = one
      perfect ||= mask === FULL && what === 'choice' && !weak && one.slips === 0 && r.values.size === many
    }
    if (!best) continue
    const place = best.place
    // Several codes for one choice, which some of the bits don't have: the rest of the byte may be another setting.
    if (best.alone < 0.6 || (place.mask === FULL && part)) best.most = LIKELY
    // Values that share a code in part of a byte are often told apart by the rest of it.
    const merges = best.found.shared.length > 0
    if (
      place.mask !== FULL &&
      (merges || (open === FULL && ((!best.tight && entire > best.bits - CLEAR) || apart(told, place) < 3)))
    )
      best.most = LIKELY
    best.bits -= restless(
      span.map((r) => read(r, place)),
      turns,
    )
    out.push(best)
  }
  // Too many answers are wrong to tell. What changed whenever the setting was changed is still worth showing.
  return [...out, ...faint]
}

/** Whether these bits have one code for each value, while the rest of the byte went through others with each of them. */
function enough(r: Reading, seen: Seen[], p: Place): boolean {
  if (r.wrong.length || r.sharing || r.values.size !== own(seen)) return false
  const rest = Map.groupBy(seen, (s) => s.n).values()
  return [...rest].every((of) => new Set(of.map((s) => (s.rec[p.at] ?? 0) & ~p.mask)).size > 1)
}

const own = (seen: Seen[]) => new Set(seen.map((s) => s.n)).size

/** How often the other bits of the byte were different while the setting was the same, so that they are something else. */
function apart(seen: Seen[], p: Place): number {
  const first = new Map<number, number>()
  let n = 0
  for (const s of seen) {
    const key = s.n * 256 + read(s.rec, p)
    const other = (s.rec[p.at] ?? 0) & ~p.mask
    if (!first.has(key)) first.set(key, other)
    else if (first.get(key) !== other) n++
  }
  return n
}

/** How often this byte changed when the setting did. */
function moved(seen: Seen[], at: number): number {
  let turns = 0
  let changes = 0
  for (let i = 1; i < seen.length; i++) {
    if (seen[i]?.value === seen[i - 1]?.value) continue
    turns++
    if (seen[i]?.rec[at] !== seen[i - 1]?.rec[at]) changes++
  }
  return turns ? changes / turns : 0
}

// Something that is on or off: a single bit, or a byte that has one certain code when it is off, such as a loudness.
function switches(s: Situation, taken: ReadonlyMap<number, number>): Candidate[] {
  const { recs, span, seen, turns } = s
  const out: Candidate[] = []
  for (let at = 0; at < (seen[0]?.rec.length ?? 0); at++) {
    const bytes = new Set(seen.map((x) => x.rec[at] ?? 0))
    if (bytes.size < 2) continue
    // Whether the bits of this byte change one by one, or several at once as in a time.
    let steps = 0
    let alone = 0
    // The hours of a time can change by one bit too, but never without the minutes.
    let free = !taken.has(at)
    for (let i = 1; i < recs.length; i++) {
      const [before, now] = [recs[i - 1] ?? [], recs[i] ?? []]
      const bits = (before[at] ?? 0) ^ (now[at] ?? 0)
      if (!bits) continue
      steps++
      free ||= [...taken.keys()].every((other) => other === at || before[other] === now[other])
      if ((bits & (bits - 1)) === 0) alone++
    }
    const together = steps > 0 && alone / steps < 0.5
    if (taken.has(at) && together) continue
    // Something that is different every time isn't an option, whatever its bits do.
    if (together && recs.length > 8 && steps > 0.9 * (recs.length - 1)) continue
    // Its other bits may be settings, or it may be a code after all.
    const less = (together ? 1 : 0) + (taken.has(at) ? (free ? 0.3 : 3) : 0)
    const add = (code: (rec: number[]) => number, field: FieldFile, on: number, cost: number) => {
      const r = explain(seen, (x) => code(x.rec))
      const bits = r.bits - cost - restless(span.map(code), turns)
      if (bits <= 0 || r.shared.length || r.wrong.length > seen.length / 3) return
      const inverted = r.values.get(on) !== true
      out.push({
        place: { at, mask: Number(field.bit ?? FULL) },
        bits,
        slips: r.wrong.length,
        ...(free ? {} : { most: LIKELY }),
        found: {
          field: { ...field, ...(inverted ? { inverted: true } : {}) },
          score: 0,
          fits: seen.length - r.wrong.length,
          against: r.wrong,
          shared: [],
        },
      })
    }
    for (let mask = 1; mask < 256; mask *= 2)
      if (mask & left(taken, at)) add((rec) => ((rec[at] ?? 0) & mask ? 1 : 0), { at, bit: hex(mask) }, 1, less)
    if (taken.has(at) || (!together && bytes.size === 2)) continue
    const still = (value: boolean) => {
      const codes = new Set(seen.filter((x) => x.value === value).map((x) => x.rec[at] ?? 0))
      return codes.size === 1 ? [...codes][0] : undefined
    }
    const rest = still(false) ?? still(true)
    if (rest !== undefined) add((rec) => (rec[at] === rest ? 0 : 1), { at, not: rest }, 1, 1.5)
  }
  return out
}

const FORMS = ['h:m', 'be16', 'le16', 'number'] as const
const toClock = (f: FieldFile): Clock => ({ at: f.at, as: (f.as as Clock['as']) ?? 'number' })
const lowByte = (c: Clock) => (c.as === 'h:m' || c.as === 'be16' ? c.at + 1 : c.at)

// A time in minutes, which is its own code, so a few answers are enough.
function clocks(s: Situation, skip: (at: number) => boolean, hints: FieldFile[]): Candidate[] {
  const { recs, seen } = s
  const size = seen[0]?.rec.length ?? 0
  const out: Candidate[] = []
  for (const as of FORMS)
    for (let at = 0; at < size - (as === 'number' ? 0 : 1); at++) {
      const clock = { at, as }
      if (clockBytes(clock).some(skip)) continue
      if (as === 'h:m' && recs.filter((r) => (r[at + 1] ?? 0) > 59 && r[at + 1] !== FULL).length > recs.length / 50)
        continue
      let bits = -5 // there are a few hundred places to look at
      const right = new Set<Value>()
      const wrong: number[] = []
      for (const [i, x] of seen.entries()) {
        const before = seen[i - 1]
        const now = readClock(x.rec, clock)
        if (now !== x.value) {
          wrong.push(x.id)
          if (before?.value !== x.value) bits += log2(MISREAD)
        } else if (right.has(x.value)) bits += before?.value === x.value ? 0 : 0.5
        else {
          right.add(x.value)
          bits += log2(1 - MISREAD) + ((x.value as number) < 5 ? 1.5 : 6)
        }
      }
      // A time hardly jumps by exactly 256 minutes: then the other byte is something else.
      if (as === 'be16' || as === 'le16') {
        const [low, high] = as === 'be16' ? [at + 1, at] : [at, at + 1]
        bits -=
          3 * recs.filter((r, i) => i > 0 && r[high] !== recs[i - 1]?.[high] && r[low] === recs[i - 1]?.[low]).length
      }
      // One answer in three may be wrong: people misread, and the display lags.
      if (bits <= 0 || wrong.length > seen.length / 3) continue
      out.push({
        place: { at, mask: FULL },
        bits,
        slips: wrong.length,
        found: {
          field: as === 'number' ? { at } : { at, as },
          score: 0,
          fits: seen.length - wrong.length,
          against: wrong,
          shared: [],
        },
      })
    }
  return order(out, recs, hints)
}

// Under an hour, hours and minutes look like any other two bytes, and below 256 minutes nothing tells which of two bytes
// comes first. The time left and the length of the cycle are written the same way, though, and one of them may tell.
function order(all: Candidate[], recs: number[][], hints: FieldFile[]): Candidate[] {
  const reads = (c: Candidate) => recs.map((r) => readClock(r, toClock(c.found.field)))
  const groups = Map.groupBy(all, (c) => `${lowByte(toClock(c.found.field))} ${reads(c).join()}`)
  const forms = [...groups.values()]
    .map((g) => new Set(g.map((c) => toClock(c.found.field).as)))
    .filter((f) => f.size > 1)
  for (const group of groups.values()) {
    if (group.length < 2) continue
    // Every known model writes a time in two bytes.
    const out = (c: Candidate) => {
      const { as } = toClock(c.found.field)
      return as === 'number' || !forms.every((f) => f.has(as))
    }
    const rank = (c: Candidate) =>
      (out(c) ? 9 : 0) +
      (hints.some((h) => samePlace(h, c.found.field)) ? 0 : 4) +
      FORMS.indexOf(toClock(c.found.field).as)
    group.sort((a, b) => rank(a) - rank(b))
    for (const [i, c] of group.entries()) if (i) c.bits = out(c) ? c.bits * 0.4 : c.bits - 1.5
  }
  return all
}

const fall = (v: number[]) => {
  let n = 0
  for (let i = 1; i < v.length; i++) {
    const by = (v[i - 1] ?? 0) - (v[i] ?? 0)
    if (by > 0 && by <= 15) n++
    else if (by < 0) n -= 2
  }
  return n
}

type Times = { remaining?: FieldFile; total?: FieldFile }

/** Of the places that showed the time: the one that counts down, and the one that keeps the length of the cycle. */
export function splitTimes(clocks: Found[], heard: Heard[]): Times {
  const { remaining, total } = split(clocks, heard)
  return { ...(remaining ? { remaining } : {}), ...(total ? { total } : {}) }
}

/** `ran`: a cycle told them apart. */
function split(clocks: Found[], heard: Heard[]): Times & { ran: boolean } {
  const size = heard.at(-1)?.rec.length
  const recs = heard.filter((h) => h.rec.length === size).map((h) => h.rec)
  const top = clocks.filter((c) => toBits(c.score) >= 0.2 * toBits(clocks[0]?.score ?? 0)).map((c) => c.field)
  // The longest stretch in which a time only goes down is a cycle.
  const run = (f: FieldFile): [number, number] => {
    const v = recs.map((r) => readClock(r, toClock(f)))
    let best: [number, number] = [0, 0]
    let start = 0
    for (let i = 1; i <= v.length; i++) {
      const down =
        i < v.length && (v[i] as number) <= (v[i - 1] as number) && (v[i - 1] as number) - (v[i] as number) <= 15
      if (down) continue
      if (fall(v.slice(start, i)) > fall(v.slice(best[0], best[1]))) best = [start, i]
      start = i
    }
    // It starts with the first step down, not with what stood still before.
    while (best[0] + 1 < best[1] && v[best[0]] === v[best[0] + 1]) best[0]++
    return best
  }
  const steps = (f: FieldFile) => {
    const [a, b] = run(f)
    return fall(recs.slice(a, b).map((r) => readClock(r, toClock(f))))
  }
  const falling = top.map((f) => ({ f, n: steps(f) })).filter((x) => x.n > 1)
  const most = Math.max(0, ...falling.map((x) => x.n))
  const [lead] = top
  if (!lead) return { ran: false }
  // They are the same until a cycle runs, and in its first minutes the one that is new is the time left. Until then it is
  // the first: on every known model it comes first in the record.
  const values = (f: FieldFile) => recs.map((r) => readClock(r, toClock(f)))
  const same = values(lead)
  const parts = (f: FieldFile) => values(f).findIndex((x, i) => x !== same[i])
  const alike = top.filter((f) => (f.as ?? '') === (lead.as ?? '') && parts(f) !== 0).sort((a, b) => a.at - b.at)
  const start = Math.min(...alike.map(parts).filter((i) => i > 0))
  const fell = (f: FieldFile) => (values(f)[start] ?? 0) < (values(f)[start - 1] ?? 0)
  const remaining = falling.find((x) => x.n >= most * 0.7)?.f ?? lead
  const [from, to] = run(remaining)
  // Turning the dial can make both of them fall too.
  if (!falling.length || (alike.length > 1 && to <= start)) {
    const first = alike.find(fell) ?? alike[0]
    return { remaining: first, total: alike.find((f) => Math.abs(f.at - (first?.at ?? 0)) > 1), ran: false }
  }
  const cycle = recs.slice(from, to)
  const left = cycle.map((r) => readClock(r, toClock(remaining)))
  // The last one with another time: what was set before the start.
  const before = recs.slice(0, from).findLast((r) => readClock(r, toClock(remaining)) !== left[0]) ?? recs[0]
  // It may be set anew once the load has been weighed.
  const settled = Math.floor(cycle.length / 3)
  // It is cleared at the end, perhaps a little before the time left is.
  const steady = (f: FieldFile): number | undefined => {
    const v = cycle.map((r) => readClock(r, toClock(f))).slice(settled)
    const usual = v[Math.floor(v.length / 2)] ?? 0
    const same = v.filter((x) => x === usual).length
    return usual >= Math.max(...left.slice(settled)) && same >= 0.85 * v.length ? usual : undefined
  }
  const used = new Set(clockBytes(toClock(remaining)))
  const free = (f: FieldFile) => !clockBytes(toClock(f)).some((b) => used.has(b))
  const starts = (v: number[], usual: number | undefined) => {
    const i = v.indexOf(usual ?? -1)
    return i >= 0 && (usual ?? 0) > 5 && left[i] === usual
  }
  let total = top.find((f) => free(f) && steady(f) !== undefined)
  // Some fill it in only once they run: it is new since the start, and is the same as the time left when it gets there.
  // Later on the time left comes by any two codes that stand still.
  for (let at = 0; at < (size ?? 0) - 1 && !total && before; at++) {
    const f: FieldFile = { ...remaining, at }
    const v = cycle.map((r) => readClock(r, toClock(f)))
    if (free(f) && steady(f) !== undefined && readClock(before, toClock(f)) !== steady(f) && starts(v, steady(f)))
      total = f
  }
  return { remaining, total, ran: values(remaining).some((x, i) => total && x !== values(total)[i]) }
}

// Nothing gets more than `most`. The distances stay as they are, unless there is no telling at all.
const limit = (all: Candidate[], most: number) => {
  const best = all[0]?.bits ?? 0
  if (best <= most) return
  for (const c of all)
    c.bits = most < 1 ? (c.bits * most) / best : Math.max(c.bits - best + most, (c.bits / best) * NOTHING)
}

/** The time someone answers for: what is left, unless the setting says otherwise. */
const isLeft = (key: string) => key === 'remaining' || key === 'time'

type Question = {
  what: What
  key: string
  answers: Answer[]
  heard: Heard[]
  /** The bits that sure settings use, by byte. The rest of such a byte may hold another setting. */
  taken: ReadonlyMap<number, number>
  hints: FieldFile[]
  /** The bytes of the course, if they are known: a setting that only changed when the course did can't be told from it. */
  dial?: ReadonlySet<number>
}

/** The places that explain the answers, best first. */
export function infer({ what, key, answers, heard, taken, hints, dial }: Question): Found[] {
  const kept = answers.flatMap((a) => {
    if (what !== 'number' && what !== 'time') return [a]
    const value = Number(a.value)
    return a.value === '' || Number.isNaN(value) ? [] : [{ ...a, value }]
  })
  const { recs, seen, odd } = lineUp(kept, heard)
  const [first, last] = [seen[0], seen.at(-1)]
  if (!first || !last) return []
  const of = (rec: number[], h: FieldFile) => rec.length > h.at + (h.as && h.as !== 'number' ? 1 : 0)
  if (what !== 'time' && new Set(seen.map((s) => s.value)).size < 2)
    // One value tells nothing about the place, but a related model may have it somewhere.
    return hints
      .filter(
        (h, i) =>
          of(first.rec, h) &&
          !((taken.get(h.at) ?? 0) & Number(h.mask ?? h.bit ?? FULL)) &&
          hints.findIndex((o) => samePlace(o, h)) === i,
      )
      .slice(0, 8)
      .map((h) => {
        const code = read(first.rec, { at: h.at, mask: Number(h.mask ?? FULL) })
        const { at, as, mask, bit, not, inverted } = h
        const place = JSON.parse(JSON.stringify({ at, as, mask, bit, not, inverted })) as FieldFile
        const field = h.values ? { ...place, values: { [hex(code)]: plain(first.value) as string | number } } : place
        return { field, score: 0.01, fits: seen.length, against: odd, shared: [] }
      })

  // While someone answered for this setting. What the machine did before and after says little about it.
  const span = recs.slice(Math.max(0, first.at - 1), last.at + 1)
  const turns = seen.filter((s, i) => i > 0 && s.value !== seen[i - 1]?.value).length
  const now: Situation = { recs, span, seen, turns }
  let all =
    what === 'switch'
      ? switches(now, taken)
      : what === 'time'
        ? clocks(now, (at) => taken.has(at), hints)
        : choices(now, what, (at) => left(taken, at), key === 'course')
  if (!all.length) return []

  for (const c of all)
    if (
      hints.some((h) => samePlace(h, c.found.field)) ||
      (what === 'switch' && hints.some((h) => h.at === c.place.at && h.bit === c.found.field.bit))
    )
      c.hint = true
  let untimed = false
  if (what !== 'time') {
    const times = timeBytes(recs, first.at, last.at)
    // While nobody knows where the time is, a course can be mistaken for it.
    untimed = what === 'choice' && !taken.size && !recs[0]?.some((_, at) => times(at) === 'yes')
    if (untimed) for (const c of all) c.most = LIKELY
    // Only a dial that is turned back step by step looks like a time that runs down.
    if (key !== 'course') for (const c of all) if (times(c.place.at) === 'yes') c.most = NOTHING * 0.9
    for (const c of all)
      if (counts(recs, c.place.at, what === 'choice' ? turns : 0)) c.bits = Math.min(c.bits, NOTHING) * 0.5
      else if (uneasy(recs, c.place, turns) && (what !== 'choice' || wanders(recs, c.place.at, seen))) c.bits *= 0.4
      else if (times(c.place.at) === 'yes') c.bits *= 0.3
      else if (times(c.place.at) === 'maybe') c.bits -= 3
  }
  rank(all)
  if (untimed) {
    // Nor can anyone tell the minutes of a time that nobody has named from the course, if something else could be it too.
    const minutes = (c?: Candidate) => !!c && likeMinutes(span, c.place.at)
    if (minutes(all[0]) && all.some((c) => c.bits > LIKELY && !minutes(c))) for (const c of all) c.most = NOTHING * 0.9
  }
  if (what === 'choice' || what === 'state' || what === 'number') {
    echoes(all, recs, what)
    rank(all)
    // The course is what brings the others along.
    const cap = key === 'course' ? Number.POSITIVE_INFINITY : dragged(all, { now, what, taken, dial })
    limit(all, cap)
  }
  // On a dial with a few positions, one wrong name can make something else fit better than the course does.
  if (key === 'course' && own(seen) < 5) limit(all, LIKELY)
  limit(all, all[0]?.most ?? Number.POSITIVE_INFINITY)
  if (what === 'time' && (isLeft(key) || key === 'total')) {
    for (const c of all) c.found.score = toScore(c.bits)
    const { remaining, total, ran } = split(
      all.map((c) => c.found),
      heard,
    )
    const mine = key === 'total' ? total : remaining
    const other = key === 'total' ? remaining : total
    // Only a cycle tells them apart for certain. Without one it stays a guess.
    if (mine && other)
      for (const c of all)
        if (lowByte(toClock(c.found.field)) === lowByte(toClock(other))) c.bits = ran ? c.bits * 0.3 : c.bits - 1.5
    rank(all)
  }
  all = all.filter((c) => c.bits > 0)
  // A hint decides who is first, and doesn't make it any surer.
  for (let i = all.length - 2; i >= 0; i--) {
    const [c, next] = [all[i] as Candidate, all[i + 1] as Candidate]
    c.bits = Math.max(c.bits, next.bits)
  }
  return all.slice(0, 8).map(({ found, bits }) => ({
    ...found,
    score: toScore(bits),
    against: [...found.against, ...odd],
  }))
}

const worth = (c: Candidate) => c.bits + (c.hint ? HINT : 0)
const rank = (all: Candidate[]) =>
  all.sort((a, b) => worth(b) - worth(a) || a.place.at - b.place.at || b.place.mask - a.place.mask)

// What only repeats another place isn't a rival: a copy reads the same, and the previous state is the state, too late. Only
// the state has that: on a small dial that is turned round once, the course can be what the spin was before by chance.
function echoes(all: Candidate[], recs: number[][], what: What): void {
  const best = all.slice(0, 12)
  const kept: Candidate[] = []
  for (const c of best) {
    const late =
      what === 'state' &&
      best.some(
        (o) =>
          o !== c &&
          o.bits > c.bits * 0.5 &&
          o.place.mask === FULL &&
          follows(recs, o.place.at, c.place.at) &&
          !follows(recs, c.place.at, o.place.at),
      )
    const copy = kept.some((o) => {
      if (o.place.mask !== c.place.mask || recs.some((r) => read(r, o.place) !== read(r, c.place))) return false
      const codes = [...new Set(recs.map((r) => read(r, o.place)))].sort((x, y) => x - y)
      // Two settings can both be 1, 2, 3 on the same courses, but hardly 0x05, 0x16, 0x2E and so on.
      const wide = (codes.at(-1) ?? 0) - (codes[0] ?? 0) >= 2 * codes.length
      return codes.length >= 8 || (codes.length >= 5 && wide)
    })
    if (late || copy) c.bits *= 0.4
    else kept.push(c)
  }
}

// Courses bring their own temperature, spin and time. If the setting was never changed on its own, what is known already
// explains the answers too, and nobody can tell which of the two it was. Returns the most that can be said then.
function dragged(
  all: Candidate[],
  { now, what, taken, dial }: Pick<Question, 'what' | 'taken' | 'dial'> & { now: Situation },
): number {
  const best = all[0]
  const any = Number.POSITIVE_INFINITY
  if (!best || what === 'state') return any
  // Where this setting has only some bits of the byte of the course, the course is in the others.
  const theirs = (at: number) => (at === best.place.at && best.place.mask !== FULL ? FULL & ~best.place.mask : FULL)
  const bits = (at: number) => (dial?.has(at) ? theirs(at) : (taken.get(at) ?? 0))
  const known = choices(now, what, bits).filter((c) => c.bits > NOTHING)
  if (dial?.size) {
    const course = [...dial]
    const values = new Map<string, Value[]>()
    for (const s of now.seen) {
      const code = course.map((at) => (s.rec[at] ?? 0) & theirs(at)).join()
      const before = values.get(code)
      if (!before) values.set(code, [s.value])
      else if (before.at(-1) !== s.value) before.push(s.value)
    }
    // Once could be a wrong answer.
    const changed = [...values.values()].reduce((n, v) => n + v.length - 1, 0)
    if (changed > 1) return dial.has(best.place.at) ? LIKELY : any
    return known.some((c) => dial.has(c.place.at) && c.bits >= best.bits - 2) ? NOTHING * 0.9 : LIKELY
  }
  const rivals = known.filter((c) => c.slips - best.slips <= 1 && c.bits >= best.bits - 2)
  // Which of them the course is isn't said. The time follows the setting, and is as good even when that was changed alone.
  // Two that aren't copies of each other are the course and its time.
  const two = rivals.some((a) =>
    rivals.some((b) => now.span.some((r) => read(r, a.place) !== read(r, b.place)) && a.place.at !== b.place.at),
  )
  return two ? NOTHING * 0.9 : rivals.length ? LIKELY : any
}

/** How much the best place may be relied on. */
export function certainty(found: Found[], answers: number): Certainty {
  const [first, second] = found
  if (!first) return answers < 2 ? 'open' : 'none'
  const bits = toBits(first.score)
  // A bit more or less is often exactly one, which the way through the score mustn't decide.
  const ahead = bits - toBits(second?.score ?? 0) + 1e-6
  if (bits < NOTHING) return 'open'
  if (bits >= SURE && ahead >= CLEAR && answers > 2 && first.against.length <= first.fits / 3) return 'sure'
  return ahead >= Math.min(1, bits * 0.8) ? 'likely' : 'open'
}
