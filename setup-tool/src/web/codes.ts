// The codes of one machine, for the page: what it reports and what that means, names for codes that have none, and working
// out what no model file has. The decoding is that of the terminal's tool (src/decoding/).
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { config } from '../config.ts'
import { build, type Session } from '../decoding/build.ts'
import { added, look, named, ownFile, type Status } from '../decoding/codes.ts'
import { clockBytes } from '../decoding/find.ts'
import { Guide, PANEL_PARTS, PARTS, type Step } from '../decoding/guide.ts'
import { bytes, LiveMachine } from '../decoding/live.ts'
import { type FieldFile, knownModels, lookUp, type ModelFile, modelFile, names, whole } from '../decoding/models.ts'
import { type HomeAssistant, type Machine, Refused } from './home.ts'
import type { CodesState, DecodingState } from './state.ts'

/** As many as Home Assistant keeps. */
const KEPT = 500
const SHARED = 200
const today = () => new Date().toISOString().slice(0, 10)
const words = names()
const fileName = (model: string) => model.replace(/[^\w.-]/g, '_')

type Own = Partial<ModelFile> & Pick<ModelFile, 'fields'>

export class Codes {
  readonly id: string
  private machine: Machine
  private ha: HomeAssistant
  private show: (now: CodesState) => void
  private pace: number
  private statuses: Status[] = []
  private seen = 0
  /** The integration's file for this model or a similar one. */
  private base: { name: string; file: ModelFile; stateOnly: boolean } | undefined
  private own: Own | null = null
  private answers: ((text: string) => void) | undefined
  private asked = 0
  private result: { file?: ModelFile; fields: Record<string, FieldFile> } | undefined

  constructor(ha: HomeAssistant, machine: Machine, show: (now: CodesState) => void, pace = 1) {
    this.ha = ha
    this.machine = machine
    this.id = machine.id
    this.show = show
    this.pace = pace
  }

  private get model(): string {
    const { model } = this.machine
    if (!model) throw new Refused('Its model isn’t known yet. Turn the machine on, and try again in a minute.')
    return model
  }
  private get kept(): string {
    return join(config.capturesDir, `${fileName(this.model)}.json`)
  }
  private get session(): string {
    return join(config.capturesDir, `decode-${fileName(this.model)}.json`)
  }

  async open(): Promise<void> {
    await this.findFile()
    await this.poll()
  }

  /** What Home Assistant reads the machine with now. */
  private async findFile(): Promise<void> {
    const { model_file, own_file } = this.machine
    this.own = own_file ? await this.ownNow() : null
    const listed = knownModels().find((m) => m.models.includes(this.model))?.models[0]
    const found = modelFile((this.own ? (this.own.extends ?? listed) : model_file) ?? '')
    const similar = !this.own && !found?.file.models.includes(this.model)
    this.base = found && { ...found, stateOnly: similar && found.file.unlisted === 'state' }
  }

  private async ownNow(): Promise<Own> {
    try {
      return await this.ha.ownModel(this.model)
    } catch (e) {
      // An integration from before this page existed can't hand it over, but it came from here.
      if ((e as Refused).code === '405' && existsSync(this.kept)) return JSON.parse(readFileSync(this.kept, 'utf8'))
      if ((e as Refused).code !== '405') throw e
      throw new Refused('This version of LG Laundry can’t show your model file. Update it first.', '405')
    }
  }

  /** The file it is read with, whole. */
  private get now(): ModelFile | undefined {
    if (this.own) return whole(this.own)
    const { base } = this
    return base?.stateOnly ? { ...base.file, fields: {} } : base?.file
  }

  async poll(): Promise<void> {
    let said = await this.ha.records(this.id, this.seen)
    // Home Assistant was restarted, and counts from the beginning again.
    if (said.last < this.seen) {
      this.statuses = []
      said = await this.ha.records(this.id, 0)
    }
    this.statuses.push(...said.records.map((r) => ({ time: r.time, rec: bytes(r.data) })))
    this.statuses.splice(0, this.statuses.length - KEPT)
    this.seen = said.last
    this.tell()
  }

  private tell(): void {
    const { now, machine } = this
    this.show({
      id: this.id,
      name: machine.name,
      type: machine.type,
      model: machine.model ?? '',
      known: this.own ? 'own' : !now ? 'no' : now.models.includes(this.model) ? 'listed' : 'similar',
      like: this.base?.file.models[0] ?? '',
      heard: this.statuses.length > 0,
      // A record of another size isn't read.
      fits: !now || this.statuses.some((s) => s.rec.length === now.size),
      ...(now ? look(now, this.statuses, words) : { readings: [], unnamed: [], bytes: [] }),
      resumable: existsSync(this.session),
    })
  }

  /** Names a code, and has Home Assistant use it. */
  async name(key: string, code: string, text: string): Promise<void> {
    const { now } = this
    const field = key === 'state' ? now?.state : now?.fields[key]
    if (!now || !field?.values || !/^0x[0-9A-F]{2}$/.test(code))
      throw new Refused('This code can’t get a name.', 'input')
    let value: string | number = text.trim()
    if (Object.values(field.values).every((v) => typeof v === 'number')) {
      value = Number(value)
      if (!text.trim() || !Number.isInteger(value)) throw new Refused('Enter a whole number.', 'input')
    } else if (key === 'state') {
      if (!words.sensor.status?.state?.[value]) throw new Refused('Choose what the machine is doing.', 'input')
    } else value = lookUp(value, words.sensor[key]?.state ?? {}) ?? value
    if (value === '') throw new Refused('Enter the name from the machine’s panel.', 'input')
    await this.save(named(this.ownOrNew(), now, { [key]: { [code]: value } }))
  }

  private ownOrNew(): Own {
    if (this.own) return this.own
    if (!this.base) throw new Refused('There is no model file to add it to.', 'input')
    return ownFile(this.model, this.machine.type, this.base, today())
  }

  private async save(file: Own): Promise<void> {
    await this.ha.saveModel(file)
    mkdirSync(config.capturesDir, { recursive: true })
    writeFileSync(this.kept, `${JSON.stringify(file, null, 2)}\n`)
    this.own = file
    this.tell()
  }

  /** Home Assistant reads the machine as it did before anything was named here. */
  async forget(): Promise<void> {
    try {
      await this.ha.forgetModel(this.model)
    } catch (e) {
      if ((e as Refused).code !== '405') throw e
      throw new Refused('This version of LG Laundry can’t take your names out again. Update it first.', '405')
    }
    rmSync(this.kept, { force: true })
    const { appliances } = await this.ha.appliances()
    this.machine = appliances.find((m) => m.id === this.id) ?? this.machine
    await this.findFile()
    this.tell()
  }

  /**
   * `all`: everything, from nothing. `panel`: the courses and settings of a model whose state and times are read like
   * another one's. `more`: only settings and buttons that the file doesn't have.
   */
  async decode(
    what: DecodingState['what'],
    again: boolean,
    show: (now: DecodingState | null) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const latest = this.statuses.at(-1)
    if (!latest) throw new Refused('The machine hasn’t reported anything yet. Turn it on first.', 'silent')
    const { type: kind } = this.machine
    const size = latest.rec.length
    const known = knownModels()
    let session: Session = {
      model: this.model,
      kind,
      size,
      samples: [],
      records: [],
      cycle: [],
      states: {},
      labels: {},
      done: [],
    }
    const { now } = this
    if (what !== 'all' && now) {
      const times = [now.remaining, now.total, ...Object.values(now.fields)].filter(
        (f): f is FieldFile & { as: 'h:m' } => ['h:m', 'be16', 'le16'].includes(f?.as ?? ''),
      )
      const single = [now.state, now.remaining, now.total, ...Object.values(now.fields)].filter(
        (f): f is FieldFile => !!f && !f.mask && !f.bit,
      )
      session.taken = [...times.flatMap((f) => clockBytes({ at: f.at, as: f.as })), ...single.map((f) => f.at)]
    }
    if (what !== 'more' && again && existsSync(this.session)) {
      const old = JSON.parse(readFileSync(this.session, 'utf8')) as Session
      if (old.model === this.model && old.size === size) session = old
    }
    const keep = () => {
      if (what === 'more') return
      mkdirSync(config.capturesDir, { recursive: true })
      writeFileSync(this.session, JSON.stringify(session))
    }
    const parts = { all: PARTS(kind), panel: PANEL_PARTS(kind), more: ['more', 'options'] }[what]
    let notes: DecodingState['notes'] = []
    let had: string[] = []
    let about = ''
    const tell = (step: DecodingState['step'], result: DecodingState['result'] = null) =>
      show({ what, parts, part: guide.now, done: [...session.done], step, notes, had, result })
    const talk = {
      say: (text: string, tone?: 'good' | 'bad') => {
        if (tone) notes = [...notes, { tone, text: text.trim() }]
      },
      ask: (_: string, step: Step) =>
        new Promise<string>((done, fail) => {
          signal.throwIfAborted()
          const stop = () => fail(signal.reason)
          signal.addEventListener('abort', stop, { once: true })
          if (step.do !== 'time' && about !== `${guide.now} ${step.key}`) {
            about = `${guide.now} ${step.key}`
            had = []
          }
          const n = ++this.asked
          this.answers = (text) => {
            signal.removeEventListener('abort', stop)
            this.answers = undefined
            if (['next', 'name'].includes(step.do) && text.trim()) had = [...had, text.trim()]
            notes = []
            tell(null)
            done(text)
          }
          tell({ ...step, n })
        }),
    }
    const machine = new LiveMachine(this.ha, this.id, this.seen, latest.rec, signal, this.pace)
    const guide = new Guide(session, known, words, talk, machine, keep)
    try {
      tell(null)
      await guide.run(parts)
      const { file, fields, found, missing, unsure } = build(session, known, today())
      this.result = what === 'all' ? { ...(file ? { file } : {}), fields } : { fields }
      const needed: Record<string, string | undefined> = {
        state: words.sensor.status?.name,
        'time remaining': words.sensor.remaining?.name,
      }
      const title = (key: string) =>
        needed[key] ?? session.labels[key] ?? words.sensor[key]?.name ?? words.binary_sensor[key]?.name ?? key
      tell(null, {
        usable: what === 'all' ? !!file : found.length > 0,
        found: found.map(title),
        // In the others nothing was asked about the state and the times.
        missing: missing.filter((k) => what === 'all' || !['state', 'time remaining'].includes(k)).map(title),
        unsure: unsure.length > 0,
        kept: what === 'all' && !file,
      })
    } finally {
      this.answers = undefined
    }
  }

  answer(n: number, text: string): void {
    // A click that comes late would answer the next question.
    if (n === this.asked) this.answers?.(text)
  }

  /** What was worked out goes to Home Assistant. */
  async use(): Promise<void> {
    const { result } = this
    if (!result) throw new Refused('There is nothing to use yet.', 'input')
    if (result.file) await this.save(result.file)
    else {
      const own = this.ownOrNew()
      await this.save({ ...own, fields: { ...own.fields, ...result.fields } })
    }
    this.result = undefined
  }

  /** What helps to add this model to the project. Nothing in it says whose machine it is. */
  share(homeAssistant: string): { name: string; text: string } {
    const { now, base, machine } = this
    const file = {
      about: 'What a machine reports, from Laundry Setup. It has no ids, addresses or names of people or networks.',
      model: this.model,
      kind: machine.type,
      read_with: this.own ? 'own file' : (now?.models[0] ?? null),
      home_assistant: homeAssistant,
      names: now && this.own ? added(now, base?.stateOnly ? { ...base.file, fields: {} } : base?.file) : [],
      without_a_name: now
        ? look(now, this.statuses, words).unnamed.map(({ key, code }) => ({ setting: key, code }))
        : [],
      model_file: this.own,
      records: this.statuses
        .slice(-SHARED)
        .map(({ time, rec }) => ({ time: time.slice(0, 19), data: Buffer.from(rec).toString('hex') })),
    }
    return { name: `${fileName(this.model)}-codes.json`, text: `${JSON.stringify(file, null, 2)}\n` }
  }
}
