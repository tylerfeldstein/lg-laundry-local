// The setup's jobs, one at a time, and the state the page shows.
import { randomBytes } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIPv4 } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { ciphers, type Security } from '../args.ts'
import { CHECKS, checkHome, isPrivate, Problem } from '../check.ts'
import type { FieldFile } from '../decoding/models.ts'
import type { Value, What } from '../decoding/types.ts'
import { appliancePassword, isAppliance } from '../network/appliance.ts'
import type { DnsRecord } from '../network/dns.ts'
import * as dns from '../network/dns.ts'
import * as mdns from '../network/mdns.ts'
import * as wifi from '../network/wifi.ts'
import { setUp, waitForAppliance, wifiProblem } from '../steps.ts'
import { aboutNone, addPrivate, addSecret, event, failure, logText, privateWords, safe } from '../transcript.ts'
import { Codes, type Shared } from './codes.ts'
import { type Certificate, HomeAssistant, type Kind, Refused, type Settings, SOURCE, type Way } from './home.ts'
import type { Candidate, Job, State } from './state.ts'
import { Watch } from './watch.ts'

export const real = {
  /** Less than 1 for tests: how long the decoding waits for the machine. */
  pace: 1,
  home: (address: string, client: string) => new HomeAssistant(address, client),
  checkHome,
  dns,
  mdns,
  wifi,
  setUp,
  waitForAppliance,
  addressOf: async (host: string) => (await lookup(host, { family: 4 })).address,
}
export type Parts = typeof real

const ARRIVAL = 4 * 60_000
const DNS_PATIENCE = 90_000
const SETTLE = 60_000
const READING = 1500
/** How long this computer may take to get an address on the appliance's network. */
const JOINING = 25_000

/** The second name for MQTT, when a proxy on another computer has common.lgthinq.com. */
const MQTT_NAME = 'lg-mqtt.home.arpa'
/** The records as far as the settings tell; the addresses of a proxy or a broker are asked for. */
export function known(address: string, settings: Settings | null): DnsRecord[] {
  const proxied = settings?.https_port === 0
  const broker =
    settings?.mqtt_server && URL.canParse(settings.mqtt_server) ? new URL(settings.mqtt_server).hostname : ''
  return [
    { name: dns.NAME, address: proxied ? '' : address },
    ...(broker && broker !== dns.NAME ? [{ name: broker, address: '' }] : []),
    ...(!broker && settings?.mqtt_host ? [{ name: settings.mqtt_host, address }] : []),
  ]
}

const blankChecks = (): State['checks'] => CHECKS.map((id) => ({ id, state: 'waiting', text: '' }))

const HALF = 28_000 // characters; an issue on GitHub takes 65,536
/** Its first line, which says what runs here, and the latest ones. */
export function shorten(text: string): string {
  if (text.length <= HALF) return text.trimEnd()
  const lines = text.trimEnd().split('\n')
  const kept: string[] = []
  let room = HALF - (lines[0]?.length ?? 0)
  for (const l of lines.slice(1).reverse()) {
    room -= l.length + 1
    if (room < 0) break
    kept.unshift(l)
  }
  return [lines[0], `(${lines.length - 1 - kept.length} earlier lines are left out)`, ...kept].join('\n')
}
const safe2 = (text: string) => text.split('\n').map(safe).join('\n')
const seen24 = (around: { ssid: string; on24: boolean | null }[] | undefined, ssid: string) =>
  around?.find((n) => n.ssid === ssid)?.on24 ?? null

/** All that depends on which Home Assistant it is. */
const fresh = (): Omit<State, 'job' | 'doing' | 'error' | 'component' | 'homes' | 'home' | 'networks'> => ({
  candidates: [],
  address: '',
  names: {},
  github: null,
  records: [],
  connection: { checks: blankChecks().slice(1), ok: false },
  untrusted: null,
  dnsServers: null,
  dnsAnswers: [],
  checks: blankChecks(),
  checked: false,
  stage: null,
  keepsRegistration: false,
  kind: null,
  machines: [],
  arrivals: [],
  dashboard: null,
  finished: false,
  sample: null,
  liveActivity: false,
  codes: null,
})

export type Input = Record<string, unknown>
type Addresses = Record<'front' | 'own' | 'broker', string>
const missing = (key: string): never => {
  throw new Refused(`${key} is missing`, 'input')
}
const text = (input: Input, key: string): string => {
  const value = input[key]
  return typeof value === 'string' ? value : missing(key)
}
const id = (input: Input): number => (Number.isInteger(input.id) ? (input.id as number) : missing('id'))
const yes = (input: Input, key: string): boolean => {
  const value = input[key]
  return typeof value === 'boolean' ? value : missing(key)
}
const isCode = (job: Job) => job.startsWith('code-')
const given = (input: Input): Value => {
  const { value } = input
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? value : missing('value')
}

export class Engine {
  readonly state: State = {
    job: null,
    doing: '',
    error: null,
    component: SOURCE,
    homes: null,
    home: null,
    networks: null,
    ...fresh(),
  }
  private listeners = new Set<(state: State) => void>()
  private watch = new Watch()
  private parts: Parts
  private client: string
  private stop = new AbortController()
  /** The job that runs. */
  private current: Promise<void> = Promise.resolve()
  /** What was said about the codes while something else was running. */
  private line: (() => Promise<void>)[] = []
  private going = false
  private ha: HomeAssistant | undefined
  private entering: { ha: HomeAssistant; candidates: Candidate[]; state: string } | undefined
  private poll: NodeJS.Timeout | undefined
  private codes: Codes | undefined
  private reading: NodeJS.Timeout | undefined
  /** The user goes on with a record that has a lifetime of 0. */
  private anyTtl = false

  constructor(client: string, parts: Parts = real) {
    this.client = client
    this.parts = parts
  }

  listen(listener: (state: State) => void): () => void {
    this.listeners.add(listener)
    listener(this.state)
    return () => this.listeners.delete(listener)
  }

  private change(now: Partial<State>): void {
    Object.assign(this.state, now)
    this.watch.see(this.state)
    for (const listener of this.listeners) listener(this.state)
  }

  /** Runs one job. What goes wrong in it is shown, not thrown. */
  private run(job: Job, doing: string, work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.current = this.runs(job, doing, work)
    return this.current
  }
  private async runs(job: Job, doing: string, work: (signal: AbortSignal) => Promise<void>): Promise<void> {
    this.stop = new AbortController()
    const { signal } = this.stop
    const since = Date.now()
    aboutNone()
    const took = () => ({ job, seconds: ((Date.now() - since) / 1000).toFixed(1) })
    event('INFO', 'started', doing || 'Setting the machine up', { job })
    this.change({ job, doing, error: null })
    try {
      await work(signal)
      event('INFO', 'done', doing || 'Setting the machine up', took())
      this.change({ job: null, doing: '' })
    } catch (e) {
      if (signal.aborted) {
        event('INFO', 'cancelled', doing || 'Setting the machine up', took())
        return this.change({ job: null, doing: '', stage: null })
      }
      const { message } = e as Error
      const expected = e instanceof Problem || e instanceof Refused
      const why = e instanceof Problem ? e.help : e instanceof Refused ? e.code : ''
      failure('failed', doing || 'Setting the machine up', e, { ...took(), stage: this.state.stage, why }, expected)
      this.change({
        job: null,
        doing: '',
        error: {
          job,
          text: message,
          help: why,
          at: Date.now(),
        },
      })
    } finally {
      aboutNone() // the setup of a machine said which one it is about
    }
  }

  /** Whether the appliance is being set up right now, which isn't left halfway. */
  get busyWithAppliance(): boolean {
    return this.state.job === 'machine' && ['connected', 'sending', 'left'].includes(this.state.stage ?? '')
  }

  cancel(): void {
    if (this.busyWithAppliance) throw new Refused('The appliance is being set up. This takes a few seconds.', 'busy')
    this.stop.abort()
    if (!this.state.job) this.change({ error: null, stage: null })
  }

  knows = (job: string): job is Job => Object.hasOwn(this.jobs, job)

  /** Starts a job by its name. Throws if the input is wrong or another one runs. What is said about the codes waits for that. */
  start(job: Job, input: Input): void {
    if (!isCode(job) && (this.state.job || this.going)) throw new Refused('Something else is still running.', 'busy')
    void this.jobs[job](input)
  }

  /** People name one course after the other, faster than each is saved. */
  private async inTurn(work: () => Promise<void>): Promise<void> {
    this.line.push(work)
    if (this.going) return
    this.going = true
    try {
      for (let next = this.line.shift(); next; next = this.line.shift()) {
        while (this.state.job) await this.current
        await next()
      }
    } finally {
      this.going = false
    }
  }

  private jobs: Record<Job, (input: Input) => Promise<void>> = {
    homes: () =>
      this.run('homes', 'Looking for Home Assistant', async () => this.foundHomes(await this.parts.mdns.findHomes())),
    'sign-in': () => Promise.resolve(),
    install: (input) => {
      const way = text(input, 'way') as Way
      if (!['marketplace', 'hacs', 'folder', 'restart'].includes(way))
        throw new Refused('Unknown way to install', 'input')
      const folder = way === 'folder' ? text(input, 'folder').trim() : ''
      return this.run('install', 'Installing LG Laundry', (signal) => this.install(way, folder, signal))
    },
    connection: (input) => {
      const entered = this.addresses(input)
      return this.run('connection', 'Testing the connection', async () => {
        // What an earlier test found says nothing about these addresses.
        this.change({ connection: { checks: blankChecks().slice(1), ok: false } })
        const { front, own, broker } = await this.lookUp(entered)
        await this.connection(front, own, broker)
      })
    },
    settings: (input) => {
      const name = text(input, 'broker').trim()
      if (name && !/^[^/:\s]+:\d{1,5}$/.test(name))
        throw new Refused('Enter the broker as name:port, such as lg-mqtt.home.arpa:8883', 'input')
      const entered = this.addresses(input, !!name)
      this.hide(name)
      const proxy = input.proxy === true
      return this.run('settings', 'Saving', async (signal) => {
        const ha = this.signedIn()
        const { front, own, broker } = await this.lookUp(entered)
        // The machines find everything under one name, unless the proxy or the broker is on another computer.
        const second = proxy && !name && front !== own ? MQTT_NAME : null
        await ha.configure({
          mqtt_server: name ? `ssl://${name}` : null,
          mqtt_host: second,
          https_port: proxy ? 0 : name ? 443 : null,
        })
        const more = name
          ? [{ name: name.split(':')[0] ?? '', address: broker }]
          : second
            ? [{ name: second, address: own }]
            : []
        this.change({
          address: own,
          records: [{ name: dns.NAME, address: front }, ...more],
          connection: { checks: blankChecks().slice(1), ok: false },
          checked: false,
        })
        this.change({ doing: 'Restarting Home Assistant' })
        await ha.restart(signal)
        await this.running(signal)
      })
    },
    trust: () => {
      const { untrusted, address } = this.state
      if (!untrusted?.here) throw new Refused('There is no proxy to trust.', 'input')
      return this.run('trust', 'Restarting Home Assistant', async (signal) => {
        await this.signedIn().trustProxy(untrusted.address, signal)
        await this.running(signal)
        this.change({ untrusted: null, doing: 'Testing the connection' })
        const [front, second] = this.state.records
        await this.connection(front?.address ?? '', address, second?.address ?? '')
      })
    },
    'dns-servers': () =>
      this.run('dns-servers', 'Looking for your DNS server', async () =>
        this.foundServers(await this.parts.dns.dnsServers()),
      ),
    record: (input) => {
      const kind = text(input, 'kind')
      if (kind !== 'adguard' && kind !== 'pihole') throw new Refused('Unknown kind of DNS server', 'input')
      const [url, user, password] = [text(input, 'url').trim(), text(input, 'user'), text(input, 'password')]
      addSecret(password)
      addPrivate(user)
      this.hide(url)
      return this.run('record', 'Adding the DNS record', async (signal) => {
        this.change({ dnsAnswers: [] })
        await this.parts.dns.addRecord(
          kind,
          url,
          { user, password },
          this.state.records.filter((r) => r.address),
        )
        await this.check(signal)
      })
    },
    check: (input) => {
      const server = typeof input.server === 'string' && isIPv4(input.server.trim()) ? input.server.trim() : ''
      if (input.anyTtl === true) this.anyTtl = true
      return this.run('check', 'Checking your network', (signal) => this.check(signal, server))
    },
    networks: () =>
      this.run('networks', 'Looking for Wi-Fi networks', async () => {
        const around = await this.parts.wifi.scan()
        for (const n of around ?? []) if (!isAppliance(n.ssid)) addPrivate(n.ssid)
        event('INFO', 'networks', around ? 'Looked for Wi-Fi networks' : 'This system doesn’t list Wi-Fi networks', {
          machines:
            around
              ?.filter((n) => isAppliance(n.ssid))
              .map((n) => n.ssid)
              .join(',') ?? null,
          others: around?.filter((n) => !isAppliance(n.ssid)).length ?? null,
        })
        this.change({
          networks: around && {
            appliances: around.filter((n) => isAppliance(n.ssid)),
            around: around.filter((n) => !isAppliance(n.ssid)),
          },
        })
      }),
    machine: (input) => {
      const home = {
        ssid: text(input, 'ssid'),
        password: text(input, 'password'),
        security: text(input, 'security') as Security,
      }
      const network = text(input, 'network').trim()
      if (!Object.hasOwn(ciphers, home.security)) throw new Refused('Unknown kind of Wi-Fi security', 'input')
      const problem = wifiProblem(home)
      if (problem) throw new Refused(`${problem.charAt(0).toUpperCase()}${problem.slice(1)}.`, 'input')
      const { appliances = [], around = [] } = this.state.networks ?? {}
      const seen = [...appliances, ...around].find((n) => n.ssid === network)
      if (network && !seen) throw new Refused('This computer doesn’t see that network anymore.', 'input')
      const networkPassword = input.networkPassword
        ? text(input, 'networkPassword')
        : appliancePassword(network, seen?.security)
      addSecret(home.password)
      addSecret(networkPassword)
      addPrivate(home.ssid)
      event('INFO', 'machine_input', 'What was entered for the machine', {
        security: home.security,
        on_2_4_ghz: seen24(this.state.networks?.around, home.ssid),
        joins: network ? 'by itself' : 'by hand',
        its_security: seen?.security,
      })
      return this.run('machine', '', (signal) => this.machine(home, network, networkPassword, signal))
    },
    look: () => this.run('look', 'Asking Home Assistant', () => this.refresh()),
    add: (input) => {
      const [id, name, type] = [text(input, 'id'), text(input, 'name').trim(), text(input, 'type') as Kind]
      return this.run('add', 'Adding it to Home Assistant', async () => {
        await this.signedIn().add(id, name, type)
        // The dashboard has the name on it.
        this.change({ stage: null, finished: false })
        await this.refresh()
      })
    },
    remove: (input) => {
      const id = text(input, 'id')
      return this.run('remove', 'Taking it out of Home Assistant', async () => {
        await this.signedIn().remove(id)
        this.change({ stage: null, finished: false })
        await this.refresh()
      })
    },
    'sign-out': () =>
      this.run('sign-out', 'Signing out', async () => {
        clearInterval(this.poll)
        await this.closeCodes()
        await this.ha?.signOut()
        this.ha = undefined
        this.change({ home: null, ...fresh() })
      }),
    finish: (input) =>
      this.run('finish', 'Finishing', async () => {
        const ha = this.signedIn()
        await this.refresh()
        const dashboard = input.dashboard === true ? await ha.dashboard(this.state.machines) : null
        // Where a tap on the phone's card leads to: that page, or the one that Home Assistant opens with.
        await ha.liveActivity(input.liveActivity !== true ? null : dashboard ? '/lg-laundry' : '/')
        this.change({ dashboard, liveActivity: input.liveActivity === true, finished: true })
      }),
    preview: (input) => {
      const [phone, type] = [text(input, 'phone'), text(input, 'type') as Kind]
      return this.run('preview', 'Sending the card', async () => {
        const ha = this.signedIn()
        this.change({ sample: null })
        try {
          this.change({ sample: await ha.startSample(phone, type) })
        } catch (e) {
          if ((e as Refused).code !== '404') throw e
          const sample = { appliance: type, steps: [], step: 0, reported: true, over: false }
          this.change({ sample })
          try {
            await ha.playSample(phone, type)
            this.change({ sample: { ...sample, over: true } })
          } catch (e) {
            this.change({ sample: null })
            throw e
          }
        }
      })
    },
    'preview-step': (input) =>
      this.run('preview-step', 'Changing the card', async () => {
        const sample = this.state.sample
        if (!sample?.steps.length) throw new Refused('No sample is running.', 'input')
        const step = input.finish === true ? sample.steps.length : sample.step + 1
        this.change({ sample: await this.signedIn().sampleStep(step) })
      }),
    codes: (input) => {
      const id = text(input, 'id')
      return this.run('codes', 'Asking Home Assistant', () => this.openCodes(id))
    },
    'forget-codes': () => this.run('forget-codes', 'Taking your names out', () => this.opened().forget()),
    'code-answer': (input) => {
      const [key, value] = [text(input, 'key'), given(input)]
      const shown = input.shown === undefined ? undefined : text(input, 'shown')
      // It may have waited in the page, whose clock may be another one.
      const ago = Math.min(Math.max(Number(input.ago) || 0, 0), 600_000)
      const clicked = Date.now() - ago
      this.codes?.ask()
      return this.inTurn(() =>
        this.run('code-answer', 'Saving', () => this.opened().answer(key, value, shown || undefined, clicked)),
      )
    },
    'code-correct': (input) => {
      const [answer, value] = [id(input), given(input)]
      return this.code('code-correct', (codes) => codes.correct(answer, value))
    },
    'code-remove': (input) => {
      const answer = id(input)
      return this.code('code-remove', (codes) => codes.remove(answer))
    },
    'code-add': (input) => {
      const [name, what] = [text(input, 'name'), text(input, 'what') as What]
      return this.code('code-add', (codes) => codes.add(name, what))
    },
    'code-drop': (input) => {
      const key = text(input, 'key')
      return this.code('code-drop', (codes) => codes.drop(key))
    },
    'code-place': (input) => {
      const [key, field] = [text(input, 'key'), input.field]
      if (typeof field !== 'object') missing('field')
      return this.code('code-place', (codes) => codes.place(key, field as FieldFile | null))
    },
    'code-rename': (input) => {
      const [key, code] = [text(input, 'key'), text(input, 'code')]
      const value = input.value === null ? null : given(input)
      return this.code('code-rename', (codes) => codes.rename(key, code, value))
    },
    'code-check': (input) => {
      const [key, code, right] = [text(input, 'key'), text(input, 'code'), yes(input, 'right')]
      const value = input.value === undefined ? undefined : given(input)
      return this.code('code-check', (codes) => codes.check(key, code, right, value))
    },
    'code-skip': (input) => {
      const [task, on] = [text(input, 'task'), yes(input, 'on')]
      return this.code('code-skip', (codes) => codes.skip(task, on))
    },
    'code-undo': () => this.code('code-undo', (codes) => codes.undo()),
    'code-take-over': () => this.code('code-take-over', (codes) => codes.takeOver()),
    'code-use-listed': () => this.code('code-use-listed', (codes) => codes.useListed()),
  }

  /** A change that needs neither the machine nor Home Assistant. */
  private code(job: Job, change: (codes: Codes) => unknown): Promise<void> {
    return this.inTurn(() => this.run(job, 'Saving', async () => void (await change(this.opened()))))
  }

  private foundHomes(homes: State['homes']): void {
    for (const h of homes ?? []) this.hide(h.url)
    event('INFO', 'homes', 'Looked for Home Assistant', { found: homes?.length ?? 0 })
    this.change({ homes })
  }

  private foundServers(dnsServers: State['dnsServers']): void {
    event('INFO', 'dns_servers', 'The DNS servers of this computer', {
      servers: dnsServers?.map((s) => s.address).join(','),
    })
    this.change({ dnsServers })
  }

  /** The log says <private> for the name in this address. */
  private hide(address: string): void {
    const { hostname } = URL.canParse(address) ? new URL(address) : { hostname: address.split(':')[0] ?? '' }
    if (
      hostname &&
      !isIPv4(hostname) &&
      !/^(localhost|homeassistant(\.local)?|[\w.-]*lgthinq\.com|[\w.-]+\.home\.arpa)$/i.test(hostname)
    )
      addPrivate(hostname)
  }

  /** The log of this setup, and the integration's own if someone is signed in. It fits in an issue on GitHub. */
  async log(): Promise<string> {
    const ours = shorten(logText())
    if (!this.ha) return ours
    try {
      return `${ours}\n\n${shorten(safe2(await this.ha.diagnostics()))}\n`
    } catch (e) {
      return `${ours}\n\nThe log of LG Laundry in Home Assistant could not be read: ${safe((e as Error).message)}\n`
    }
  }

  /** Reads the machine's codes while the page shows them. */
  private async openCodes(id: string): Promise<void> {
    // Another window has it open already, and what can be undone there stays.
    if (id && this.codes?.id === id) return this.codes.poll()
    await this.closeCodes()
    const machine = this.state.machines.find((m) => m.id === id)
    if (!machine) return
    const codes = new Codes(
      this.signedIn(),
      machine,
      (now) => {
        if (this.codes === codes && JSON.stringify(now) !== JSON.stringify(this.state.codes))
          this.change({ codes: now })
      },
      this.parts.pace,
    )
    this.codes = codes
    try {
      await codes.open()
    } catch (e) {
      await this.closeCodes()
      throw e
    }
    const next = async () => {
      // Nobody looks when the page is closed.
      if (this.listeners.size) await codes.poll().catch(() => {})
      if (this.codes === codes) this.reading = setTimeout(next, READING)
    }
    this.reading = setTimeout(next, READING)
  }

  private async closeCodes(): Promise<void> {
    clearTimeout(this.reading)
    const { codes } = this
    this.codes = undefined
    this.change({ codes: null })
    await codes?.close()
  }

  private opened(): Codes {
    if (!this.codes) throw new Refused('Open the codes of a machine first.', 'input')
    return this.codes
  }

  share = (input: Input): Shared => this.opened().share(text(input, 'label').slice(0, 60), this.secrets())

  /** What this setup knows and nobody else should: names, passwords, addresses, and the machines' ids. */
  private secrets(): string[] {
    const { homes, home, address, candidates, records, names, machines, arrivals, dnsServers, networks } = this.state
    const all = [
      ...privateWords(),
      ...[...(homes ?? []), ...(home ? [home] : [])].flatMap((h) => [h.url, new URL(h.url).hostname]),
      ...(homes ?? []).flatMap((h) => [h.name, h.address]),
      ...(home?.phones ?? []).map((p) => p.name),
      ...(home?.own ?? []),
      address,
      ...candidates.map((c) => c.address),
      ...records.map((r) => r.address),
      ...Object.entries(names).flat(),
      ...(dnsServers ?? []).map((s) => s.address),
      ...[...(networks?.appliances ?? []), ...(networks?.around ?? [])].map((n) => n.ssid),
      ...machines.flatMap((m) => [m.id, m.name]),
      ...arrivals.map((a) => a.id),
    ]
    return [...new Set(all.filter(Boolean))]
  }

  /** What was entered, each an IP address or a name. `front`: what has port 443, Home Assistant itself or a proxy. */
  private addresses(input: Input, broker = this.state.home?.settings?.mqtt_server != null): Addresses {
    const own = text(input, 'own').trim()
    const front = text(input, 'front').trim() || own
    const other = text(input, 'brokerAddress').trim()
    for (const address of [own, front, ...(broker ? [other] : [])]) {
      if (!address) throw new Refused('An address is missing.', 'input')
      if (isIPv4(address) ? !isPrivate(address) : /^[\d.]+$/.test(address))
        throw new Refused(`${address} isn’t an address on your network.`, 'input')
      if (!/^[\w-]+(\.[\w-]+)*\.?$/.test(address))
        throw new Refused(`Enter ${address} as an IP address or a name only, without https:// or a port.`, 'input')
    }
    return { front, own, broker: broker ? other : '' }
  }

  /** The same with IP addresses, because that is what the DNS records need. */
  private async lookUp(entered: Addresses): Promise<Addresses> {
    const names: Record<string, string> = {}
    for (const name of new Set(Object.values(entered))) {
      if (!name || isIPv4(name)) continue
      this.hide(name)
      const address = await this.parts.addressOf(name).catch(() => '')
      if (!address) throw new Refused(`This computer can’t find ${name}. Enter its IP address instead.`, 'input')
      if (!isPrivate(address) || address.startsWith('127.'))
        throw new Refused(
          `${name} leads to ${address}, which isn’t an address on your network. Enter its IP address instead.`,
          'input',
        )
      names[name] = address
    }
    this.change({ names })
    const at = (entry: string) => names[entry] ?? entry
    return { front: at(entered.front), own: at(entered.own), broker: at(entered.broker) }
  }

  private signedIn(): HomeAssistant {
    if (!this.ha) throw new Refused('Sign in to Home Assistant first.', 'signed-out')
    return this.ha
  }

  /** For the user's own proxy or broker. The page gets it only when it asks, so it is no part of the state. */
  async certificate(): Promise<Certificate> {
    try {
      return await this.signedIn().certificate()
    } catch (e) {
      if ((e as Refused).code !== '404') throw e
      throw new Refused(
        'This version of LG Laundry can’t hand the files over. Update it, or copy them yourself.',
        '404',
      )
    }
  }

  /** The address of Home Assistant's own sign-in page, to go to. */
  async enter(address: string): Promise<string> {
    if (this.state.job) throw new Refused('Something else is still running.', 'busy')
    let ha: HomeAssistant
    try {
      ha = this.parts.home(address.trim(), this.client)
    } catch {
      throw new Refused('Enter an address such as http://192.168.1.20:8123', 'input')
    }
    this.hide(ha.origin)
    event('INFO', 'started', 'Looking at the Home Assistant that was entered', { job: 'sign-in', address: ha.origin })
    await ha.probe()
    const { hostname } = new URL(ha.origin)
    const candidates: Candidate[] = (this.state.homes ?? [])
      .filter((h) => new URL(h.url).origin === ha.origin || h.address === hostname)
      .map((h) => ({ address: h.address, why: 'announced', name: h.name }))
    if (isIPv4(hostname)) candidates.push({ address: hostname, why: 'opened', name: '' })
    else {
      const address = await this.parts.addressOf(hostname).catch(() => '')
      // A name often leads to a reverse proxy.
      candidates.push({ address, why: 'opened-by-name', name: hostname })
    }
    this.entering = { ha, candidates, state: randomBytes(18).toString('base64url') }
    return ha.signInUrl(this.entering.state)
  }

  /** Home Assistant sent the user back with this. false: it isn't the sign-in that was started here. */
  async entered(code: string, state: string): Promise<boolean> {
    const { entering } = this
    if (!entering || !code || state !== entering.state) return false
    this.entering = undefined
    await this.run('sign-in', 'Signing in', async () => {
      await entering.ha.signIn(code)
      await this.closeCodes()
      await this.ha?.signOut()
      this.ha = entering.ha
      const overview = await this.ha.overview()
      for (const phone of overview.phones) addPrivate(phone.name)
      event('INFO', 'signed_in', 'Signed in to Home Assistant', {
        address: this.ha.origin,
        phones: overview.phones.length,
        own_addresses: overview.own.join(','),
      })
      this.change({
        ...fresh(),
        home: { url: this.ha.origin, reachable: true, ...overview },
        candidates: this.candidates(entering.candidates, overview.own),
        records: known('', overview.settings),
      })
      await this.refresh()
      clearInterval(this.poll)
      this.poll = setInterval(() => void (this.state.job !== 'install' && this.refresh()), 3000)
    })
    return true
  }

  private candidates(seen: Candidate[], own: string[]): Candidate[] {
    const all = [...seen, ...own.map((address): Candidate => ({ address, why: 'reported', name: '' }))]
    return all.filter(
      (c, i) =>
        isPrivate(c.address) && !c.address.startsWith('127.') && all.findIndex((o) => o.address === c.address) === i,
    )
  }

  /** The machines, as Home Assistant sees them now. */
  private async refresh(): Promise<void> {
    if (!this.ha || !this.state.home || this.state.home.integration !== 'on') return
    try {
      const { appliances, new: arrivals } = await this.ha.appliances()
      const now = { machines: appliances, arrivals }
      const { machines, arrivals: before, home } = this.state
      if (JSON.stringify(now) !== JSON.stringify({ machines, arrivals: before }) || !home.reachable)
        this.change({ ...now, home: { ...home, reachable: true } })
      const { sample } = this.state
      if (sample?.steps.length && !sample.over && !this.state.job) {
        const next = await this.ha.sample().catch(() => null)
        // A step that was taken meanwhile knows better.
        if (next && this.state.sample === sample && JSON.stringify(next) !== JSON.stringify(sample))
          this.change({ sample: next })
      }
    } catch (e) {
      // This computer may be on the appliance's network now.
      if ((e as Refused).code === 'signed-out') this.change({ home: null })
      else if (this.state.home?.reachable) this.change({ home: { ...this.state.home, reachable: false } })
    }
  }

  private async install(way: Way | 'restart', folder: string, signal: AbortSignal): Promise<void> {
    const ha = this.signedIn()
    const learn = async () => {
      if (this.state.home) this.change({ home: { ...this.state.home, ...(await ha.overview()) } })
      return this.state.home?.integration
    }
    if (this.state.home?.integration !== 'off') {
      if ((way as string) !== 'restart')
        await ha.install(
          way as Way,
          folder,
          (github) => this.change({ github, doing: github ? 'Waiting for GitHub' : 'Installing LG Laundry' }),
          signal,
        )
      this.change({ doing: 'Restarting Home Assistant' })
      await ha.restart(signal)
      this.change({ doing: 'Turning LG Laundry on' })
      await learn()
    }
    if (this.state.home?.integration === 'off') await ha.turnOn()
    await this.running(signal)
  }

  /** Waits until the integration runs. */
  private async running(signal: AbortSignal): Promise<void> {
    for (let i = 0; ; i++) {
      if (this.state.home) this.change({ home: { ...this.state.home, ...(await this.signedIn().overview()) } })
      const now = this.state.home?.integration
      if (now === 'on') break
      if (now === 'old')
        throw new Refused('The version that was installed is too old for this setup. Get the latest one.', 'old')
      if (i >= 15)
        throw new Refused(
          'LG Laundry is installed but didn’t start. Home Assistant shows why under Settings > Devices & services.',
          'not-started',
        )
      await sleep(2000, undefined, { signal })
    }
    await this.refresh()
  }

  private async connection(front: string, own: string, broker: string): Promise<void> {
    const checks = blankChecks().slice(1)
    const show = (ok = false) => this.change({ connection: { checks: [...checks], ok } })
    const first = checks[0]
    if (first) first.state = 'running'
    this.change({ untrusted: null })
    const settings = this.state.home?.settings
    const addressOf = (name: string) => (name === dns.NAME ? front : settings?.mqtt_server ? broker : own)
    const records = known('', settings ?? null).map(({ name }) => ({ name, address: addressOf(name) }))
    const same = JSON.stringify(records) === JSON.stringify(this.state.records)
    // Another address needs another record.
    this.change({ address: own, records, checked: this.state.checked && same })
    show()
    try {
      await this.parts.checkHome(
        (id, said) => {
          const at = checks.findIndex((c) => c.id === id)
          checks[at] = { id, state: 'ok', text: said }
          const next = checks[at + 1]
          if (next) next.state = 'running'
          show()
        },
        Object.fromEntries(this.state.records.filter((r) => r.address).map((r) => [r.name, r.address])),
      )
      show(true)
    } catch (e) {
      const failed = checks.find((c) => c.state === 'running')
      if (failed) failed.state = 'failed'
      show()
      if (e instanceof Problem && e.help === 'forwarded')
        this.change({ untrusted: await this.signedIn().untrustedProxy() })
      throw e
    }
  }

  /** Why this computer doesn't get the record: is it nowhere, or on a DNS server that isn't asked? */
  private async explain(e: Problem, server: string): Promise<Problem> {
    const servers = [...new Set([server, ...(this.state.dnsServers ?? []).map((s) => s.address)].filter(Boolean))]
    const dnsAnswers = await Promise.all(servers.map(this.parts.dns.askServer))
    this.change({ dnsAnswers })
    const right = dnsAnswers.find((a) => a.address && a.address === this.state.records[0]?.address)
    if (!right) return e
    return new Problem(
      `${right.server} has the right record, but this computer asks another DNS server. Your machines may do the same.`,
      'other-dns',
    )
  }

  private async check(signal: AbortSignal, server = ''): Promise<void> {
    const end = Date.now() + DNS_PATIENCE
    for (let first = true; ; first = false) {
      const checks = blankChecks()
      const run = (i: number) => {
        const c = checks[i]
        if (c) c.state = 'running'
      }
      run(0)
      this.change({
        checks,
        checked: false,
        doing: first ? 'Checking your network' : 'Waiting for the DNS record to reach this computer',
      })
      try {
        await this.parts.checkHome(
          (id, said) => {
            const at = CHECKS.indexOf(id)
            checks[at] = { id, state: 'ok', text: said }
            run(at + 1)
            this.change({ checks: [...checks] })
          },
          {},
          this.anyTtl,
        )
        return this.change({ checked: true })
      } catch (e) {
        const failed = checks.find((c) => c.state === 'running')
        // The old answer is kept for a minute or so after the record was added.
        const old = e instanceof Problem && ['no-address', 'not-home'].includes(e.help)
        if (!(old && this.state.job === 'record' && Date.now() < end)) {
          if (failed) failed.state = 'failed'
          this.change({ checks: [...checks] })
          throw old ? await this.explain(e, server) : e
        }
        await sleep(5000, undefined, { signal })
      }
    }
  }

  private async machine(
    home: { ssid: string; password: string; security: Security },
    network: string,
    networkPassword: string,
    signal: AbortSignal,
  ): Promise<void> {
    let back: Awaited<ReturnType<Parts['wifi']['joinAppliance']>> = null
    let result: Awaited<ReturnType<Parts['setUp']>>
    let there = false
    let help: NodeJS.Timeout | undefined
    this.change({ stage: network ? 'joining' : 'waiting', keepsRegistration: false })
    try {
      if (network) back = await this.parts.wifi.joinAppliance(network, networkPassword)
      // After joining by itself, the computer first needs an address there. Only when that takes too long, the user has to help.
      const byHand = () => this.change({ stage: 'waiting' })
      const sock = await this.parts.waitForAppliance(() => {
        if (back) help = setTimeout(byHand, JOINING)
        else byHand()
      }, signal)
      clearTimeout(help)
      if (signal.aborted) {
        sock.destroy()
        signal.throwIfAborted()
      }
      there = true
      this.change({ stage: 'connected' })
      result = await this.parts.setUp(sock, home, { rejoin: false, stage: (stage) => this.change({ stage }) })
    } finally {
      clearTimeout(help)
      if (back) await back(home)
      else if (there) await this.parts.wifi.rejoin(home)
    }
    const { found } = result
    this.change({ keepsRegistration: result.keepsRegistration })
    if (!found.type)
      throw new Refused(
        `This is an appliance of another kind (${found.model}). LG Laundry reads washers and dryers.`,
        'other-kind',
      )
    if (!this.ha) return this.change({ stage: 'left' })

    this.change({ stage: 'arriving', kind: found.type })
    const end = Date.now() + ARRIVAL
    // One that was set up before may still count as connected, from its old connection.
    const settled = Date.now() + (this.state.machines.some((m) => m.id === found.id && m.connected) ? SETTLE : 0)
    let left = false
    const here = () => {
      const again = this.state.machines.find((m) => m.id === found.id)
      left ||= again?.connected === false
      return (
        this.state.arrivals.some((a) => a.id === found.id) ||
        (again?.connected === true && (left || Date.now() > settled))
      )
    }
    await this.refresh()
    while (!here()) {
      if (Date.now() > end)
        throw new Refused(
          this.state.home?.reachable
            ? 'The appliance hasn’t reached Home Assistant.'
            : 'This computer can’t reach Home Assistant. Is it back on your own Wi-Fi?',
          this.state.home?.reachable ? 'not-arrived' : 'offline',
        )
      await sleep(1500, undefined, { signal })
      await this.refresh()
    }
    this.change({ stage: 'arrived' })
  }

  async close(): Promise<void> {
    clearInterval(this.poll)
    await this.closeCodes()
    this.stop.abort()
    await this.ha?.signOut()
  }
}
