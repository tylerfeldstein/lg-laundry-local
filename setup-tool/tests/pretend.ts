// The whole setup in the browser without Home Assistant, a DNS server or an appliance, to work on the page:
//   node tests/pretend.ts        or, with hot reload:   node src/web/dev.ts tests/pretend.ts
// PRETEND picks what goes wrong or differs, separated by commas: no-home, not-admin, old, docker, yaml, proxy, port,
// untrusted (with old-proxy-list: before 2026.12), no-record, other-dns, unifi, by-hand, two, not-arrived, no-phone.
import { setTimeout as sleep } from 'node:timers/promises'
import { type Check, Problem } from '../src/check.ts'
import { type Parts, real } from '../src/web/engine.ts'
import type { HomeAssistant, Machine, Overview, Settings } from '../src/web/home.ts'
import { main } from '../src/web/server.ts'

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
          model: 'T1889EFHUW',
          prefix: name.toLowerCase(),
          connected: !has('slow'),
          state: 'washing',
          remaining: 42,
          total: 68,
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
    dashboard: async () => {
      await sleep(900)
      return `${new URL(address).origin}/lg-laundry`
    },
    liveActivity: async () => {},
    untrustedProxy: async () => ({ address: '192.168.1.30', here: !has('old-proxy-list') }),
    trustProxy: async () => {
      await sleep(3000)
      trusted = true
    },
    preview: () => sleep(1500),
  }) as unknown as HomeAssistant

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
