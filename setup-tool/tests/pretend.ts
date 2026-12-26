// The whole setup in the browser without Home Assistant, a DNS server or an appliance, to work on the page:
//   node tests/pretend.ts        or, with hot reload:   node src/web/dev.ts tests/pretend.ts
// PRETEND picks what goes wrong or differs, separated by commas: no-home, not-admin, old, docker, yaml, proxy, port,
// untrusted (with old-proxy-list: before 2026.12), new-model, state-only, unreadable, silent, no-record, other-dns, unifi, by-hand, two, not-arrived, no-phone,
// reconnects (at the end), and for the sample cycle: old-sample, no-card, silent-phone.
import { setTimeout as sleep } from 'node:timers/promises'
import { type Check, Problem } from '../src/check.ts'
import { knownModels, type ModelFile } from '../src/decoding/models.ts'
import { type Parts, real } from '../src/web/engine.ts'
import { type HomeAssistant, type Kind, type Machine, type Overview, Refused, type Settings } from '../src/web/home.ts'
import { main } from '../src/web/server.ts'
import type { Sample } from '../src/web/state.ts'
import { Simulated } from './panel.ts'

const has = (what: string) => (process.env.PRETEND ?? '').split(',').includes(what)
const HOME = '192.168.1.20'
const ID = '01234567-89ab-cdef-0123-456789abcdef'

const settings: Settings = {
  mqtt_server: null,
  mqtt_host: null,
  https_port: has('proxy') ? 0 : null,
  yaml: has('yaml'),
}
const now: Overview = {
  version: '2026.12.3',
  admin: !has('not-admin'),
  supervised: !has('docker'),
  mqtt: true,
  settings: null,
  integration: has('old') ? 'old' : 'missing',
  ways: has('docker') ? ['hacs', 'folder'] : ['marketplace', 'folder'],
  own: has('docker') ? ['172.18.0.5'] : [HOME],
  phones: has('no-phone') ? [] : [{ id: 'phone', name: 'My iPhone' }],
}
const machines: Machine[] = []

// The washer's panel. Its spin has a code that no model file has, and its course too after a while.
// With state-only it is of a model that is read like this one, but only its state and times.
const WASHER = has('state-only') ? 'T1789EFH_F' : 'F3P2CYUBE__'
const panel = new Simulated(knownModels().find((m) => m.models[0] === WASHER) as ModelFile, 1)
const records: { number: number; time: string; data: string }[] = []
const report = () => {
  const data = Buffer.from(panel.rec).toString('hex')
  if (records.at(-1)?.data !== data) records.push({ number: records.length + 1, time: new Date().toISOString(), data })
}
let own: Partial<ModelFile> | null = null
const codes = {
  records: async (_: string, after: number) => ({
    age: 0.5,
    last: records.length,
    records: records.filter((r) => r.number > after),
  }),
  saveModel: async (file: Partial<ModelFile>) => {
    await sleep(500)
    own = file
    for (const m of machines) Object.assign(m, { own_file: true, listed: true })
    return { file: 'lg_laundry_models/x.json' }
  },
  ownModel: async () => own,
  forgetModel: async () => {
    own = null
    for (const m of machines) Object.assign(m, { own_file: false, listed: !has('new-model') && !has('state-only') })
  },
}
if (!has('silent')) {
  panel.set('spin', 0x11)
  report()
  setInterval(report, 1000)
  setTimeout(() => panel.set('course', 0x7b), 6000)
}
let arrived = false
let record = false
let trusted = false

const home = (address: string, client: string) =>
  ({
    origin: new URL(address).origin,
    probe: () => sleep(300),
    signInUrl: (state: string) => `${client}signed-in?code=pretend&state=${state}`,
    signIn: () => sleep(500),
    signOut: async () => {},
    overview: async () => ({ ...now, settings: now.integration === 'on' ? settings : null }),
    install: async (way: string, _: string, approve: (g: { url: string; code: string } | null) => void) => {
      if (way === 'marketplace') approve({ url: 'https://github.com/login/device', code: 'ABCD-1234' })
      await sleep(4000)
      approve(null)
      now.integration = 'waiting'
    },
    restart: async () => {
      await sleep(3000)
      if (now.integration !== 'on') now.integration = 'off'
    },
    turnOn: async () => {
      now.integration = 'on'
    },
    certificate: async () => ({ certificate: 'the certificate\n', key: 'the key\n' }),
    configure: async (change: Partial<Settings>) => void Object.assign(settings, change),
    appliances: async () => ({
      appliances: structuredClone(machines),
      new: arrived && !machines.length ? [{ id: ID, type: 'washer', model: 'T1889EFHUW' }] : [],
    }),
    add: async (id: string, name: string, type: 'washer' | 'dryer') => {
      await sleep(800)
      const old = machines.find((m) => m.id === id)
      if (old) old.name = name
      else
        machines.push({
          added_here: true,
          id,
          name,
          type,
          model: has('new-model') || has('state-only') || has('unreadable') ? 'T1889EFHUW' : WASHER,
          prefix: name.toLowerCase(),
          connected: !has('slow'),
          state: 'washing',
          remaining: 42,
          total: 68,
          model_file: has('unreadable') ? null : WASHER,
          listed: !has('new-model') && !has('state-only') && !has('unreadable'),
          own_file: false,
        })
      const added = machines.find((m) => m.id === id)
      if (added && has('slow')) setTimeout(() => Object.assign(added, { connected: true, state: 'idle' }), 12_000)
    },
    remove: async (id: string) => {
      machines.splice(
        machines.findIndex((m) => m.id === id),
        1,
      )
    },
    ...codes,
    dashboard: async () => {
      await sleep(900)
      return `${new URL(address).origin}/lg-laundry`
    },
    liveActivity: async () => {
      if (!has('reconnects')) return
      for (const m of machines) m.connected = false
      setTimeout(() => {
        for (const m of machines) m.connected = true
      }, 9000)
    },
    untrustedProxy: async () => ({ address: '192.168.1.30', here: !has('old-proxy-list') }),
    trustProxy: async () => {
      await sleep(3000)
      trusted = true
    },
    startSample: async (_: string, appliance: Kind) => {
      if (has('old-sample')) throw new Refused('Not found', '404')
      if (has('no-card')) throw new Refused("This device can't show running cycles", '400')
      const steps = [
        { state: 'washing', left: 42 },
        { state: 'rinsing', left: 22 },
        { state: 'paused', left: 18 },
        { state: 'spinning', left: 9 },
      ]
      sample = { appliance, steps, step: 0, reported: false, over: false }
      if (!has('silent-phone')) setTimeout(() => (sample = { ...sample, reported: true }), 3000)
      return sample
    },
    sample: async () => sample,
    sampleStep: async (step: number) => {
      await sleep(400)
      const over = step >= sample.steps.length
      sample = { ...sample, step: over ? sample.step : step, over }
      return sample
    },
    playSample: () => sleep(6000),
  }) as unknown as HomeAssistant

let sample: Sample

const parts: Parts = {
  ...real,
  home,
  addressOf: async (name) => {
    if (name.startsWith('no')) throw new Error('ENOTFOUND')
    return name.startsWith('proxy') ? '192.168.1.30' : HOME
  },
  checkHome: async (passed = () => {}, known = {}) => {
    const step = async (check: Check, text: string) => {
      await sleep(500)
      passed(check, text)
    }
    await sleep(500)
    if (!known['common.lgthinq.com']) {
      if (!record || has('no-record'))
        throw new Problem('common.lgthinq.com is 203.0.113.9, which isn’t on your network', 'not-home')
      await step('dns', `common.lgthinq.com is ${HOME} (TTL 300)`)
    } else if (has('port')) throw new Problem(`nothing usable answers on ${HOME}, port 443 (ECONNREFUSED).`, 'port')
    else if (has('untrusted') && !trusted)
      throw new Problem('https://common.lgthinq.com/route answers 400', 'forwarded')
    await step('https', 'answers')
    await step('certificate', 'valid')
    await step('mqtt', 'accepts')
  },
  mdns: {
    ...real.mdns,
    findHomes: async () => {
      await sleep(1500)
      return has('no-home') ? [] : [{ name: 'Home', url: `http://${HOME}:8123`, address: HOME, version: '2026.12.3' }]
    },
  },
  dns: {
    ...real.dns,
    dnsServers: async () => {
      await sleep(800)
      return [{ address: '192.168.1.2', kind: has('unifi') ? 'unifi' : 'adguard', url: 'http://192.168.1.2' }]
    },
    askServer: async (server) => ({ server, answers: true, address: has('other-dns') ? HOME : null, ttl: 300 }),
    addRecord: async () => {
      await sleep(700)
      record = true
    },
  },
  wifi: {
    ...real.wifi,
    scan: async () => {
      await sleep(1200)
      if (has('by-hand')) return null
      return [
        { ssid: 'Home Wi-Fi', on24: true, security: 'WPA2_PSK' },
        { ssid: 'Home Wi-Fi 5G', on24: false, security: 'WPA2_PSK' },
        ...(has('no-machine') ? [] : [{ ssid: 'LGE_Washer_1a2b', on24: true, security: 'WPA2_PSK' as const }]),
        ...(has('open') ? [{ ssid: 'LG_Smart_Dryer2_open', on24: true, security: 'OPEN' as const }] : []),
        ...(has('two') ? [{ ssid: 'LGE_Dryer_3c4d', on24: true, security: 'WPA2_PSK' as const }] : []),
      ]
    },
    joinAppliance: async () => {
      await sleep(2500)
      return async () => true
    },
    rejoin: async () => true,
  },
  waitForAppliance: async (waiting) => {
    if (has('by-hand')) waiting()
    await sleep(has('by-hand') ? 20_000 : 300)
    return { destroy() {} } as never
  },
  setUp: async (_sock, _home, options) => {
    await sleep(1500)
    options?.stage?.('sending')
    await sleep(1500)
    options?.stage?.('left')
    if (has('not-arrived')) throw new Problem('The appliance hasn’t reached Home Assistant.', 'not-arrived')
    setTimeout(() => {
      arrived = true
    }, 5000)
    return { found: { id: ID, model: 'T1889EFHUW', type: 'washer' }, rejoined: true, keepsRegistration: false }
  },
}

await main(process.argv.includes('--dev'), parts)
