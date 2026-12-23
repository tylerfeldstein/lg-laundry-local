// The decoding tool: makes a model file for a washer or dryer the integration doesn't know, by asking someone at the
// machine to change one thing at a time. ../docs/other-models.md has the steps.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { config } from './config.ts'
import { build, type Session } from './decoding/build.ts'
import { Guide, type Machine } from './decoding/guide.ts'
import { type About, type Home, homeAssistant } from './decoding/home.ts'
import { knownModels, names } from './decoding/models.ts'
import { prompt } from './prompt.ts'
import { about, addPrivate, addSecret, note, startTranscript } from './transcript.ts'

const usage = `Usage: node src/decode.ts [options]

Works out what a washer's or dryer's status bytes mean, and makes a model file of it for Home Assistant's lg_laundry. Use it
at the machine: it says what to press, and never starts, stops or changes anything itself.

  --url <address>  Home Assistant, for example http://homeassistant.local:8123 (otherwise asked for)
  --fresh          start over instead of going on where the last run stopped
  -h, --help       this text

Environment: HA_TOKEN, a long-lived access token of an administrator (otherwise asked for, and not shown).`

const POLL = 1000
const bytes = (data: string) => [...Buffer.from(data, 'hex')]

// The appliance through Home Assistant, which keeps its latest 500 different records.
export class LiveMachine implements Machine {
  private home: Home
  private id: string
  private seen: number
  private latest: number[]
  private pending: { rec: number[]; time: string }[] = []

  constructor(home: Home, id: string, seen: number, latest: number[]) {
    this.home = home
    this.id = id
    this.seen = seen
    this.latest = latest
  }

  private async look(): Promise<{ age: number; fresh: boolean }> {
    for (let failures = 0; ; failures++) {
      try {
        let { age, records, last: newest } = await this.home.records(this.id, this.seen)
        if (newest < this.seen) records = (await this.home.records(this.id, 0)).records // Home Assistant was restarted
        for (const r of records) this.pending.push({ rec: bytes(r.data), time: r.time })
        const last = records.at(-1)
        if (last) {
          this.seen = last.number
          this.latest = bytes(last.data)
        }
        return { age: age ?? Number.POSITIVE_INFINITY, fresh: records.length > 0 }
      } catch (e) {
        // Home Assistant may restart, or the computer's Wi-Fi drop out: a cycle takes an hour.
        if (failures >= 60) throw e
        if (!failures) console.warn((e as Error).message, '- trying again')
        await sleep(5000)
      }
    }
  }

  async settled(): Promise<number[]> {
    const start = Date.now()
    let changed = start
    let heard = false
    for (;;) {
      await sleep(POLL / 2)
      const { age, fresh } = await this.look()
      const now = Date.now()
      if (fresh) changed = now
      heard ||= age * 1000 < now - start - 300
      // Some washers don't answer when asked and only report changes, so silence means that nothing changed.
      if (now - changed >= 1500 && (heard || now - start >= 6000)) return this.latest
      if (now - start >= 20_000) return this.latest
    }
  }

  async since(): Promise<{ rec: number[]; time: string }[]> {
    await this.look()
    return this.pending.splice(0)
  }

  wait = () => sleep(POLL)
}

async function choose(home: Home): Promise<About> {
  const { appliances, not_configured } = await home.appliances()
  if (!appliances.length)
    throw new Error(
      not_configured
        ? "A new appliance is connected but not in configuration.yaml yet. The lines to add are in Home Assistant's notifications"
        : 'There is no appliance in configuration.yaml yet (docs/install.md)',
    )
  // A name may say whose it is.
  for (const a of appliances) if (!/^(the )?(washer|dryer|washing machine)$/i.test(a.name)) addPrivate(a.name)
  console.log('')
  for (const [i, a] of appliances.entries())
    console.log(
      `  ${i + 1} ${a.name} (${a.type}, ${a.model ?? 'model not known yet'}): ` +
        (a.own_file
          ? 'has a model file of yours'
          : a.listed
            ? 'known, nothing to do'
            : a.model_file
              ? `not known; read like ${a.model_file}`
              : 'not known'),
    )
  if (appliances.length === 1 && appliances[0]) return appliances[0]
  for (;;) {
    const found = appliances[Number(await prompt('\nWhich one? Number: ')) - 1]
    if (found) return found
  }
}

async function main(argv: string[]): Promise<void> {
  const at = argv.indexOf('--url')
  let url = at < 0 ? '' : (argv[at + 1] ?? '')
  const transcript = startTranscript(config.capturesDir, 'decode')
  note('started', 'The decoding tool started', `${process.platform} ${process.versions.bun ? 'bun' : process.version}`)
  if (!url)
    url =
      (await prompt('Home Assistant address [http://homeassistant.local:8123]: ', 'private')).trim() ||
      'http://homeassistant.local:8123'
  if (!/^https?:\/\//.test(url)) url = `http://${url}`
  addPrivate(new URL(url).hostname)
  const given = process.env.HA_TOKEN
  if (!given)
    console.log(
      '\nAccess token: in Home Assistant, click your name at the bottom left > Security > Long-lived access tokens > Create token.',
    )
  const token = (given ?? (await prompt('Paste it here (not shown): ', 'hidden'))).trim()
  if (!token) throw new Error('the access token is needed')
  addSecret(token)
  const home = homeAssistant(url, token)

  const appliance = await choose(home)
  about(appliance.type, appliance.id)
  if (!appliance.model)
    throw new Error("It hasn't registered yet, so its model isn't known. Turn it on, wait a minute and run this again")
  const { model, type: kind, id } = appliance
  note('appliance', 'Chosen', `model=${model} model_file=${appliance.model_file} listed=${appliance.listed}`)
  if (
    appliance.listed &&
    !/^y/i.test(await prompt(`\n${model} has a model file already. Make another one to use instead? (y/N) `))
  )
    return

  console.log('\nTurn the appliance on.')
  let first = await home.records(id, 0)
  for (let tries = 0; !first.records.length; tries++) {
    if (tries === 60)
      throw new Error(
        "It sent no status record. Its messages may have another form, which this tool can't read. Please open an issue with the diagnostics file (docs/other-models.md)",
      )
    await sleep(2000)
    first = await home.records(id, 0)
  }
  const latest = first.records.at(-1) as (typeof first.records)[number]
  const size = latest.data.length / 2
  const known = knownModels()
  const saved = join(config.capturesDir, `decode-${model.replace(/[^\w.-]/g, '_')}.json`)
  let session: Session = { model, kind, size, samples: [], records: [], cycle: [], states: {}, labels: {}, done: [] }
  if (existsSync(saved) && !argv.includes('--fresh')) {
    const old = JSON.parse(readFileSync(saved, 'utf8')) as Session
    if (old.model === model && old.size === size && old.done.length) {
      if (!/^n/i.test(await prompt(`\nGo on with the answers of the last run (${old.done.join(', ')})? (Y/n) `)))
        session = old
    }
  }
  const keep = () => {
    mkdirSync(config.capturesDir, { recursive: true })
    writeFileSync(saved, JSON.stringify(session))
  }
  console.log(
    '\nOne thing at a time, and wait for the next question before you change anything else. You can stop with Ctrl+C at any point:' +
      '\nfinished parts are kept, and the next run goes on from there.',
  )
  const machine = new LiveMachine(home, id, latest.number, bytes(latest.data))
  const talk = { ask: (question: string) => prompt(question), say: (text: string) => console.log(text) }
  await new Guide(session, known, names(), talk, machine, keep).run()

  const result = build(session, known, new Date().toISOString().slice(0, 10))
  note(
    'result',
    'What was found',
    JSON.stringify({ found: result.found, missing: result.missing, unsure: result.unsure, like: result.like }),
  )
  if (!result.file)
    throw new Error(
      `not found: ${result.missing.join(', ')}. Without these there is no model file. Run it again with --fresh`,
    )
  const file = join(config.capturesDir, `${model.replace(/[^\w.-]/g, '_')}.json`)
  writeFileSync(file, `${JSON.stringify(result.file, null, 2)}\n`)
  console.log(`\nDone. Found: time, state, ${result.found.join(', ')}.`)
  if (result.missing.length) console.log(`Not found: ${result.missing.join(', ')}.`)
  if (result.unsure.length) console.log(`Not certain:\n  ${result.unsure.join('\n  ')}`)
  console.log(`The model file is ${file}`)
  if (/^n/i.test(await prompt('\nUse it in Home Assistant now? (Y/n) '))) return
  const put = await home.save(result.file)
  await sleep(1500)
  const now = await home.records(id, latest.number)
  console.log(`\nIt is in Home Assistant's configuration folder as ${put.file}. Home Assistant now reads:`)
  console.log(`  Status: ${now.state}, ${now.remaining} of ${now.total} min`)
  for (const [key, value] of Object.entries(now.settings))
    console.log(`  ${key}: ${value === null ? 'unknown' : value}`)
  console.log(
    `\nTurn the dial and compare. To undo it, delete that file and restart Home Assistant.` +
      `\n\nTo have the next version know this model, open an issue and attach these two files:\n  ${file}\n  ${transcript}` +
      '\nhttps://github.com/tylerfeldstein/lg-laundry-local/issues/new?template=unsupported-model.yml',
  )
}

if (import.meta.main ?? process.argv[1]?.endsWith('decode.ts')) {
  const argv = process.argv.slice(2)
  const unknown = argv.find((a, i) => !['-h', '--help', '--fresh', '--url'].includes(a) && argv[i - 1] !== '--url')
  if (argv.includes('-h') || argv.includes('--help') || unknown) {
    if (unknown) console.error(`unknown argument: ${unknown}\n`)
    console.log(usage)
    process.exit(unknown ? 2 : 0)
  }
  main(argv).then(
    () => process.exit(0),
    (e) => {
      console.error('\nNot done:', (e as Error).message ?? e)
      process.exit(1)
    },
  )
}
