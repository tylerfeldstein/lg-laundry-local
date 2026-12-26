// The setup's server and its jobs, with stand-ins for Home Assistant and the network.

import { mkdtempSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { Problem } from '../src/check.ts'
import { config } from '../src/config.ts'
import { modelFile } from '../src/decoding/models.ts'
import { type Parts, real } from '../src/web/engine.ts'
import { HomeAssistant, type Machine, Refused, type Settings } from '../src/web/home.ts'
import { serve } from '../src/web/server.ts'
import { Simulated } from './panel.ts'

const KEY = 'a-key-for-the-tests'
const HOME = '192.168.1.20'
const PROXY = '192.168.1.30'
const BROKER = '192.168.1.40'
const NAME = 'common.lgthinq.com'
const running: Awaited<ReturnType<typeof serve>>[] = []

afterEach(async () => {
  for (const { server, engine } of running.splice(0)) {
    await engine.close()
    server.closeAllConnections()
    server.close()
  }
})

function parts(more: Partial<Parts> = {}, home: Partial<Record<keyof HomeAssistant, unknown>> = {}): Parts {
  const settings: Settings = { mqtt_server: null, mqtt_host: null, https_port: null, yaml: false }
  const machines: Machine[] = []
  return {
    ...real,
    home: (address, client) =>
      ({
        origin: new URL(address).origin,
        probe: async () => {},
        signInUrl: (state: string) => `${client}signed-in?code=1&state=${state}`,
        signIn: async () => {},
        signOut: async () => {},
        overview: async () => ({
          version: '2026.12.3',
          admin: true,
          supervised: false,
          mqtt: true,
          settings,
          integration: 'on',
          ways: [],
          own: ['172.18.0.5', HOME],
          phones: [],
        }),
        restart: async () => {},
        configure: async (now: Partial<Settings>) => void Object.assign(settings, now),
        appliances: async () => ({ appliances: machines, new: [] }),
        ...home,
      }) as unknown as HomeAssistant,
    checkHome: async () => {},
    ...more,
  }
}

async function start(used = parts()) {
  const it = await serve(0, KEY, false, used)
  running.push(it)
  const { port } = it.server.address() as AddressInfo
  const base = `http://127.0.0.1:${port}`
  const post = (path: string, body: unknown = {}, headers: Record<string, string> = { 'x-key': KEY }) =>
    fetch(`${base}/api/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
  const { engine } = it
  const job = async (name: string, body: unknown = {}) => {
    const reply = await post(name, body)
    await vi.waitFor(() => expect(engine.state.job).toBeNull())
    return reply.ok ? engine.state.error : ((await reply.json()) as { message: string })
  }
  const signIn = async (url = `http://${HOME}:8123`) => {
    const { go } = (await (await post('sign-in', { url })).json()) as { go: string }
    return fetch(go, { redirect: 'manual' })
  }
  return { ...it, base, port, post, job, signIn }
}

/** With headers that fetch doesn't let one set. */
const raw = (port: number, path: string, headers: Record<string, string>) =>
  new Promise<number>((done, fail) => {
    request({ host: '127.0.0.1', port, path, headers }, (res) => {
      res.resume()
      done(res.statusCode ?? 0)
    })
      .on('error', fail)
      .end()
  })

describe('only this page gets in', () => {
  it('needs the key', async () => {
    const { base, post } = await start()
    expect((await post('homes', {}, {})).status).toBe(403)
    expect((await post('homes', {}, { 'x-key': 'another' })).status).toBe(403)
    expect((await fetch(`${base}/api/log`)).status).toBe(403)
    expect((await fetch(`${base}/api/state?key=another`)).status).toBe(403)
    expect((await fetch(`${base}/api/log?key=${KEY}`)).status).toBe(200)
  })

  it('runs the jobs it knows, and nothing else', async () => {
    const { post, job } = await start()
    expect(await job('look')).toBeNull()
    expect((await post('constructor')).status).toBe(404)
  })

  it('answers only to its address, not to a name that leads here', async () => {
    const { port } = await start()
    expect(await raw(port, `/api/log?key=${KEY}`, { host: `evil.example:${port}` })).toBe(403)
    expect(await raw(port, `/api/log?key=${KEY}`, { host: `localhost:${port}` })).toBe(403)
  })

  it('listens on this computer only', async () => {
    const { server } = await start()
    expect((server.address() as AddressInfo).address).toBe('127.0.0.1')
  })

  it('gives the key only after the sign-in that was started here', async () => {
    const { base, signIn, engine } = await start()
    const stranger = await fetch(`${base}/signed-in?code=1&state=guess`, { redirect: 'manual' })
    expect(stranger.headers.get('location')).toBe('/')
    expect(engine.state.home).toBeNull()
    expect((await signIn()).headers.get('location')).toBe(`/#${KEY}`)
    expect(engine.state.home?.version).toBe('2026.12.3')
    const again = await fetch(`${base}/signed-in?code=1&state=`, { redirect: 'manual' })
    expect(again.headers.get('location')).toBe('/')
  })

  it('hands over the certificate only to the page, and keeps it out of the state and the log', async () => {
    const files = { certificate: 'PEM of the certificate', key: 'PEM of the key' }
    const { base, port, post, signIn, engine } = await start(parts({}, { certificate: async () => files }))
    expect((await post('certificate')).status).toBe(409)
    await signIn()
    const strange = await fetch(`${base}/api/certificate`, { method: 'POST', body: '{}' })
    expect(strange.status).toBe(403)
    const reply = await post('certificate')
    expect(reply.headers.get('cache-control')).toBe('no-store')
    expect(await reply.json()).toEqual(files)
    expect(JSON.stringify(engine.state)).not.toContain(files.key)
    expect(await (await fetch(`http://127.0.0.1:${port}/api/log?key=${KEY}`)).text()).not.toContain(files.key)
  })

  it('says what to do when the integration is too old to hand over the certificate', async () => {
    const certificate = async () => {
      throw new Refused('404', '404')
    }
    const { post, signIn } = await start(parts({}, { certificate }))
    await signIn()
    expect(await (await post('certificate')).json()).toMatchObject({ message: expect.stringContaining('Update it') })
  })

  it('gives no file from outside of the page', async () => {
    const { port } = await start()
    for (const path of [
      '/../package.json',
      '/%2e%2e/package.json',
      '/..%2fpackage.json',
      '/../src/web/server.ts',
      '//etc/passwd',
    ])
      expect(await raw(port, path, { host: `127.0.0.1:${port}` }), path).toBe(404)
  })

  it('goes on after any request, which every website can send', async () => {
    const { port, engine } = await start()
    const headers = { host: `127.0.0.1:${port}` }
    for (const path of ['//', 'http://[', '//[', '/%', '/signed-in?code=%&state=%'])
      expect([302, 400, 404], path).toContain(await raw(port, path, headers))
    vi.spyOn(engine, 'log').mockRejectedValue(new Error('no such file'))
    expect(await raw(port, `/api/log?key=${KEY}`, headers)).toBe(500)
    expect(await raw(port, '/x.js', headers)).toBe(404)
  })

  it('refuses what is too long, no JSON, or no job', async () => {
    const { base, post } = await start()
    expect((await post('sign-in', { url: 'x'.repeat(5000) })).status).toBe(409)
    const broken = await fetch(`${base}/api/check`, { method: 'POST', headers: { 'x-key': KEY }, body: '{' })
    expect(broken.status).toBe(409)
    expect((await post('constructor')).status).toBe(404)
    expect((await post('install', { way: 'rm' })).status).toBe(409)
  })
})

describe('the jobs', () => {
  it('offers Home Assistant’s addresses and chooses none', async () => {
    const { signIn, engine } = await start()
    await signIn()
    expect(engine.state.address).toBe('')
    expect(engine.state.candidates.map((c) => [c.address, c.why])).toEqual([
      [HOME, 'opened'],
      ['172.18.0.5', 'reported'],
    ])
  })

  it('makes one record without a proxy, and two with one on another computer', async () => {
    const { signIn, job, engine } = await start()
    await signIn()
    expect(await job('connection', { own: HOME, front: '', brokerAddress: '' })).toBeNull()
    expect(engine.state.connection.ok).toBe(true)
    expect(engine.state.records).toEqual([{ name: NAME, address: HOME }])
    await job('settings', { own: HOME, front: PROXY, brokerAddress: '', broker: '', proxy: true })
    expect(engine.state.records).toEqual([
      { name: NAME, address: PROXY },
      { name: 'lg-mqtt.home.arpa', address: HOME },
    ])
    expect(engine.state.home?.settings).toMatchObject({ https_port: 0, mqtt_host: 'lg-mqtt.home.arpa' })
    expect(engine.state.connection.ok).toBe(false)
  })

  it('takes a proxy and a broker that are each on a computer of their own', async () => {
    const { signIn, job, engine } = await start()
    await signIn()
    const broker = 'mqtt.home.arpa:8883'
    await job('settings', { own: HOME, front: PROXY, brokerAddress: BROKER, broker, proxy: true })
    expect(engine.state.records).toEqual([
      { name: NAME, address: PROXY },
      { name: 'mqtt.home.arpa', address: BROKER },
    ])
    expect(await job('connection', { own: HOME, front: PROXY, brokerAddress: BROKER })).toBeNull()
    expect(engine.state.records[1]).toEqual({ name: 'mqtt.home.arpa', address: BROKER })
  })

  it('refuses addresses outside of the network', async () => {
    const { signIn, job, engine } = await start()
    await signIn()
    for (const own of ['8.8.8.8', '192.168.1', 'https://home', 'home:8123', ''])
      expect(await job('connection', { own, front: '', brokerAddress: '' }), own).toHaveProperty('message')
    expect(engine.state.connection.ok).toBe(false)
  })

  it('takes names for the addresses, and makes the records with the addresses they lead to', async () => {
    const at: Record<string, string> = { 'ha.home.arpa': HOME, 'proxy.home.arpa': PROXY, 'same.home.arpa': HOME }
    at['far.example.com'] = '203.0.113.9'
    at['self.home.arpa'] = '127.0.1.1'
    const addressOf = async (name: string) => at[name] ?? Promise.reject(new Error('ENOTFOUND'))
    const { signIn, job, engine } = await start(parts({ addressOf }))
    await signIn()
    const settings = { brokerAddress: '', broker: '', proxy: true }
    await job('settings', { ...settings, own: 'ha.home.arpa', front: 'proxy.home.arpa' })
    expect(engine.state.address).toBe(HOME)
    expect(engine.state.records).toEqual([
      { name: NAME, address: PROXY },
      { name: 'lg-mqtt.home.arpa', address: HOME },
    ])
    expect(engine.state.names).toEqual({ 'ha.home.arpa': HOME, 'proxy.home.arpa': PROXY })
    // The proxy's name leads to the system that runs Home Assistant, so one record is enough.
    await job('settings', { ...settings, own: HOME, front: 'same.home.arpa' })
    expect(engine.state.records).toEqual([{ name: NAME, address: HOME }])
    expect(engine.state.home?.settings?.mqtt_host).toBeNull()
    expect(await job('connection', { own: HOME, front: 'same.home.arpa', brokerAddress: '' })).toBeNull()
    expect(engine.state.connection.ok).toBe(true)
    for (const [own, said] of [
      ['nowhere.home.arpa', 'can’t find nowhere.home.arpa'],
      ['far.example.com', 'leads to 203.0.113.9'],
      ['self.home.arpa', 'leads to 127.0.1.1'],
    ] as const)
      expect(await job('connection', { own, front: '', brokerAddress: '' })).toHaveProperty(
        'text',
        expect.stringContaining(said),
      )
    // The page would still say that the connection works.
    expect(engine.state.connection.ok).toBe(false)
  })

  it('keeps the checked record when only the connection is tested again, and not with another address', async () => {
    const { signIn, job, engine } = await start()
    await signIn()
    await job('connection', { own: HOME, front: '', brokerAddress: '' })
    await job('check')
    expect(engine.state.checked).toBe(true)
    await job('connection', { own: HOME, front: '', brokerAddress: '' })
    expect(engine.state.checked).toBe(true)
    await job('connection', { own: '192.168.1.21', front: '', brokerAddress: '' })
    expect(engine.state.checked).toBe(false)
  })

  it('names the proxy that Home Assistant doesn’t trust, and has it trusted', async () => {
    let trusted = ''
    const home = {
      untrustedProxy: async () => ({ address: PROXY, here: true }),
      trustProxy: async (address: string) => {
        trusted = address
      },
    }
    const checkHome = async () => {
      if (!trusted) throw new Problem('answers 400', 'forwarded')
    }
    const { signIn, job, engine } = await start(parts({ checkHome }, home))
    await signIn()
    expect(await job('trust')).toHaveProperty('message')
    expect(await job('connection', { own: HOME, front: PROXY, brokerAddress: '' })).toMatchObject({ help: 'forwarded' })
    expect(engine.state.untrusted?.address).toBe(PROXY)
    expect(await job('trust')).toBeNull()
    expect(trusted).toBe(PROXY)
    expect(engine.state.untrusted).toBeNull()
    expect(engine.state.connection.ok).toBe(true)
  })

  it('plays a sample cycle one step at a time', async () => {
    const steps = [
      { state: 'washing', left: 42 },
      { state: 'spinning', left: 9 },
    ]
    let sample = { appliance: 'washer', steps, step: 0, reported: true, over: false }
    const sampleStep = async (step: number) => {
      const over = step >= steps.length
      sample = { ...sample, step: over ? sample.step : step, over }
      return sample
    }
    const { signIn, job, engine } = await start(parts({}, { startSample: async () => sample, sampleStep }))
    await signIn()
    expect(await job('preview-step')).toMatchObject({ text: 'No sample is running.' })
    expect(await job('preview', { phone: 'phone', type: 'washer' })).toBeNull()
    expect(engine.state.sample).toMatchObject({ step: 0, over: false })
    await job('preview-step')
    expect(engine.state.sample).toMatchObject({ step: 1, over: false })
    await job('preview-step', { finish: true })
    expect(engine.state.sample).toMatchObject({ over: true })
  })

  it('lets an older integration play the whole sample by itself', async () => {
    const startSample = async () => {
      throw new Refused('Not found', '404')
    }
    const played: unknown[] = []
    const playSample = async (...input: unknown[]) => void played.push(input)
    const { signIn, job, engine } = await start(parts({}, { startSample, playSample }))
    await signIn()
    expect(await job('preview', { phone: 'phone', type: 'dryer' })).toBeNull()
    expect(played).toEqual([['phone', 'dryer']])
    expect(engine.state.sample).toMatchObject({ steps: [], over: true })
  })

  it('runs one at a time, and forgets everything after signing out', async () => {
    let go = () => {}
    const findHomes = () => new Promise<[]>((done) => (go = () => done([])))
    const { signIn, post, job, engine } = await start(parts({ mdns: { ...real.mdns, findHomes } }))
    await signIn()
    await post('homes')
    expect((await post('check')).status).toBe(409)
    go()
    await vi.waitFor(() => expect(engine.state.job).toBeNull())
    await job('sign-out')
    expect(engine.state).toMatchObject({ home: null, records: [], candidates: [], address: '' })
    expect(await job('finish', { dashboard: true, liveActivity: false })).toMatchObject({ help: 'signed-out' })
  })
})

describe('a sign-in that Home Assistant ended', () => {
  /** Home Assistant, which takes the tokens in `valid`, and gives new ones out as long as it `renews`. */
  async function home(renews: boolean) {
    const valid = new Set<string>()
    const asked: string[] = []
    const it = { valid, asked, renews, keeps: true }
    let n = 0
    const server = createServer((req, res) => {
      asked.push(req.url ?? '')
      const say = (status: number, said: unknown) =>
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(said))
      if (req.url === '/auth/token') {
        if (n && !it.renews) return say(400, { error: 'invalid_grant' })
        n++
        if (it.keeps) valid.add(`Bearer ${n}`)
        return say(200, { access_token: String(n), refresh_token: 'r', expires_in: 1800 })
      }
      return valid.has(req.headers.authorization ?? '') ? say(200, { message: 'here' }) : say(401, null)
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    onTestFinished(() => void server.close())
    const ha = new HomeAssistant(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, 'http://127.0.0.1/')
    await ha.signIn('code')
    asked.length = 0
    return { ...it, ha, it }
  }

  it('is renewed once if that works, and nobody notices', async () => {
    const { ha, valid, asked } = await home(true)
    valid.clear()
    expect(await ha.api('GET', 'x')).toEqual({ message: 'here' })
    expect(asked).toEqual(['/api/x', '/auth/token', '/api/x'])
  })

  it('is said to have ended otherwise', async () => {
    const { ha, valid } = await home(false)
    valid.clear()
    await expect(ha.api('GET', 'x')).rejects.toMatchObject({ code: 'signed-out' })
  })

  it('isn’t renewed again and again', async () => {
    const { ha, it: now, valid, asked } = await home(true)
    valid.clear()
    now.keeps = false
    await expect(ha.api('GET', 'x')).rejects.toMatchObject({ code: 'signed-out' })
    expect(asked).toHaveLength(3)
  })
})

describe('the codes of a machine', () => {
  const MODEL = 'UDV_TI4441_US'
  const usual = config.capturesDir
  beforeEach(() => {
    config.capturesDir = mkdtempSync(join(tmpdir(), 'laundry-web-'))
  })
  afterEach(() => {
    rmSync(config.capturesDir, { recursive: true, force: true })
    config.capturesDir = usual
  })

  async function opened(more: Partial<Parts> = {}) {
    const file = modelFile(MODEL)?.file
    if (!file) throw new Error('no such model')
    const panel = new Simulated(file, 3)
    const about = { prefix: 'dryer', added_here: true, connected: true, state: 'idle', remaining: null, total: null }
    const machine = { ...about, id: 'the-id', name: 'Dryer', type: 'dryer', model: MODEL, model_file: MODEL }
    const saved: unknown[] = []
    const home = {
      appliances: async () => ({ appliances: [{ ...machine, listed: true, own_file: saved.length > 0 }], new: [] }),
      records: async (_: string, after: number) => {
        const data = Buffer.from(panel.rec).toString('hex')
        return { age: 0, last: 1, records: after ? [] : [{ number: 1, time: '2026-01-01T10:00:00Z', data }] }
      },
      saveModel: async (own: unknown) => void saved.push(own),
      forgetModel: async () => void saved.splice(0),
    }
    const it = await start(parts({ pace: 0.01, ...more }, home))
    await it.signIn()
    panel.set('course', 0x7b)
    expect(await it.job('codes', { id: 'the-id' })).toBeNull()
    const course = () => it.engine.state.codes?.view.settings.find((s) => s.key === 'course')
    return { ...it, saved, course }
  }

  it('are named, corrected, checked and undone from the page', async () => {
    const { job, engine, saved, course } = await opened()
    expect(course()).toMatchObject({ code: '0x7B', value: '' })
    expect(await job('code-answer', { key: 'course', value: 'Quilt' })).toBeNull()
    expect(course()?.value).toBe('Quilt')
    const id = engine.state.codes?.view.answers[0]?.id
    expect(await job('code-correct', { id, value: 'Rug' })).toBeNull()
    expect(course()?.value).toBe('Rug')
    await vi.waitFor(() => expect(saved.at(-1)).toMatchObject({ fields: { course: { values: { '0x7B': 'Rug' } } } }))
    expect(await job('code-remove', { id })).toBeNull()
    expect(course()?.value).toBe('')
    expect(await job('code-undo')).toBeNull()
    expect(await job('code-rename', { key: 'course', code: '0x7B', value: 'Mat' })).toBeNull()
    expect(await job('code-check', { key: 'course', code: '0x7B', right: true })).toBeNull()
    expect(course()?.codes.find((c) => c.now)).toMatchObject({ value: 'Mat', checked: 'yes' })
    expect(await job('code-add', { name: 'Night', what: 'switch' })).toBeNull()
    expect(await job('code-place', { key: 'night', field: { at: 14, bit: '0x20' } })).toBeNull()
    expect(engine.state.codes?.view.settings.find((s) => s.key === 'night')?.bytes).toEqual([14])
    expect(await job('code-drop', { key: 'night' })).toBeNull()
    expect(await job('code-skip', { task: 'switches', on: true })).toBeNull()
    expect(await job('forget-codes')).toBeNull()
    expect(saved).toEqual([])
    expect(engine.state.codes?.view.answers).toEqual([])
  })

  it('say what is wrong with the input, whatever the page sends', async () => {
    const { job, engine } = await opened()
    expect(await job('code-answer', { key: 'state', value: 'flying' })).toMatchObject({
      job: 'code-answer',
      text: 'Choose what the machine is doing.',
    })
    for (const [name, input] of [
      ['code-answer', { key: 'course' }],
      ['code-answer', { key: 'course', value: {} }],
      ['code-correct', { id: '1', value: 'x' }],
      ['code-place', { key: 'course', field: 'x' }],
      ['code-place', { key: 'course', field: { at: 5, when: 7 } }],
      ['code-check', { key: 'course', code: '0x7B' }],
    ] as const)
      expect(await job(name, input), name).not.toBeNull()
    expect(engine.state.codes?.view.canUndo).toBe(false)
  })

  it('stay as they are when another window opens them, and are sent when they are closed', async () => {
    const { job, engine, saved } = await opened()
    await job('code-rename', { key: 'course', code: '0x7B', value: 'Mat' })
    expect(await job('codes', { id: 'the-id' })).toBeNull()
    expect(engine.state.codes?.view.canUndo).toBe(true)
    expect(await job('codes', { id: '' })).toBeNull()
    expect(engine.state.codes).toBeNull()
    expect(saved).toHaveLength(1)
    expect(await job('code-undo')).toMatchObject({ text: 'Open the codes of a machine first.' })
  })

  it('are saved in their order while something else runs, and nothing else starts in between', async () => {
    let go = () => {}
    const findHomes = () => new Promise<[]>((done) => (go = () => done([])))
    const { post, engine } = await opened({ mdns: { ...real.mdns, findHomes } })
    await post('homes')
    const jobs: string[] = []
    engine.listen((s) => void (s.job && s.job !== jobs.at(-1) && jobs.push(s.job)))
    const sent = [
      ['code-answer', { key: 'course', value: 'Quilt', shown: engine.state.codes?.view.at }],
      ['code-rename', { key: 'course', code: '0x03', value: 'Coton' }],
      ['code-check', { key: 'course', code: '0x03', right: true, value: 'Coton' }],
    ] as const
    for (const [name, input] of sent) expect((await post(name, input)).status, name).toBe(200)
    expect((await post('look')).status).toBe(409)
    expect(jobs.filter((name) => name !== 'homes')).toEqual([])
    go()
    await vi.waitFor(() => expect(jobs.filter((name) => name !== 'homes')).toEqual(sent.map(([name]) => name)))
    await vi.waitFor(() => expect(engine.state.job).toBeNull())
    const course = engine.state.codes?.view.settings.find((s) => s.key === 'course')
    expect(course?.value).toBe('Quilt')
    expect(course?.codes.find((c) => c.code === '0x03')).toMatchObject({ value: 'Coton', checked: 'yes' })
  })

  it('answer to the buttons of what is wrong only while it is', async () => {
    const { job } = await opened()
    expect(await job('code-take-over')).toMatchObject({ job: 'code-take-over', text: expect.stringMatching(/no file/) })
    expect(await job('code-use-listed')).toMatchObject({
      job: 'code-use-listed',
      text: expect.stringMatching(/already/),
    })
  })

  it('hide what this setup knows of the home when they are offered', async () => {
    const { job, engine } = await opened()
    await job('code-answer', { key: 'course', value: 'Quilt' })
    const data = String(JSON.parse(engine.share({ label: 'DLEX4200B' }).text).samples.at(-1).data)
    // A Wi-Fi name that is in the status, byte by byte.
    engine.state.networks = { ...engine.state.networks, around: [{ ssid: data.slice(-12) }] } as never
    expect(engine.share({ label: 'DLEX4200B' }).text).not.toContain(data)
  })

  it('can be offered to the project', async () => {
    const { job, engine } = await opened()
    await job('code-answer', { key: 'course', value: 'Quilt' })
    const { name, text } = engine.share({ label: 'DLEX4200B' })
    expect(name).toBe(`${MODEL}.json`)
    expect(text).toContain('Quilt')
    expect(() => engine.share({})).toThrow('label is missing')
  })
})
