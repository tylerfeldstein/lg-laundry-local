// The codes of one machine, for the page: what it reports, what someone says about that, and the model file that follows. All of
// it is kept on this computer at every change, and goes to Home Assistant by itself. The thinking is in ../decoding/workbench.ts.
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeSync,
} from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { config } from '../config.ts'
import { type Own, saysNothing } from '../decoding/codes.ts'
import { contribution, type Offer, offer, problems, pullRequest, report } from '../decoding/contribute.ts'
import { minutes } from '../decoding/guide.ts'
import { bytes } from '../decoding/live.ts'
import type { FieldFile } from '../decoding/models.ts'
import { knownModels, lookUp, modelFile, names } from '../decoding/models.ts'
import type { Answer, Heard, Trouble, Value, View, What } from '../decoding/types.ts'
import { type Base, fromSession, type RecordPlace, restore, type Stored, Workbench } from '../decoding/workbench.ts'
import { event } from '../transcript.ts'
import { type HomeAssistant, type Machine, type Message, type Records, Refused } from './home.ts'
import type { CodesState } from './state.ts'

/** Changes that come together go to Home Assistant as one. */
const SAVE = 1500
const RETRY = [3000, 10_000, 30_000, 60_000]
/** The machine tells a moment after the dial was turned. A status that is older than this is one that it rests at. */
const REST = 1200
/** One turn of the dial may come as several statuses. */
const TOGETHER = 400
/** Home Assistant isn't there at the moment, or not all of it yet, or someone has to sign in again. */
const AWAY = ['unreachable', 'timeout', 'signed-out', '404', '502', '503', '504']
/** Most machines report when they are asked, which Home Assistant does at most every 2 seconds. */
const PATIENCE = 5000
/** One that says nothing for so long, although it is asked, only reports when something changes. */
const ONLY_CHANGES = 7000
/** Messages that nobody knows are only looked at when no status comes. */
const NO_STATUS = 15_000
const CLOSING = 4000

const today = () => new Date().toISOString().slice(0, 10)
const words = names()
const fileName = (model: string) => model.replace(/[^\w.-]/g, '_')
const codeOf = (e: unknown) => (e as Refused).code ?? ''
/** Reading all of the files takes a while, and they stay as they are while this runs. */
const once = <T>(read: (id: string) => T) => {
  const had = new Map<string, T>()
  return (id: string): T => {
    if (!had.has(id)) had.set(id, read(id))
    return had.get(id) as T
  }
}
const all = once(knownModels)
const known = () => all('')
/** The integration's file for a model, by the name that Home Assistant calls it. */
const fileOf = once((id) => modelFile(id))
const listedAs = (model: string | null) => known().find((m) => m.models.includes(model ?? ''))?.models[0]
const inApp = (model: string) => !!fileOf(model) || !!listedAs(model)

const UNKNOWN_MODEL: Trouble = {
  kind: 'old',
  text: 'This setup knows the model of this machine, but the LG Laundry in Home Assistant doesn’t. Update LG Laundry there. What you enter here is kept on this computer, and goes to Home Assistant by itself after that.',
}
const NEWER: Trouble = {
  kind: 'app-old',
  text: 'LG Laundry in Home Assistant has a model file for this machine that this setup doesn’t have, because this setup is older. Get its latest version, and then open this page again. Until then nothing here goes to Home Assistant, so that nothing is lost there.',
}
const BUILT_IN: Trouble = {
  kind: 'listed',
  text: 'LG Laundry has a file for this model now. Home Assistant still reads the machine with yours, which was made before that and has the settings of a similar machine. With the new file, the names, checks and places that you gave stay.',
}
const GONE: Trouble = {
  kind: 'gone',
  text: 'The model file that was made here isn’t in Home Assistant any more. What you entered is still kept on this computer. If you want it in Home Assistant again, put it back. If not, use “Start over” below.',
}
const unusable = (why: string): Trouble => ({
  kind: 'file',
  text: `Home Assistant doesn’t use your own model file for this machine: ${why}. You can correct it in the folder lg_laundry_models. If you replace it with what is on this page, LG Laundry keeps it next to the new one, with .old at the end of its name. Until then nothing here goes to Home Assistant.`,
})

/** When a status came to Home Assistant, and when the machine said the last time that it is still so, by this computer's clock. */
type Came = { came: number; until: number }

/** All of the new text, or all of the old one, even if the computer goes off in the middle. */
function write(file: string, text: string): void {
  mkdirSync(config.capturesDir, { recursive: true })
  const half = `${file}.${process.pid}.tmp`
  const handle = openSync(half, 'w')
  try {
    writeSync(handle, text)
    fsyncSync(handle)
  } finally {
    closeSync(handle)
  }
  renameSync(half, file)
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}

/** `whole`: the address has the text in it. */
export type Shared = {
  name: string
  text: string
  url: string
  whole: boolean
  problems: string[]
  unfinished: boolean
}

export class Codes {
  readonly id: string
  private machine: Machine
  private ha: HomeAssistant
  private show: (now: CodesState) => void
  private pace: number
  private bench: Workbench
  /** Where all of it is kept. Empty until the model is known. */
  private file = ''
  private seen = 0
  private opened = Date.now()
  private changed = 0
  /** Of every status that was heard, by its time. */
  private came = new Map<string, Came>()
  /** When the machine reported something the last time, even if it was the same again. */
  private spoke = 0
  /** It says by itself when something changes. */
  private pushes = false
  private polling: Promise<void> | undefined
  /** Home Assistant didn't answer the last time. */
  private away = false
  private trouble: Trouble | null = null
  /** Something about the user's file in Home Assistant that they have to decide or do first, so nothing takes its place. */
  private asks: Trouble | null = null
  /** The file that was made here and isn't there any more, so that it is asked about again when nobody answers. */
  private gone: Own | undefined
  /** They said that the one that is there may go. */
  private replacing = false
  /** The user's file is made from one that this setup doesn't have. */
  private strange = false
  /** There is a file for this model now, and the user's is made from that of a similar one. */
  private outdated = false
  /** Goes up when everything is deleted. */
  private round = 0
  private timer: NodeJS.Timeout | undefined
  private saving: Promise<void> | undefined
  private failures = 0
  private closed = false

  /** `pace`: 1, or less for the tests, whose machine answers at once. */
  constructor(ha: HomeAssistant, machine: Machine, show: (now: CodesState) => void, pace = 1) {
    this.ha = ha
    this.machine = machine
    this.id = machine.id
    this.show = show
    this.pace = pace
    this.bench = this.workbench(null, null, null)
  }

  private workbench(base: Base | null, own: Own | null, kept: Stored | null): Workbench {
    const { model, type: kind } = this.machine
    return new Workbench({ model: model ?? '', kind, base, own, known: known(), names: words, kept })
  }

  async open(): Promise<void> {
    if (this.machine.model) await this.begin()
    await this.poll()
  }

  /** Once the model is known: with all that is known about it, here and in Home Assistant. */
  private async begin(): Promise<void> {
    const { own_file, file_problem } = this.machine
    const own = own_file || file_problem ? await this.ownNow() : null
    const kept = this.kept()
    this.strange = !!own?.extends && !fileOf(own.extends)
    const listed = this.base(null)
    this.outdated =
      !!own &&
      !!listed?.file.models.includes(this.machine.model ?? '') &&
      (own.extends ? own.extends !== listed.name : /Laundry Setup/.test(own.source ?? ''))
    this.bench = this.workbench(this.base(own), own, kept)
    if (file_problem && !own_file) this.asks ??= unusable(file_problem.replace(/[.\s]+$/, ''))
    // If it was changed there, or from another computer, that counts, and the workbench has seen to it.
    if (kept?.sent && !own && !this.asks && !this.bench.expected && this.bench.pending('')) {
      this.asks = GONE
      this.gone = kept.sent
    }
    if (kept) this.keep()
    // What didn't reach Home Assistant the last time does now.
    this.schedule()
  }

  /** The integration's file for this model or for a similar one. */
  private base(own: Own | null): Base | null {
    const { model, model_file } = this.machine
    const listed = listedAs(model)
    const found = fileOf((own ? (own.extends ?? listed) : (listed ?? model_file)) ?? '')
    if (!found) return null
    const similar = !found.file.models.includes(model ?? '')
    return { ...found, stateOnly: similar && found.file.unlisted === 'state' }
  }

  /** Why nothing may go to Home Assistant now. It isn't tried before that is over. */
  private get stuck(): Trouble | null {
    const { model, model_file, listed, own_file } = this.machine
    if (!model) return null
    if (this.asks) return this.asks
    if (own_file) return this.strange ? NEWER : null
    if ((listed && !inApp(model)) || (model_file && !inApp(model_file))) return NEWER
    // It also isn't listed if the machine's status has another length than the file is for.
    return !listed && inApp(model) && this.bench.fits ? UNKNOWN_MODEL : null
  }

  private get copy(): string {
    return join(config.capturesDir, `${fileName(this.machine.model ?? '')}.json`)
  }

  private async ownNow(): Promise<Own | null> {
    try {
      const own = await this.ha.ownModel(this.machine.model ?? '')
      return own && { ...own, models: own.models ?? [this.machine.model ?? ''] }
    } catch (e) {
      if (codeOf(e) === '404') return null
      if (codeOf(e) !== '405') throw e
      // An older integration can't hand it over, but it may have come from here.
      const mine = readJson(this.copy) as Own | undefined
      if (mine?.models?.includes(this.machine.model ?? '') && mine.fields) return mine
      this.asks = {
        kind: 'old',
        text: 'This version of LG Laundry can’t show the model file that you have in Home Assistant, so nothing here replaces it. Update LG Laundry, and then open this page again.',
      }
      return null
    }
  }

  // ---- Kept on this computer

  private kept(): Stored | null {
    const model = this.machine.model ?? ''
    this.file = join(config.capturesDir, `codes-${fileName(model)}.json`)
    if (existsSync(this.file)) {
      const kept = restore(readJson(this.file), model)
      if (kept) return kept
      // Broken, or from a later version. Someone may still want it.
      const aside = this.file.replace(/\.json$/, `-unreadable-${Date.now()}.json`)
      try {
        renameSync(this.file, aside)
      } catch {
        this.file = aside.replace('-unreadable-', '-new-')
      }
      event('WARNING', 'codes_unreadable', 'What was kept about this model can’t be read, and was put aside', { model })
      return null
    }
    // Answers from before this page existed.
    const session = join(config.capturesDir, `decode-${fileName(model)}.json`)
    if (!existsSync(session)) return null
    return fromSession(readJson(session), model, statSync(session).mtime.toISOString())
  }

  private keep(): void {
    if (!this.file) return
    try {
      write(this.file, `${JSON.stringify({ ...this.bench.keep(), ...(this.gone && { sent: this.gone }) })}\n`)
      if (this.trouble?.kind === 'disk') this.trouble = null
    } catch (e) {
      this.trouble = {
        kind: 'disk',
        text: `This can’t be kept on this computer (${(e as Error).message}), so it’s lost when you end the setup, except for what Home Assistant has.`,
      }
    }
  }

  // ---- What the machine reports

  /** Several who ask at the same time get the same answer. */
  poll(fresh = false): Promise<void> {
    this.polling ??= this.look(fresh).finally(() => {
      this.polling = undefined
    })
    return this.polling
  }

  /** Something was entered, and what the machine says to this belongs to it. */
  ask(): void {
    void this.poll(true).catch(() => {})
  }

  private async look(fresh = false): Promise<void> {
    let said: Records
    try {
      said = await this.ha.records(this.id, this.seen, fresh)
      // Home Assistant was restarted, and counts from the beginning again.
      if (said.last < this.seen) said = await this.ha.records(this.id, 0)
    } catch (e) {
      this.away = true
      this.trouble ??= { kind: 'offline', text: this.why(e) }
      this.tell()
      throw e
    }
    if (this.closed) return
    const before = JSON.stringify(this.bench.view().changes[0])
    this.seen = said.last
    this.pushes = said.pushes ?? false
    await this.learn(said)
    const heard = this.heard(said)
    this.when(said, heard)
    this.bench.hear(heard)
    if (JSON.stringify(this.bench.view().changes[0]) !== before) this.changed = Date.now()
    if (this.trouble?.kind === 'offline' && !this.bench.pending('')) this.trouble = null
    if (this.away) {
      this.away = false
      if (this.trouble?.kind === 'offline') this.trouble = null
      this.schedule()
    }
    // What follows from the answers may be something else now. One that is on its way isn't put off by that, and one that
    // was refused would be refused again.
    if (!this.timer && !this.saving && !['refused', 'old'].includes(this.trouble?.kind ?? '')) this.schedule()
    this.tell()
  }

  /** Notes when each of these came. Home Assistant's clock may be another one, so that is worked out from the age. */
  private when(said: Records, heard: Heard[]): void {
    const learned = Date.now()
    const age = said.age ?? (said.records.length ? undefined : said.messages?.[0]?.age)
    if (typeof age === 'number') this.spoke = Math.max(this.spoke, learned - age * 1000)
    const last = heard.at(-1)
    if (!last) {
      const still = this.came.get(this.bench.records.at(-1)?.time ?? '')
      if (still) still.until = this.spoke
      return
    }
    if (age === undefined || age === null) this.spoke = learned
    for (const { time } of heard) {
      if (this.came.has(time)) continue
      const before = Date.parse(last.time) - Date.parse(time)
      const came = this.spoke - Math.max(0, before || 0)
      this.came.set(time, { came, until: time === last.time ? this.spoke : came })
    }
    for (const time of [...this.came.keys()].slice(0, -1000)) this.came.delete(time)
  }

  /** Home Assistant learns what the machine is from the machine, perhaps only after this page was opened. */
  private async learn(said: Partial<Records>): Promise<void> {
    const before = this.machine
    const now = Object.fromEntries(
      (['model', 'model_file', 'listed', 'own_file', 'file_problem', 'connected'] as const)
        .filter((key) => said[key] !== undefined)
        .map((key) => [key, said[key]]),
    )
    this.machine = { ...before, ...now, model: before.model ?? said.model ?? null }
    // Someone corrected the file that couldn't be used, or put the one back that was gone.
    const isBack =
      ['file', 'gone'].includes(this.asks?.kind ?? '') && this.machine.own_file && !this.machine.file_problem
    if (isBack) {
      this.asks = null
      this.gone = undefined
    }
    if (isBack || (!before.model && this.machine.model)) {
      const heard = this.bench.records
      await this.begin()
      this.bench.hear(heard)
    } else if (this.machine.model && !this.machine.own_file && !this.bench.isOwn)
      if (this.machine.model_file && this.machine.model_file !== before.model_file) this.bench.use(this.base(null))
  }

  /** The records, or if there are none, the part of a message that may have the status in it. */
  private heard(said: Records): Heard[] {
    const place = this.bench.located
    if (said.records.length) {
      const heard = said.records.map((r) => ({ time: r.time, rec: bytes(r.data) }))
      if (place && heard.every((h) => h.rec.length !== place.size)) this.bench.locate(null)
      return heard
    }
    const likely = said.messages?.[0]
    if (!likely?.record || !this.unknown(likely)) return []
    // Once someone has said something about one form of message, it stays with that one.
    const chosen: RecordPlace = place && this.bench.view().answers.length ? place : likely.record
    if (JSON.stringify(chosen) !== JSON.stringify(place)) this.bench.locate(chosen)
    return (said.frames ?? [])
      .filter((f) => f.starts === chosen.starts && f.body.length / 2 === (chosen.length ?? f.body.length / 2))
      .map((f) => ({ time: f.time, rec: bytes(f.body).slice(chosen.at, chosen.at + chosen.size) }))
  }

  /** Whether it is worth looking at: a machine that is off sends other messages too. */
  private unknown(m: Message): boolean {
    if (this.bench.located) return true
    const { model_file, listed } = this.machine
    const waited = Date.now() - this.opened >= NO_STATUS * this.pace
    return waited && !listed && !model_file && m.different > 2 && m.length >= 20
  }

  /**
   * The status that an answer is about. `shown`: the time of the one that the page had when the answer was given at `clicked`.
   * Without it, that is what the machine reports once nothing changes any more.
   */
  private async statusOf(
    key: string,
    value: Value,
    shown: string | undefined,
    clicked: number,
  ): Promise<Heard | undefined> {
    const wait = (ms: number) => ms * this.pace
    // One that never answers says so when something changes, or nothing would be known about it.
    const pushes = clicked - Math.max(this.spoke, this.opened) > wait(ONLY_CHANGES)
    for (;;) {
      await this.polling?.catch(() => {})
      try {
        // Asked again, if what it said was on its way already.
        await this.poll(true)
      } catch (e) {
        throw new Refused(`${this.why(e)} Say it again when it’s back.`, 'offline')
      }
      if (this.machine.connected === false)
        throw new Refused(
          'The machine isn’t connected to Home Assistant now, so what it shows can’t be compared with what it reports. Turn it on, and try again in a minute.',
          'silent',
        )
      const now = Date.now()
      const silent = Math.min(now - this.spoke, now - this.opened) > wait(ONLY_CHANGES)
      const over = now - clicked > wait(silent ? REST : PATIENCE)
      const said = this.spoke > clicked
      const view = this.bench.view()
      if (!shown) {
        if (over || (said && now - this.changed >= wait(REST))) return undefined
      } else {
        const about = this.about({ key, value, shown, clicked, view, pushes: pushes || this.pushes }, said, over)
        if (about) return about
      }
      await sleep(wait(200))
    }
  }

  /** What the machine rested at, one after the other. Bytes that go on by themselves don't make another one. */
  private rests(view: View, size: number): { first: number; until: number; last: Heard; times: Set<string> }[] {
    const real = new Set(view.changes.flatMap((c) => c.bytes.map((b) => b.at)))
    const ignored = [this.base(null)?.file.ignore, this.bench.keep().own?.ignore]
    const out: ReturnType<Codes['rests']> = []
    for (const h of this.bench.records) {
      if (h.rec.length !== size || ignored.some((i) => saysNothing(i, h.rec))) continue
      const { came, until } = this.came.get(h.time) ?? { came: 0, until: 0 }
      const before = out.at(-1)
      if (before && [...real].every((at) => before.last.rec[at] === h.rec[at])) {
        before.last = h
        before.times.add(h.time)
        before.until = Math.max(before.until, until)
        continue
      }
      out.push({ first: came, until, last: h, times: new Set([h.time]) })
    }
    return out
  }

  /**
   * People type a name and then turn the dial, or save one and turn the dial right after it. A machine that `pushes` says so at
   * once. Every other one only when it is asked, which Home Assistant does when the answer comes, so what it says then is what
   * the person sees. undefined: only what it says next can tell. `said`: it has said something since. `over`: it won't.
   */
  private about(
    o: { key: string; value: Value; shown: string; clicked: number; view: View; pushes: boolean },
    said: boolean,
    over: boolean,
  ): Heard | undefined {
    const wait = (ms: number) => ms * this.pace
    const now = Date.now()
    const inFront = this.bench.records.findLast((h) => h.time === o.shown)
    const rests = inFront ? this.rests(o.view, inFront.rec.length) : []
    const at = rests.findIndex((r) => r.times.has(o.shown))
    const here = rests[at]
    if (!inFront || !here) throw this.unclear()
    const next = rests.slice(at + 1)
    const [first] = next
    if (!first) return said || over ? inFront : undefined
    /** With what comes along with it, such as the time of the new course. What comes later may be the next course already. */
    const settled = (i: number): Heard | undefined => {
      const since = next[i]?.first ?? 0
      if (!over && now - since < wait(TOGETHER)) return undefined
      return next.findLast((r) => r.first - since < wait(TOGETHER))?.last
    }
    if (here.until > o.clicked) return inFront
    const before = next.findLastIndex((r) => r.first <= o.clicked)
    if (before >= 0) return settled(before)
    if (o.pushes) {
      if (here.first <= Math.min(o.clicked, first.first) - wait(REST)) return inFront
      throw this.unclear()
    }
    // The dial was turned before, and the page didn't know yet. That is only certain if the one it had has its name already.
    if (this.isAnswered(o, inFront)) return settled(0)
    throw this.unclear()
  }

  private unclear = () =>
    new Refused(
      'The machine changed at the moment when you saved this, so it isn’t clear what it belongs to, and nothing was saved. Look at the machine, and enter it again.',
      'changed',
    )

  /** Whether someone has given this setting another name or value at this status. */
  private isAnswered({ key, value, view }: { key: string; value: Value; view: View }, { rec }: Heard): boolean {
    const setting = view.settings.find((s) => s.key === key)
    const typed = typeof value === 'string' ? value.trim() : value
    const labels = words.sensor[key === 'state' ? 'status' : key]?.state ?? {}
    const meant =
      typeof typed !== 'string'
        ? typed
        : setting?.what === 'time'
          ? minutes(typed)
          : setting?.what === 'number'
            ? Number(typed)
            : (lookUp(typed, labels) ?? typed)
    const found = setting && ['sure', 'likely'].includes(setting.certainty) && setting.bytes.length > 0
    const bytes = found ? setting.bytes : [...new Set(view.changes.flatMap((c) => c.bytes.map((b) => b.at)))]
    const alike = (a: Answer) => a.rec.length === rec.length && bytes.every((at) => a.rec[at] === rec[at])
    if (this.bench.keep().answers.some((a) => a.key === key && a.value !== meant && alike(a))) return true
    // "That's right" is an answer too.
    const [byte, more] = found ? setting.bytes : []
    return (
      byte !== undefined &&
      more === undefined &&
      !!setting?.codes.some((c) => c.checked === 'yes' && c.value !== meant && Number(c.code) === rec[byte])
    )
  }

  private why = (e: unknown) =>
    codeOf(e) === 'signed-out' ? (e as Error).message : 'Home Assistant doesn’t answer at the moment.'

  // ---- What someone says

  private change<T>(what: (bench: Workbench) => T): T {
    if (!this.machine.model)
      throw new Refused('Its model isn’t known yet. Turn the machine on, and try again in a minute.', 'input')
    let result: T
    try {
      result = what(this.bench)
    } catch (e) {
      // The workbench says what is wrong with the input. Anything else is a mistake of ours.
      if (!(e instanceof Error) || e.constructor !== Error) throw e
      throw new Refused(e.message, 'input')
    }
    this.failures = 0
    if (this.trouble?.kind === 'refused') this.trouble = null
    this.keep()
    this.schedule()
    this.tell()
    return result
  }

  /** `shown`: the time of the status that the page had when it was entered, at `clicked`. */
  async answer(key: string, value: Value, shown?: string, clicked = Date.now()): Promise<void> {
    const about = await this.statusOf(key, value, shown, clicked)
    this.change((b) => b.answer(key, value, about))
  }
  correct = (id: number, value: Value) => this.change((b) => b.correct(id, value))
  remove = (id: number) => this.change((b) => b.remove(id))
  add = (name: string, what: What) => this.change((b) => b.add(name, what))
  drop = (key: string) => this.change((b) => b.drop(key))
  place = (key: string, field: FieldFile | null) => this.change((b) => b.place(key, field))
  rename = (key: string, code: string, value: Value | null) => this.change((b) => b.rename(key, code, value))
  /** `value`: the name that the page showed for it. */
  check = (key: string, code: string, right: boolean, value?: Value) =>
    this.change((b) => b.check(key, code, right, value))
  skip = (task: string, on: boolean) => this.change((b) => b.skip(task, on))
  undo = () => this.change((b) => b.undo())

  /** The user says that their file in Home Assistant can go. */
  async takeOver(): Promise<void> {
    await this.polling?.catch(() => {})
    const had = this.asks?.kind
    if (had !== 'file' && had !== 'gone') throw new Refused('There is no file to replace any more.', 'input')
    try {
      await this.poll()
    } catch (e) {
      throw new Refused(this.why(e), 'offline')
    }
    // It is asked about no more if it was corrected or put back since.
    if (!this.asks) throw new Refused('Home Assistant can use your file again, so nothing was replaced.', 'input')
    this.replacing = had === 'file'
    this.asks = null
    this.gone = undefined
    this.keep()
    this.schedule()
    this.tell()
  }

  /** The model is built in now, and counts instead of the similar one that the user's file is made from. */
  useListed(): void {
    const base = this.base(null)
    if (!this.outdated || !base) throw new Refused('The machine is read with the new file already.', 'input')
    this.outdated = false
    // biome-ignore lint/correctness/useHookAtTopLevel: not a hook, although it is called like one
    this.change((b) => b.useListed(base))
  }

  // ---- To Home Assistant

  private schedule(wait = SAVE): void {
    this.unschedule()
    const next = this.closed || this.stuck ? undefined : this.bench.pending('')
    // The page asks whether the file for this model may count, so the user's stays until then.
    if (!next || (this.outdated && !next.file)) return
    this.timer = setTimeout(() => void this.save(), wait * this.pace)
  }
  private unschedule(): void {
    clearTimeout(this.timer)
    this.timer = undefined
  }

  private save(): Promise<void> {
    this.unschedule()
    this.saving ??= this.give().finally(() => {
      this.saving = undefined
    })
    return this.saving
  }

  private async give(): Promise<void> {
    const next = this.stuck ? undefined : this.bench.pending(today())
    if (!next || !this.machine.model || (this.outdated && !next.file)) return
    // It may get there without anyone here learning about it.
    this.bench.sending = next.file
    this.keep()
    try {
      if (next.file) await this.ha.saveModel(next.file, this.replacing)
      else {
        await this.canReadAlone()
        await this.takeOut()
      }
    } catch (e) {
      const code = codeOf(e)
      // The same file would be refused again, so only the next change tries it again.
      if (!AWAY.includes(code)) {
        this.bench.sending = undefined
        this.keep()
        this.trouble =
          code === '405'
            ? { kind: 'old', text: 'This version of LG Laundry can’t take your model file out again. Update it first.' }
            : /isn['’]t one of the integration['’]s model files/.test((e as Error).message)
              ? UNKNOWN_MODEL
              : { kind: 'refused', text: `Home Assistant doesn’t take what is on this page: ${(e as Error).message}` }
      } else {
        this.trouble = {
          kind: 'offline',
          text: `${this.why(e)} What you entered is kept on this computer, and goes there by itself later.`,
        }
        this.schedule(RETRY[Math.min(this.failures++, RETRY.length - 1)])
      }
      return this.tell()
    }
    this.failures = 0
    this.trouble = null
    this.replacing = false
    this.bench.has(next.file)
    this.keep()
    this.machine = next.file ? { ...this.machine, own_file: true, file_problem: null } : await this.withoutOwn()
    this.keepCopy(next.file)
    // Something may have been said meanwhile.
    this.schedule()
    this.tell()
  }

  /** Without the user's file, the one for this model has to be there, or nothing reads the machine. An older version refuses this. */
  private async canReadAlone(): Promise<void> {
    const base = this.base(null)
    const { model } = this.machine
    const { sent } = this.bench.keep()
    if (!model || !base?.file.models.includes(model) || sent?.extends === base.name) return
    await this.ha.saveModel({ models: [model], extends: base.name, fields: {} })
  }

  /** The machine, as Home Assistant reads it once the user's file is gone. */
  private async withoutOwn(): Promise<Machine> {
    const { appliances } = await this.ha.appliances().catch(() => ({ appliances: [] as Machine[] }))
    const now = appliances.find((m) => m.id === this.id)
    const { model } = this.machine
    return { ...(now ?? { ...this.machine, listed: !!model && inApp(model), model_file: null }), own_file: false }
  }

  private async takeOut(): Promise<void> {
    try {
      await this.ha.forgetModel(this.machine.model ?? '')
    } catch (e) {
      if (codeOf(e) !== '404') throw e
      // There is none any more, or Home Assistant is starting and LG Laundry isn't there yet. Then this fails too.
      await this.ha.records(this.id, this.seen)
    }
  }

  /** For an integration that can't hand it over. */
  private keepCopy(own: Own | null): void {
    try {
      if (own) write(this.copy, `${JSON.stringify(own, null, 2)}\n`)
      else rmSync(this.copy, { force: true })
    } catch {} // keep() has said so
  }

  /** Home Assistant reads the machine as it did before anything was said here. */
  async forget(): Promise<void> {
    this.unschedule()
    await this.saving
    // A file that Home Assistant can't use wasn't made here.
    const theirs = ['file', 'gone'].includes(this.asks?.kind ?? '') && !this.machine.own_file
    if (!theirs && (this.bench.isOwn || this.asks)) {
      try {
        await this.takeOut()
      } catch (e) {
        this.schedule()
        if (codeOf(e) !== '405') throw e
        throw new Refused('This version of LG Laundry can’t take your names out again. Update it first.', '405')
      }
    }
    this.asks = this.trouble = null
    this.gone = undefined
    this.replacing = false
    this.strange = this.outdated = false
    this.bench.has(null)
    this.bench.forget()
    this.keep()
    this.keepCopy(null)
    this.machine = await this.withoutOwn()
    if (theirs && this.machine.file_problem) this.asks = unusable(this.machine.file_problem.replace(/[.\s]+$/, ''))
    this.bench.use(this.base(null))
    this.round++
    this.tell()
  }

  /** What hasn't reached Home Assistant gets there now, unless that takes too long. It is kept here either way. */
  async close(): Promise<void> {
    this.unschedule()
    this.closed = true
    const all = async () => {
      await this.saving
      if (this.trouble?.kind !== 'refused') await this.save()
    }
    await Promise.race([all(), sleep(CLOSING, undefined, { ref: false })])
  }

  // ---- For the page

  private tell(): void {
    if (this.closed) return
    const { machine, bench, stuck } = this
    const view = bench.view()
    const base = this.base(null)
    const listed = base ? base.file.models.includes(machine.model ?? '') : machine.listed && !machine.own_file
    const trouble = this.trouble?.kind === 'disk' ? this.trouble : (stuck ?? this.trouble)
    this.show({
      id: this.id,
      name: machine.name,
      type: machine.type,
      model: machine.model ?? '',
      known: bench.isOwn || this.asks ? 'own' : listed ? 'listed' : base ? 'similar' : 'no',
      like: base?.file.models[0] ?? '',
      heard: view.bytes.length > 0,
      fits: bench.fits,
      view,
      offer: this.offer(view),
      trouble: trouble ?? (this.outdated ? BUILT_IN : null),
      round: this.round,
    })
  }

  private offer(view: View): Offer {
    const now = offer(view)
    // The project has a file for it, which isn't what is on the page.
    if (this.stuck?.kind === 'app-old')
      return {
        ...now,
        ready: false,
        missing: ['LG Laundry has a file for this model already. Update this setup first.'],
      }
    if (this.outdated)
      return { ...now, ready: false, missing: ['LG Laundry has a file for this model already. Use that one first.'] }
    return now
  }

  /**
   * The file to offer to the project. `label`: the model on the machine's sticker. `secret`: what may not be in it. Nothing is
   * sent from here. `unfinished`: there can't be a file, and this is what someone else needs to go on with it, for an issue.
   */
  share(label: string, secret: string[] = []): Shared {
    const { bench } = this
    const { model, type: kind } = this.machine
    const file = bench.file()
    const { answers } = bench.keep()
    if (!model || (!file && !answers.length))
      throw new Refused(
        'There isn’t enough for a file yet. Say what the machine is doing and what time it shows.',
        'input',
      )
    const [view, heard] = [bench.view(), bench.records]
    const about = { label, view, heard, model, secret: [this.id, this.machine.name, ...secret] }
    if (!file) {
      const made = report({ ...about, kind, answers })
      // The records are bytes, in which anything could look like something else. The rest is typed, as in a model file.
      const { records: _, ...typed } = JSON.parse(made.text)
      const wrong = problems(JSON.stringify({ ...typed, fields: {} }))
      return { ...made, url: '', whole: false, problems: wrong, unfinished: true }
    }
    const made = contribution({ ...about, file, own: bench.ownFile(today()) })
    return { ...made, ...pullRequest(made.name, made.text), problems: problems(made.text), unfinished: false }
  }
}
