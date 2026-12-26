// What the page does, step by step, against the real server. Started by tests/end-to-end/web.py in a container.
import assert from 'node:assert/strict'
import { existsSync, renameSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { identify } from '../src/network/dns.ts'
import { startTranscript } from '../src/transcript.ts'
import { real } from '../src/web/engine.ts'
import { serve } from '../src/web/server.ts'
import type { Job, State } from '../src/web/state.ts'
import { type System, settings } from '../ui/dns-settings.ts'
import { appliance } from './appliance.ts'

const env = (name: string) => process.env[name] ?? ''
const [dnsKind, dnsAddress, login] = [env('DNS_KIND'), env('DNS_ADDRESS'), env('DNS_LOGIN')]
const [own, where] = [env('HOME_ADDRESS'), env('WHERE')]
const [proxy, front, brokerAddress] = [env('PROXY'), env('PROXY_ADDRESS'), env('BROKER_ADDRESS')]
const washer = await appliance(['Y', 'N'], '201', undefined, Number(process.env.THINQ_DEVICE_PORT))

const joined: string[] = []
startTranscript('/tmp/log', 'setup', true)
const { engine, url } = await serve(0, 'the-key', false, {
  ...real,
  wifi: {
    ...real.wifi,
    scan: async () => [
      { ssid: 'Home', on24: true, security: 'WPA2_PSK' },
      { ssid: 'LGE_Washer_1a2b', on24: true, security: 'WPA2_PSK' },
    ],
    joinAppliance: async (ssid) => {
      joined.push(ssid)
      return async () => {
        joined.push('home')
        return true
      }
    },
    rejoin: async () => true,
  },
})
const base = new URL(url).origin
const now = (): State => engine.state
const ok = (text: string) => console.log(`ok  ${text}`)

const post = (name: string, input: unknown = {}) =>
  fetch(`${base}/api/${name}`, { method: 'POST', headers: { 'x-key': 'the-key' }, body: JSON.stringify(input) })
async function until(right: () => boolean, seconds: number, what: string): Promise<void> {
  const end = Date.now() + seconds * 1000
  while (!right()) {
    if (Date.now() > end) assert.fail(`gave up waiting for ${what}: ${JSON.stringify(now(), null, 1)}`)
    await sleep(200)
  }
}
/** Runs a job to its end, and gives its error. */
async function job(name: Job, input: unknown = {}, seconds = 60): Promise<State['error']> {
  const reply = await post(name, input)
  assert.equal(reply.status, 200, `${name}: ${await reply.text()}`)
  await until(() => now().job === null, seconds, name)
  return now().error
}
async function good(name: Job, input: unknown = {}, seconds = 60): Promise<void> {
  const error = await job(name, input, seconds)
  assert.equal(error, null, `${name}: ${JSON.stringify(error)}`)
}

/** Lets web.py do what the page tells the user to do somewhere else. */
async function outside(what: string, said: unknown = {}): Promise<void> {
  const file = `/share/${what}.json`
  writeFileSync(`${file}.new`, JSON.stringify(said))
  renameSync(`${file}.new`, file)
  while (existsSync(file)) await sleep(200)
}

// 1. Home Assistant
await good('homes')
const [found] = now().homes ?? []
if (where === 'direct') {
  assert.equal(found?.address, own, 'Home Assistant is found by its announcement')
  ok(`found Home Assistant ${found.version} on the network`)
} else {
  assert.deepEqual(now().homes, [], 'from a container of its own it can’t announce itself')
  ok('found no Home Assistant, so its address is entered')
}
const address = `http://${own}:8123`
assert.equal((await post('sign-in', { url: 'http://127.0.0.1:1' })).status, 409)

/** What the sign-in page of Home Assistant does. */
async function signIn(): Promise<void> {
  const enter = async () =>
    new URL(((await (await post('sign-in', { url: address })).json()) as { go: string }).go).searchParams
  const wanted = await enter()
  const flow = async (path: string, body: unknown) =>
    (await (
      await fetch(`${address}/auth/login_flow${path}`, { method: 'POST', body: JSON.stringify(body) })
    ).json()) as {
      flow_id: string
      result: string
    }
  const client = { client_id: wanted.get('client_id'), redirect_uri: wanted.get('redirect_uri') }
  const { flow_id } = await flow('', { ...client, handler: ['homeassistant', null] })
  const { result: code } = await flow(`/${flow_id}`, {
    client_id: client.client_id,
    username: 't',
    password: 'e2e-only',
  })
  const before = now().home
  await fetch(`${client.redirect_uri}?code=${code}&state=of-another-site`, { redirect: 'manual' })
  assert.equal(now().home, before, 'a sign-in that was not asked for here does not count')
  const state = (await enter()).get('state')
  const back = await fetch(`${client.redirect_uri}?code=${code}&state=${state}`, { redirect: 'manual' })
  assert.equal(back.headers.get('location'), '/#the-key')
  assert.equal(now().home?.admin, true, JSON.stringify(now().error))
}
await signIn()
assert.equal(now().home?.integration, 'missing')
ok(`signed in to ${now().home?.version}, which has no LG Laundry yet`)
assert.equal(now().address, '', 'no address is taken for granted')
assert.ok(now().candidates.some((c) => c.address === own))
if (where === 'published') assert.ok(now().candidates.some((c) => c.why === 'reported' && c.address !== own))
ok(
  `offers ${now()
    .candidates.map((c) => `${c.address === own ? 'the right address' : 'another address'} (${c.why})`)
    .join(', ')}`,
)

// 2. The integration
assert.match((await job('install', { way: 'folder', folder: '/tmp' }))?.text ?? '', /no configuration\.yaml/)
await good('install', { way: 'folder', folder: '/ha' }, 240)
assert.equal(now().home?.integration, 'on')
ok('installed LG Laundry, restarted Home Assistant and turned it on')

// 3. The way in
const NONE = { own, front: '', brokerAddress: '' }
const plain = !proxy && !brokerAddress
assert.equal((await post('connection', { ...NONE, own: '' })).status, 409)
assert.equal((await job('connection', { ...NONE, own: '10.255.255.1' }))?.help, 'port')
const way = { own, front, brokerAddress }
if (plain) {
  await good('connection', NONE)
  ok('a machine can get in')
  await good('settings', { broker: '', proxy: true, own, front: '10.0.0.9', brokerAddress: '' }, 240)
  assert.deepEqual(now().records, [
    { name: 'common.lgthinq.com', address: '10.0.0.9' },
    { name: 'lg-mqtt.home.arpa', address: own },
  ])
  assert.equal(now().home?.settings?.https_port, 0)
  ok('changed it to a proxy on another computer, with a second DNS name')
  await good('settings', { ...NONE, broker: '', proxy: false }, 240)
} else {
  await good('settings', { ...way, broker: brokerAddress ? 'lg-mqtt.home.arpa:8883' : '', proxy: !!proxy }, 240)
  assert.notEqual(await job('connection', way), null, 'nothing is there yet')
  if (brokerAddress) await outside('broker')
  if (proxy) await outside('proxy')
  await sleep(4000)
}
let problem = await job('connection', way)
if (proxy === 'traefik') {
  assert.equal(problem?.help, 'forwarded', JSON.stringify(problem))
  ok('says that Home Assistant doesn’t trust Traefik')
  assert.equal(now().untrusted?.address, front)
  if (now().untrusted?.here) await good('trust', {}, 240)
  else {
    // Versions before the page for it.
    await outside('trust')
    await until(() => now().home?.reachable === true, 90, 'Home Assistant')
    problem = await job('connection', way)
  }
  problem = await job('connection', way)
}
assert.equal(problem, null, JSON.stringify(problem))
assert.equal(now().connection.ok, true)
ok(
  `a machine can get in, with ${proxy || 'no proxy'} and ${brokerAddress ? 'your own broker' : 'the built-in MQTT server'}`,
)

// 4. DNS
const before = await job('check', { server: dnsAddress })
assert.ok(['no-address', 'not-home'].includes(before?.help ?? ''), JSON.stringify(before))
assert.equal(now().dnsAnswers[0]?.answers, true, 'the DNS server is asked itself')
const seen = (await identify(dnsAddress)).kind
if (['adguard', 'pihole', 'technitium'].includes(dnsKind)) assert.equal(seen, dnsKind)
const { records } = now()
assert.equal(records.length, brokerAddress || (proxy && front !== own) ? 2 : 1, JSON.stringify(records))
if (dnsKind === 'adguard' || dnsKind === 'pihole') {
  const server = { kind: dnsKind, url: `http://${dnsAddress}`, user: 'admin' }
  assert.match((await job('record', { ...server, password: 'wrong' }))?.text ?? '', /refuses this login/)
  const added = await job('record', { ...server, password: login }, 120)
  if (dnsKind === 'pihole') {
    assert.equal(added?.help, 'ttl', JSON.stringify(added))
    await good('check', { anyTtl: true })
    ok('added the record in Pi-hole, and goes on without a lifetime if the user wants')
    await outside('lifetime', { text: `pihole-FTL --config misc.dnsmasq_lines '["local-ttl=300"]'` })
    await sleep(3000)
    await good('check')
    assert.match(now().checks[0]?.text ?? '', /TTL 300/)
  } else assert.equal(added, null, JSON.stringify(added))
  await good('record', { ...server, password: login }, 120)
} else {
  await outside('dns', { records, text: settings(dnsKind as System, records)?.text ?? '' })
  // The server or this computer may still have the old answer.
  let still = await job('check')
  for (let i = 0; still && i < 30; i++) {
    await sleep(3000)
    still = await job('check')
  }
  assert.equal(still, null, JSON.stringify(still))
}
assert.equal(now().checked, true)
assert.match(now().checks[0]?.text ?? '', /TTL [1-9]/)
ok(
  `${records.length} DNS ${records.length > 1 ? 'records' : 'record'} in ${dnsKind} (seen as ${seen}), and all four checks pass`,
)

// 5. The washer
await good('networks')
assert.deepEqual(
  now().networks?.appliances.map((n) => n.ssid),
  ['LGE_Washer_1a2b'],
)
const wifi = { ssid: 'Home', password: 'correct horse', security: 'WPA2_PSK' }
assert.equal((await post('machine', { ...wifi, password: 'short', network: '' })).status, 409)
assert.equal((await post('machine', { ...wifi, network: 'LGE_Washer_1a2b' })).status, 200)
await until(() => now().stage === 'arriving' || now().job === null, 60, 'the washer to take the Wi-Fi')
assert.equal(now().error, null, JSON.stringify(now().error))
assert.deepEqual(joined, ['LGE_Washer_1a2b', 'home'])
assert.deepEqual(
  washer.got.map((m) => m.cmd),
  ['getDeviceInfo', 'setDeviceInit', 'getDeviceInfo', 'setCertInfo', 'setApInfo', 'releaseDev'],
)
ok('the washer has your Wi-Fi')
await outside('washer')
await until(() => now().job === null, 120, 'the washer to arrive')
assert.equal(now().error, null, JSON.stringify(now().error))
const [arrived] = now().arrivals
assert.equal(arrived?.type, 'washer')
const washes = () => until(() => now().machines[0]?.state === 'washing', 60, 'the washer to report what it does')
await good('add', { id: arrived.id, name: 'Washer', type: 'washer' })
await washes()
assert.deepEqual(now().arrivals, [])
ok(`added it: ${JSON.stringify({ ...now().machines[0], id: '' })}`)

// 6. Its codes: what the page reads is what Home Assistant reads, and a new name counts at once
await good('codes', { id: arrived.id })
const course = () => now().codes?.view.settings.find((s) => s.key === 'course')
await until(() => !!course()?.code, 30, 'the codes of the washer')
const { value: usual = '', code = '' } = course() ?? {}
assert.equal(now().codes?.known, 'listed')
assert.equal(now().codes?.trouble, null)
await good('code-answer', { key: 'course', value: 'Nonna’s Quilt', shown: now().codes?.view.at })
// The file for this very model has another name for it, so that one stays until someone says which is right.
assert.equal(course()?.value, usual)
const [other] = course()?.codes.find((c) => c.now)?.rivals ?? []
assert.equal(other?.value, 'Nonna’s Quilt')
await good('code-rename', { key: 'course', code, value: other?.value })
assert.equal(course()?.value, 'Nonna’s Quilt')
await until(() => now().codes?.view.saved === true, 30, 'Home Assistant to get the name')
await until(() => now().machines[0]?.own_file === true, 30, 'Home Assistant to use the name')
type Shared = { name: string; text: string; url: string; problems: string[]; unfinished: boolean }
const shared = (await (await post('share', { label: 'WM4000HWA' })).json()) as Shared
assert.match(shared.text, /Nonna’s Quilt/)
assert.deepEqual(shared.problems, [])
assert.equal(shared.unfinished, false)
assert.ok(!shared.text.includes(arrived.id) && !shared.text.includes('"Washer"'), shared.text)
// Opened again, it is the same, and it can still be taken back, which takes the file out of Home Assistant.
await good('codes', { id: '' })
await good('codes', { id: arrived.id })
assert.equal(now().codes?.known, 'own')
assert.equal(now().codes?.trouble, null)
assert.equal(course()?.value, 'Nonna’s Quilt')
await good('code-remove', { id: now().codes?.view.answers[0]?.id })
await good('code-rename', { key: 'course', code, value: usual })
await until(() => now().machines[0]?.own_file === false, 30, 'Home Assistant to read it as before')
assert.equal(course()?.value, usual)
await good('code-rename', { key: 'course', code, value: 'Nonna’s Quilt' })
await good('code-check', { key: 'course', code, right: true, value: 'Nonna’s Quilt' })
await until(() => now().codes?.view.saved === true, 30, 'Home Assistant to get the name')
await good('forget-codes')
assert.equal(course()?.value, usual)
await until(() => now().machines[0]?.own_file === false, 30, 'Home Assistant to forget the name')
await good('codes', { id: '' })
ok(`named the code of a course (${usual}, ${code}), shared it, and took the name back`)

// 7. The dashboard
await good('finish', { dashboard: false, liveActivity: false })
assert.equal(now().dashboard, null)
assert.equal((await fetch(`${address}/lg-laundry`)).status, 404)
await good('finish', { dashboard: true, liveActivity: true })
assert.equal(now().dashboard, `${address}/lg-laundry`)
assert.equal((await fetch(now().dashboard ?? '')).status, 200)
// Neither choice cuts the washer off.
for (const liveActivity of [true, false, true]) {
  await good('finish', { dashboard: true, liveActivity })
  await good('look')
  // Your own broker doesn't tell (null).
  assert.notEqual(now().machines[0]?.connected, false, 'the washer stays connected')
}
await washes()
ok('made the dashboard and turned running cycles on phones on')

if (plain && where === 'direct') {
  // Going back and changing things.
  await good('add', { id: arrived.id, name: 'Laundry room', type: 'washer' })
  assert.equal(now().machines[0]?.name, 'Laundry room')
  assert.equal(now().machines[0]?.prefix, 'washer', 'its entities keep their ids')
  assert.equal(now().finished, false, 'the dashboard has the old name')
  await good('add', { id: arrived.id, name: 'Washer', type: 'washer' })
  await good('remove', { id: arrived.id })
  assert.deepEqual(now().machines, [])
  await until(() => now().arrivals.length === 1, 60, 'the washer to be offered again')
  await good('add', { id: arrived.id, name: 'Washer', type: 'washer' })
  await washes()
  ok('renamed it, removed it and added it again')
  await good('connection', { ...NONE })
  assert.equal(now().checked, true, 'the same address keeps the record')
  await good('install', { way: 'folder', folder: '/ha' }, 240)
  await good('sign-out')
  assert.equal(now().home, null)
  assert.deepEqual(now().machines, [])
  await signIn()
  assert.equal(now().home?.integration, 'on')
  await until(() => now().machines[0]?.state === 'washing', 60, 'the washer after signing in again')
  await good('finish', { dashboard: true, liveActivity: false })
  ok('installed it again, signed out and in again, and turned them off')
}

const log = (await (await fetch(`${base}/api/log`, { headers: { 'x-key': 'the-key' } })).json()) as string
for (const secret of ['correct horse', 'e2e-only', 'the-key', '01234567-89ab', address.replace(/^https?:\/\//, '')])
  assert.ok(!log.toLowerCase().includes(secret), `the log has ${secret}`)
for (const wanted of ['| signed_in |', '| received |', '| arrived |', '| done |', 'LG Laundry 1.', '| registered |'])
  assert.ok(log.includes(wanted), `the log has no ${wanted}`)
await post('quit')
