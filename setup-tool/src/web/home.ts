// Home Assistant, as the setup uses it: signing in on Home Assistant's own page, installing and starting the integration, and
// the appliances. What it is given stays in memory, and signOut takes it back.
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Own } from '../decoding/codes.ts'
import type { Records as Known } from '../decoding/home.ts'
import type { ModelFile } from '../decoding/models.ts'
import type { RecordPlace } from '../decoding/workbench.ts'
import { event } from '../transcript.ts'
import type { Sample } from './state.ts'

export const REPOSITORY = 'tylerfeldstein/lg-laundry-local'
const COMPONENT = 'lg_laundry'
export const SOURCE = join(import.meta.dirname, '../../../custom_components', COMPONENT)

export type Kind = 'washer' | 'dryer'
export type Machine = {
  id: string
  name: string
  type: Kind
  model: string | null
  prefix: string
  /** Added by the setup, and not in configuration.yaml, so it can be changed here. */
  added_here: boolean
  connected: boolean | null
  state: string | null
  remaining: number | null
  total: number | null
  /** The model file it is read with: of its own model, or of a similar one; `own_file`: the user's. */
  model_file: string | null
  listed: boolean
  own_file: boolean
  /** Why the user's file isn't used, or not all of it. Not in versions before it existed. */
  file_problem?: string | null
}
export type NewMachine = { id: string; type: Kind | null; model: string | null }
/** Messages that start alike and are as long. `record`: where the status would be in them, if they are the status. `age`: the
 * seconds since the latest one. */
export type Message = { starts: string; length: number; different: number; age?: number; record: RecordPlace | null }
/** `frames` and `messages` are there while no status was recognised, and not in versions before they existed. */
export type Records = Known & {
  /** Whether the machine says by itself when something changes. Older versions of LG Laundry don't know. */
  pushes?: boolean
  file_problem?: string | null
  frames?: { number: number; time: string; body: string; starts: string }[]
  messages?: Message[]
}
/** missing: not installed. old: a version the setup can't work with. waiting: installed, needs a restart. off: not turned on. */
export type Integration = 'missing' | 'old' | 'waiting' | 'off' | 'on'
export type Way = 'marketplace' | 'hacs' | 'folder'
/** PEM, for common.lgthinq.com (custom_components/lg_laundry/tool.py, CertificateView). */
export type Certificate = { certificate: string; key: string }

/** How the appliances reach Home Assistant (custom_components/lg_laundry/tool.py, SettingsView). */
export type Settings = {
  mqtt_server: string | null
  mqtt_host: string | null
  https_port: number | null
  yaml: boolean
}
/** `supervised`: Home Assistant OS, which has apps. `mqtt`: it is connected to a broker already. */
export type Overview = {
  version: string
  admin: boolean
  supervised: boolean
  mqtt: boolean
  settings: Settings | null
  integration: Integration
  ways: Way[]
  phones: { id: string; name: string }[]
  /** The IPv4 addresses that it says it has itself. In a container with a network of its own they are the container's. */
  own: string[]
}

type Reply = {
  id: number
  type: string
  success?: boolean
  result?: unknown
  error?: { code: string; message: string }
}
type Flow = {
  flow_id: string
  type: string
  reason?: string
  description_placeholders?: { url?: string; code?: string }
}
type Repository = { id: string; full_name: string; installed: boolean }

export class Refused extends Error {
  code: string
  constructor(message: string, code = '') {
    super(message)
    this.code = code
  }
}

const ENDED = () => new Refused('Home Assistant ended the sign-in. Sign in again.', 'signed-out')

const unreachable = (e: unknown, origin: string) => {
  const cause = (e as Error).cause as (Error & { code?: string }) | undefined
  if (/CERT|SELF_SIGNED|ALTNAME/.test(cause?.code ?? ''))
    return new Refused(
      `${origin} has a certificate this computer doesn’t trust. Use its http:// address.`,
      'certificate',
    )
  return new Refused(`Nothing answers at ${origin} (${cause?.code ?? cause?.message ?? 'no answer'}).`, 'unreachable')
}

export class HomeAssistant {
  readonly origin: string
  private client: string
  private access = ''
  private refresh = ''
  private until = 0
  private socket: Promise<WebSocket> | undefined
  private next = 1
  private waiting = new Map<number, { done: (r: unknown) => void; fail: (e: Error) => void }>()

  /** `client`: this tool's own address, which is how Home Assistant names it when it asks the user. */
  constructor(address: string, client: string) {
    const url = new URL(/^https?:\/\//i.test(address) ? address : `http://${address}`)
    if (url.protocol === 'http:' && !url.port && !/^https?:\/\//i.test(address)) url.port = '8123'
    this.origin = url.origin
    this.client = client
  }

  /** Throws if this isn't a Home Assistant. */
  async probe(): Promise<void> {
    let reply: Response
    try {
      reply = await fetch(`${this.origin}/manifest.json`, { signal: AbortSignal.timeout(6000) })
    } catch (e) {
      throw unreachable(e, this.origin)
    }
    const said = (await reply.json().catch(() => null)) as { short_name?: string; name?: string } | null
    if (!/home ?assistant/i.test(`${said?.name} ${said?.short_name}`))
      throw new Refused(`${this.origin} isn’t Home Assistant.`, 'not-home-assistant')
  }

  signInUrl(state: string): string {
    const query = new URLSearchParams({
      response_type: 'code',
      client_id: this.client,
      redirect_uri: `${this.client}signed-in`,
      state,
    })
    return `${this.origin}/auth/authorize?${query}`
  }

  private async token(form: Record<string, string>): Promise<void> {
    const reply = await fetch(`${this.origin}/auth/token`, {
      method: 'POST',
      body: new URLSearchParams({ ...form, client_id: this.client }),
      signal: AbortSignal.timeout(10_000),
    }).catch((e) => {
      throw unreachable(e, this.origin)
    })
    if (!reply.ok) throw ENDED()
    const said = (await reply.json()) as { access_token: string; refresh_token?: string; expires_in: number }
    this.access = said.access_token
    this.refresh = said.refresh_token ?? this.refresh
    this.until = Date.now() + (said.expires_in - 60) * 1000
  }

  signIn = (code: string) => this.token({ grant_type: 'authorization_code', code })

  async signOut(): Promise<void> {
    const token = this.refresh
    this.refresh = this.access = ''
    this.drop()
    if (!token) return
    const body = new URLSearchParams({ token, action: 'revoke' })
    await fetch(`${this.origin}/auth/token`, { method: 'POST', body, signal: AbortSignal.timeout(4000) }).catch(
      () => {},
    )
  }

  private async bearer(): Promise<string> {
    if (Date.now() > this.until) await this.token({ grant_type: 'refresh_token', refresh_token: this.refresh })
    return this.access
  }

  async api<T>(method: string, path: string, body?: unknown, wait = 20_000, again = false): Promise<T> {
    const token = await this.bearer()
    const since = Date.now()
    const request = `${method} ${path.replace(/\?.*/, '')}`
    const reply = await fetch(`${this.origin}/api/${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: 'error',
      signal: AbortSignal.timeout(wait),
    }).catch((e) => {
      const why = unreachable(e, this.origin)
      this.told(request, (e as Error).name === 'TimeoutError' ? 'timeout' : why.message, since)
      throw why
    })
    // It is asked for the machines every few seconds, so of the questions only those are here that went wrong.
    if (!reply.ok || method !== 'GET') this.told(request, reply.status, since)
    else this.quiet.delete(request)
    const said = (await reply.json().catch(() => null)) as (T & { message?: string }) | null
    if (reply.status === 401) {
      // Someone ended the sign-in in Home Assistant, which this computer's clock knows nothing about.
      if (again) throw ENDED()
      if (this.access === token) this.until = 0
      return this.api(method, path, body, wait, true)
    }
    if (!reply.ok) throw new Refused(said?.message ?? `Home Assistant answered ${reply.status}`, String(reply.status))
    return said as T
  }

  /** The same answer again, as while Home Assistant restarts, isn't written again. */
  private quiet = new Map<string, string>()
  private told(request: string, answer: string | number, since: number): void {
    const failed = typeof answer === 'string' || answer >= 400
    if (failed && this.quiet.get(request) === String(answer)) return
    if (failed) this.quiet.set(request, String(answer))
    else this.quiet.delete(request)
    event(
      failed ? 'WARNING' : 'INFO',
      'home_assistant',
      failed ? 'Home Assistant didn’t do it' : 'Home Assistant did it',
      {
        request,
        answer,
        ms: Date.now() - since,
      },
    )
  }

  private drop(): void {
    void this.socket?.then((s) => s.close()).catch(() => {})
    this.socket = undefined
  }

  private open(): Promise<WebSocket> {
    this.socket ??= (async () => {
      const token = await this.bearer()
      const socket = new WebSocket(`${this.origin.replace(/^http/, 'ws')}/api/websocket`)
      await new Promise<void>((done, fail) => {
        const lost = () => {
          this.socket = undefined
          const e = new Refused(`The connection to ${this.origin} was lost.`, 'unreachable')
          fail(e)
          for (const w of this.waiting.values()) w.fail(e)
          this.waiting.clear()
        }
        socket.onclose = lost
        socket.onerror = lost
        socket.onmessage = ({ data }) => {
          const said = JSON.parse(String(data)) as Reply
          if (said.type === 'auth_required') socket.send(JSON.stringify({ type: 'auth', access_token: token }))
          else if (said.type === 'auth_ok') done()
          else if (said.type === 'auth_invalid') fail(ENDED())
          else if (said.type === 'result') {
            const w = this.waiting.get(said.id)
            this.waiting.delete(said.id)
            if (said.success) w?.done(said.result)
            else w?.fail(new Refused(said.error?.message ?? 'Home Assistant refused', said.error?.code))
          }
        }
      })
      return socket
    })()
    this.socket.catch(() => {
      this.socket = undefined
    })
    return this.socket
  }

  async ask<T>(type: string, data: Record<string, unknown> = {}, ms = 30_000): Promise<T> {
    const since = Date.now()
    const socket = await this.open().catch((e: Error) => {
      this.told(type, e.message, since)
      throw e
    })
    const id = this.next++
    return new Promise<T>((done, fail) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        this.told(type, 'timeout', since)
        fail(new Refused('Home Assistant took too long.', 'timeout'))
      }, ms)
      this.waiting.set(id, {
        done: (r) => {
          clearTimeout(timer)
          done(r as T)
        },
        fail: (e) => {
          clearTimeout(timer)
          this.told(type, `${(e as Refused).code ?? ''} ${e.message}`.trim(), since)
          fail(e)
        },
      })
      socket.send(JSON.stringify({ id, type, ...data }))
    })
  }

  async overview(): Promise<Overview> {
    const [config, user, devices] = await Promise.all([
      this.api<{ version: string; components: string[] }>('GET', 'config'),
      this.ask<{ is_admin: boolean }>('auth/current_user'),
      this.ask<
        {
          id: string
          name: string | null
          name_by_user: string | null
          manufacturer: string | null
          model: string | null
          identifiers: [string, string][]
        }[]
      >('config/device_registry/list'),
    ])
    const ways: Way[] = [...(['marketplace', 'hacs'] as const).filter((w) => config.components.includes(w)), 'folder']
    const phones = devices
      .filter((d) => d.identifiers.some(([domain]) => domain === 'mobile_app'))
      // The app for the Mac is one of these too, and doesn't show running cycles.
      .filter((d) => !/mac/i.test(d.model ?? ''))
      .map((d) => ({ id: d.id, name: d.name_by_user ?? d.name ?? 'Phone' }))
    const adapters = user.is_admin
      ? await this.ask<{ adapters: { enabled: boolean; ipv4: { address: string }[] }[] }>('network').then(
          (n) => n.adapters,
          () => [],
        )
      : []
    const own = adapters.filter((a) => a.enabled).flatMap((a) => a.ipv4.map((i) => i.address))
    const integration = user.is_admin ? await this.integration() : 'missing'
    const settings = integration === 'on' ? await this.api<Settings>('GET', `${COMPONENT}/settings`) : null
    const has = (component: string) => config.components.includes(component)
    return {
      version: config.version,
      admin: user.is_admin,
      supervised: has('hassio'),
      mqtt: has('mqtt'),
      settings,
      integration,
      ways,
      phones,
      own,
    }
  }

  async integration(): Promise<Integration> {
    try {
      const said = await this.api<{ new?: unknown }>('GET', `${COMPONENT}/appliances`)
      return said.new === undefined ? 'old' : 'on'
    } catch (e) {
      const { code } = e as Refused
      if (code !== '404' && code !== '503') throw e
    }
    // Home Assistant looks for new integrations only when it starts, but for their files whenever it is asked for one.
    const flow = await this.api<Flow>('POST', 'config/config_entries/flow', { handler: COMPONENT }).catch(
      (e: Refused) => e,
    )
    if (flow instanceof Error) return flow.code === '404' ? 'missing' : 'waiting'
    if (flow.type === 'abort') return flow.reason === 'already_configured' ? 'waiting' : 'old'
    await this.api('DELETE', `config/config_entries/flow/${flow.flow_id}`).catch(() => {})
    return 'off'
  }

  /** `approve` shows the code that connects GitHub to the Marketplace; it is called again with null when that is done. */
  async install(
    way: Way,
    folder: string,
    approve: (github: { url: string; code: string } | null) => void,
    signal: AbortSignal,
  ): Promise<void> {
    if (way === 'folder') return copyTo(folder)
    const [add, list, install] =
      way === 'marketplace'
        ? ['marketplace/repositories/add', 'marketplace/repositories/list', 'marketplace/repository/install']
        : ['hacs/repositories/add', 'hacs/repositories/list', 'hacs/repository/download']
    if (way === 'marketplace') {
      const info = await this.ask<{
        github_connected: boolean
        warning_accepted: boolean
        disabled_reason: string | null
      }>('marketplace/info')
      if (info.disabled_reason)
        throw new Refused(`The Marketplace is off in this Home Assistant (${info.disabled_reason}).`)
      // The page shows the text of this warning next to the button.
      if (!info.warning_accepted) await this.ask('marketplace/warning/accept')
      if (!info.github_connected) await this.connectGitHub(approve, signal)
    }
    const find = async () =>
      (await this.ask<Repository[]>(list, { categories: ['integration'] })).find(
        (r) => r.full_name.toLowerCase() === REPOSITORY,
      )
    if (!(await find())) await this.ask(add, { repository: REPOSITORY, category: 'integration' }, 60_000)
    let found = await find()
    for (let i = 0; !found && i < 20; i++) {
      await sleep(1000, undefined, { signal })
      found = await find()
    }
    if (!found) throw new Refused('Home Assistant took the repository but doesn’t list it. Try again in a minute.')
    await this.ask(install, { repository: found.id }, 120_000)
  }

  private async connectGitHub(
    approve: (github: { url: string; code: string } | null) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const { flow_id } = await this.ask<{ flow_id: string }>('marketplace/github/connect')
    const path = `config/config_entries/flow/${flow_id}`
    try {
      const { type, description_placeholders: shown } = await this.api<Flow>('POST', path, {})
      if (type !== 'progress' || !shown?.url || !shown.code)
        throw new Refused('GitHub gave no code. Try again in a minute.')
      if (new URL(shown.url).origin !== 'https://github.com')
        throw new Refused('The address for the code isn’t GitHub’s.')
      approve({ url: shown.url, code: shown.code })
      for (;;) {
        await sleep(3000, undefined, { signal })
        if ((await this.ask<{ github_connected: boolean }>('marketplace/info')).github_connected) return
        // The flow is gone once GitHub has said no, or the code is too old.
        await this.api('GET', path).catch((e: Refused) => {
          if (e.code === '404') throw new Refused('GitHub didn’t approve it in time. Try again.')
          throw e
        })
      }
    } finally {
      approve(null)
      if (signal.aborted) await this.api('DELETE', path).catch(() => {})
    }
  }

  async restart(signal: AbortSignal): Promise<void> {
    const { result, errors } = await this.api<{ result: string; errors: string | null }>(
      'POST',
      'config/core/check_config',
    )
    if (result !== 'valid')
      throw new Refused(`Home Assistant’s own configuration has an error, so it wasn’t restarted: ${errors}`, 'config')
    // It may be gone before it answers.
    await this.api('POST', 'services/homeassistant/restart', {}).catch(() => {})
    await this.comeBack(signal)
  }

  private async comeBack(signal: AbortSignal): Promise<void> {
    const started = Date.now()
    this.drop()
    let gone = false
    while (Date.now() - started < 6 * 60_000) {
      await sleep(1500, undefined, { signal })
      const state = await this.api<{ state: string }>('GET', 'config').then(
        (c) => c.state,
        () => null,
      )
      gone ||= state !== 'RUNNING'
      if (gone && state === 'RUNNING') return
    }
    throw new Refused('Home Assistant hasn’t come back after 6 minutes. Look at it, then try again.', 'unreachable')
  }

  /** The proxy whose X-Forwarded-For it refused last. Its own log has the address as it sees it, which can be Docker's.
   * `here`: this version can be told to trust it from here. */
  async untrustedProxy(): Promise<{ address: string; here: boolean } | null> {
    const log = await this.ask<{ message: string[]; timestamp: number }[]>('system_log/list').catch(() => [])
    const refused = log
      .flatMap(({ message, timestamp }) => message.map((text) => ({ text, timestamp })))
      .sort((a, b) => b.timestamp - a.timestamp)
      .map(({ text }) => /(?:reverse proxy was received from|from an untrusted proxy) ([\da-f.:]+)/i.exec(text)?.[1])
      .find(Boolean)
    if (!refused) return null
    const here = await this.ask('http/config').then(
      () => true,
      () => false,
    )
    return { address: refused.replace(/^::ffff:/, '').replace(/[.:]$/, ''), here }
  }

  async trustProxy(address: string, signal: AbortSignal): Promise<void> {
    type Http = { use_x_forwarded_for?: boolean; trusted_proxies?: string[]; [key: string]: unknown }
    const { stable } = await this.ask<{ stable: Http }>('http/config')
    const { created_at: _, error: __, error_message: ___, ...config } = stable
    const { restart } = await this.ask<{ restart: boolean }>('http/config/configure', {
      config: {
        ...config,
        use_x_forwarded_for: true,
        trusted_proxies: [...new Set([...(config.trusted_proxies ?? []), address])],
      },
    })
    if (!restart) return
    await this.comeBack(signal)
    // It takes the old settings back after five minutes, unless someone who still reaches it says that they work.
    await this.ask('http/config/promote')
  }

  async turnOn(): Promise<void> {
    const flow = await this.api<Flow>('POST', 'config/config_entries/flow', { handler: COMPONENT })
    if (flow.type !== 'form') throw new Refused(`LG Laundry can’t be turned on: ${flow.reason ?? flow.type}`)
    await this.api('POST', `config/config_entries/flow/${flow.flow_id}`, {})
  }

  /** What LG Laundry's own log has, and how it sees the machines. */
  async diagnostics(): Promise<string> {
    const [entry] = await this.api<{ entry_id: string; state: string }[]>(
      'GET',
      `config/config_entries/entry?domain=${COMPONENT}`,
    )
    if (!entry) return 'LG Laundry isn’t in Home Assistant yet.'
    const { home_assistant, integration_manifest, data } = await this.api<{
      home_assistant: { version: string; installation_type: string }
      integration_manifest: { version: string }
      data: { server: string; appliances: Record<string, unknown>[]; not_configured: unknown[]; log: string[] }
    }>('GET', `diagnostics/config_entry/${entry.entry_id}`)
    const { version, installation_type } = home_assistant
    const machines = data.appliances.map(({ info: _, records: __, frames: ___, settings: ____, ...rest }) =>
      JSON.stringify(rest),
    )
    return [
      `LG Laundry ${integration_manifest.version} (${data.server}, ${entry.state}) in Home Assistant ${version}, ${installation_type}. Not added yet: ${JSON.stringify(data.not_configured)}`,
      ...data.log,
      ...machines,
    ].join('\n')
  }

  appliances = () => this.api<{ appliances: Machine[]; new: NewMachine[] }>('GET', `${COMPONENT}/appliances`)
  configure = (settings: Partial<Settings>) => this.api('PUT', `${COMPONENT}/settings`, settings)
  /** What the user's own proxy or broker needs. It isn't kept here, and never logged. */
  certificate = () => this.api<Certificate>('GET', `${COMPONENT}/certificate`)
  add = (id: string, name: string, type: Kind) =>
    this.api('PUT', `${COMPONENT}/appliances/${encodeURIComponent(id)}`, { name, type })
  remove = (id: string) => this.api('DELETE', `${COMPONENT}/appliances/${encodeURIComponent(id)}`)
  /** Its status records after number `after`. `fresh`: the machine is asked for its status right away. */
  records = (id: string, after: number, fresh = false) =>
    this.api<Records>(
      'GET',
      `${COMPONENT}/appliances/${encodeURIComponent(id)}/records?after=${after}${fresh ? '&fresh' : ''}`,
    )
  /** `replace`: what is there now stays next to it, whatever it is. */
  saveModel = (file: Partial<ModelFile>, replace = false) =>
    this.api<{ file: string }>('POST', `${COMPONENT}/model${replace ? '?replace' : ''}`, file)
  /** The user's own model file. */
  ownModel = (model: string) =>
    this.api<Pick<ModelFile, 'fields'> & Partial<Own>>('GET', `${COMPONENT}/model?model=${encodeURIComponent(model)}`)
  forgetModel = (model: string) => this.api('DELETE', `${COMPONENT}/model?model=${encodeURIComponent(model)}`)
  /** null: off */
  liveActivity = (open: string | null) => this.api('PUT', `${COMPONENT}/live_activity`, { open })
  /** A made-up cycle on a phone. Throws Refused '404' if this version only has the one below. */
  startSample = (phone: string, appliance: Kind) =>
    this.api<Sample>('POST', `${COMPONENT}/preview`, { device_id: phone, appliance })
  sample = () => this.api<Sample>('GET', `${COMPONENT}/preview`)
  sampleStep = (step: number) => this.api<Sample>('PUT', `${COMPONENT}/preview`, { step })
  /** It is answered when the whole cycle was played: at least a minute, and another one if the device is slow. */
  playSample = (phone: string, appliance: Kind) =>
    this.api('POST', `services/${COMPONENT}/preview_live_activity`, { device_id: phone, appliance }, 240_000)

  /** A dashboard of its own, so that none of the user's is changed. */
  async dashboard(machines: Machine[]): Promise<string> {
    const path = 'lg-laundry'
    const there = await this.ask<{ url_path: string }[]>('lovelace/dashboards/list')
    if (!there.some((d) => d.url_path === path))
      await this.ask('lovelace/dashboards/create', {
        url_path: path,
        title: 'Laundry',
        icon: 'mdi:washing-machine',
        show_in_sidebar: true,
        require_admin: false,
      })
    const cards = machines.map((m) => ({
      type: 'custom:laundry-machine-card',
      kind: m.type,
      prefix: m.prefix,
      name: m.name,
    }))
    await this.ask('lovelace/config/save', {
      url_path: path,
      config: {
        views: [
          {
            title: 'Laundry',
            type: 'sections',
            max_columns: 2,
            sections: cards.map((c) => ({ type: 'grid', cards: [c] })),
          },
        ],
      },
    })
    return `${this.origin}/${path}`
  }
}

/** For Home Assistant on this computer, or with its folder shared on the network. */
export function copyTo(folder: string): void {
  if (!folder) throw new Refused('Enter the folder that has configuration.yaml in it.', 'folder')
  if (!existsSync(join(folder, 'configuration.yaml')))
    throw new Refused(
      `There is no configuration.yaml in ${folder}. It has to be Home Assistant’s configuration folder.`,
      'folder',
    )
  cpSync(SOURCE, join(folder, 'custom_components', COMPONENT), {
    recursive: true,
    filter: (f) => !f.includes('__pycache__'),
  })
}
