// The whole setup in the browser without Home Assistant, a DNS server or an appliance, to work on the page:
//   node tests/pretend.ts        or, with hot reload:   node src/web/dev.ts tests/pretend.ts
// The machine has a panel of its own, 20 ports further, such as 5200: turn its dial, press its buttons, and start a cycle there.
//
// PRETEND picks what goes wrong or differs, separated by commas:
//   Home Assistant  no-home, not-admin, old, docker, yaml
//                   ready        everything is set up, with one machine
//   The connection  proxy, port, untrusted (with old-proxy-list: before 2026.12), no-record, other-dns, unifi
//   The machine     by-hand, two, open, no-machine, not-arrived, slow, reconnects (at the end)
//   The sample      no-phone, old-sample, no-card, silent-phone
//   Its codes       (none of these) a model that has a file, with a spin and a course that aren't in it
//                   new-model    no file for it, and it is read like another one
//                   state-only   the same, but only its status and times
//                   unreadable   nothing is known about it
//                   other-size   its status has another length than the file says
//                   untouched    it doesn't say which course it is on until the dial is turned
//                   twins        Downloaded has the code of Normal
//                   counter      one of its bytes goes up all the time
//                   silent       it never reports anything
//                   cant-save    Home Assistant refuses the model file
//                   odd-time     it writes its time in a way that nobody knows; best with unreadable
//                   broken-file  Home Assistant has a file of the user's that it can't use
//                   now-listed   the user's file is from before the integration had one for this model
//                   app-old      the integration has a file for it that this app doesn't have
//                   old-listed   this app has a file for it that the integration doesn't have
//                   still        its dial doesn't turn by itself after six seconds
import { createServer } from 'node:http'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Check, Problem } from '../src/check.ts'
import { type FieldFile, knownModels, type ModelFile, names } from '../src/decoding/models.ts'
import { type Parts, real } from '../src/web/engine.ts'
import { type HomeAssistant, type Kind, type Machine, type Overview, Refused, type Settings } from '../src/web/home.ts'
import { main } from '../src/web/server.ts'
import type { Sample } from '../src/web/state.ts'
import { get, put, Simulated } from './panel.ts'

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
  integration: has('ready') ? 'on' : has('old') ? 'old' : 'missing',
  ways: has('docker') ? ['hacs', 'folder'] : ['marketplace', 'folder'],
  own: has('docker') ? ['172.18.0.5'] : [HOME],
  phones: has('no-phone') ? [] : [{ id: 'phone', name: 'My iPhone' }],
}
const machines: Machine[] = []

// The washer's panel. Its spin has a code that no model file has, and its course too after a while.
// With state-only it is of a model that is read like this one, but only its state and times.
const WASHER = has('state-only') ? 'T1789EFH_F' : 'F3P2CYUBE__'
const model = knownModels().find((m) => m.models[0] === WASHER) as ModelFile
const panel = new Simulated(model, 1)
const words = names()
const records: { number: number; time: string; data: string }[] = []
let turned = false
let count = 0
let spoke = Date.now()
const report = () => {
  spoke = Date.now()
  const rec = [...panel.rec]
  const { course } = model.fields
  if (has('untouched') && !turned && course) put(rec, course, 0)
  if (has('counter')) rec[rec.length - 1] = count++ & 255
  if (has('other-size')) rec.push(0, 0, 7)
  if (has('odd-time'))
    for (const f of [model.remaining, model.total])
      if (f) {
        const seconds = get(rec, f) * 60 + 17
        rec[f.at] = (seconds >> 8) ^ 0x5a
        rec[f.at + 1] = seconds & 255
      }
  const data = Buffer.from(rec).toString('hex')
  if (records.at(-1)?.data !== data) records.push({ number: records.length + 1, time: new Date().toISOString(), data })
}

/** What is printed around the dial, and the code of each. The last one has none in the model file. */
const DIAL = panel
  .choices('course')
  .map(([code, value]) => ({ code, name: words.sensor.course?.state?.[value] ?? `${value}` }))
const normal = DIAL.find((d) => d.name === 'Normal') ?? DIAL[0]
if (has('twins') && normal) DIAL.splice(3, 0, { code: normal.code, name: 'Downloaded' })
DIAL.push({ code: 0x7b, name: 'Pet Bedding' })
let position = 0
const turn = (to: number) => {
  turned = true
  position = (to + DIAL.length) % DIAL.length
  panel.choose('course', DIAL[position]?.code ?? 0)
  if (position === DIAL.length - 1) panel.set('spin', 0x11)
}
const title = (key: string) => words.sensor[key]?.name ?? words.binary_sensor[key]?.name ?? key
const fieldsOf = (ok: (f: FieldFile) => boolean) =>
  Object.entries(model.fields).filter((e): e is [string, FieldFile] => !!e[1] && e[0] !== 'course' && ok(e[1]))
const isSwitch = (f: FieldFile) => f.bit !== undefined && !f.when
const isOn = (f: FieldFile) => (get(panel.rec, f) !== 0) !== !!f.inverted
const PHASES = ['detecting', 'washing', 'rinsing', 'spinning', 'done'].filter((s) =>
  Object.values(model.state.values ?? {}).includes(s),
)
let doing = 'idle'
let phase: NodeJS.Timeout | undefined
const go = (state: string) => {
  doing = state
  panel.code(state)
}
const run = (list: string[]) => {
  clearTimeout(phase)
  const [now, ...rest] = list
  if (!now) return
  go(now)
  put(panel.rec, model.remaining, now === 'done' ? 0 : rest.length * 9)
  phase = setTimeout(() => run(rest), 15_000)
}
/** What its display shows, in words. */
const shows = () => {
  const minutes = get(panel.rec, model.remaining)
  return {
    status: words.sensor.status?.state?.[doing] ?? doing,
    course: DIAL[position]?.name ?? '',
    time: `${Math.floor(minutes / 60)}:${`${minutes % 60}`.padStart(2, '0')}`,
    settings: fieldsOf((f) => !!f.values && !f.when).map(([key, f]) => {
      const value = panel.choices(key).find(([code]) => code === get(panel.rec, f))?.[1]
      return {
        key,
        name: title(key),
        value: value === undefined ? '-' : (words.sensor[key]?.state?.[value] ?? `${value}`),
      }
    }),
    switches: fieldsOf(isSwitch).map(([key, f]) => ({ key, name: title(key), on: isOn(f) })),
  }
}
const press = (what: string, key: string) => {
  const f = model.fields[key]
  if (what === 'next') turn(position + 1)
  else if (what === 'back') turn(position - 1)
  else if (what === 'start') run(PHASES)
  else if (what === 'phase') run(PHASES.slice(PHASES.indexOf(doing) + 1))
  else if (what === 'stop') {
    clearTimeout(phase)
    go('idle')
  } else if (what === 'switch' && f) put(panel.rec, f, isOn(f) === !!f.inverted ? 1 : 0)
  else if (what === 'setting' && f) {
    const all = panel.choices(key)
    panel.choose(key, all[(all.findIndex(([code]) => code === get(panel.rec, f)) + 1) % all.length]?.[0] ?? 0)
  }
}

const PANEL = `<!doctype html><meta name="viewport" content="width=device-width"><title>The machine</title>
<style>:root{color-scheme:light dark}body{font:16px system-ui;margin:1rem auto;max-width:30rem}button{font:inherit;min-height:44px;margin:4px;padding:0 1rem}
#display{font-size:1.5rem;border:1px solid;padding:1rem;margin-bottom:1rem}</style>
<div id="display"></div><div id="keys"></div><script>
const at = (id) => document.getElementById(id)
const show = async () => {
  const s = await (await fetch('/shows')).json()
  at('display').textContent = [s.course, s.time, s.status].join(', ')
  const keys = [['back', '', 'Dial back'], ['next', '', 'Dial on'], ['start', '', 'Start'], ['phase', '', 'Next part of the cycle'], ['stop', '', 'Stop'],
    ...s.settings.map((x) => ['setting', x.key, x.name + ': ' + x.value]), ...s.switches.map((x) => ['switch', x.key, x.name + ': ' + (x.on ? 'on' : 'off')])]
  at('keys').replaceChildren(...keys.map(([what, key, name]) => Object.assign(document.createElement('button'), {
    textContent: name, onclick: async () => { await fetch('/press/' + what + '/' + key, { method: 'POST' }); show() } })))
}
show(); setInterval(show, 3000)</script>`
const port = Number(process.env.PANEL_PORT) || (Number(process.env.THINQ_PORT) || 5180) + 20
createServer((req, res) => {
  const [, what = '', kind = '', key = ''] = (req.url ?? '').split('/')
  if (what === 'press' && req.method === 'POST') {
    press(kind, key)
    report()
  }
  const page = what === ''
  res.writeHead(200, { 'Content-Type': page ? 'text/html; charset=utf-8' : 'application/json' })
  res.end(page ? PANEL : JSON.stringify(shows()))
})
  .on('error', () => {})
  .listen(port, '127.0.0.1', () => process.stdout.write(`\n  The machine’s panel: http://127.0.0.1:${port}/\n`))

/** A model that has no file. */
const NEW = has('new-model') || has('state-only') || has('unreadable') || has('app-old')
let own: Partial<ModelFile> | null = has('now-listed')
  ? {
      models: [WASHER],
      kind: 'washer',
      size: model.size,
      extends: 'T1789EFH_F',
      fields: { course: { ...model.fields.course, values: { '0x2E': 'Everyday' } } as FieldFile },
    }
  : null
const codes = {
  // It says so by itself when something changes, and also answers when it is asked.
  records: async (_: string, after: number, fresh = false) => {
    if (fresh) setTimeout(report, 150)
    const age = Math.round((Date.now() - spoke) / 10) / 100
    return { age, pushes: true, last: records.length, records: records.filter((r) => r.number > after) }
  },
  saveModel: async (file: Partial<ModelFile>) => {
    await sleep(500)
    if (has('cant-save')) throw new Refused('It can’t write to its configuration folder.', '400')
    own = file
    for (const m of machines) Object.assign(m, { own_file: true, file_problem: null })
    return { file: 'lg_laundry_models/x.json' }
  },
  ownModel: async () => own,
  forgetModel: async () => {
    own = null
    for (const m of machines) Object.assign(m, { own_file: false, listed: !NEW })
  },
}
if (!has('silent')) {
  panel.set('spin', 0x11)
  report()
  setInterval(report, 1000)
  if (!has('still')) setTimeout(() => turned || turn(DIAL.length - 1), 6000)
}
const join = (id: string, name: string, type: 'washer' | 'dryer') =>
  machines.push({
    added_here: true,
    id,
    name,
    type,
    model: NEW ? 'T1889EFHUW' : WASHER,
    prefix: name.toLowerCase(),
    connected: !has('slow'),
    state: 'washing',
    remaining: 42,
    total: 68,
    model_file: has('app-old') ? 'T1889EFHUW' : has('unreadable') || has('old-listed') ? null : WASHER,
    listed: (!NEW || has('app-old')) && !has('old-listed'),
    own_file: own !== null,
    ...(has('broken-file') && {
      file_problem: 'it isn’t JSON: Expecting property name enclosed in double quotes, line 8',
    }),
  })
if (has('ready')) join(ID, 'Washer', 'washer')
let arrived = false
let record = has('ready')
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
      else join(id, name, type)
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
