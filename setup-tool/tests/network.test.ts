// Finding things on the network, and the records in AdGuard Home and Pi-hole, against stand-ins that keep to their APIs.
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { appliancePassword, isAppliance } from '../src/network/appliance.ts'
import { addRecord, kindOfPage } from '../src/network/dns.ts'
import { announcement, homeFrom, question } from '../src/network/mdns.ts'
import { fromNetsh, fromNmcli, merge, windowsProfile } from '../src/network/wifi.ts'

const NAME = 'common.lgthinq.com'
const HOME = '192.168.1.20'
const WANTED = [{ name: NAME, address: HOME }]
const LOGIN = { user: 'tester', password: 'practice' }
const servers: Server[] = []
afterEach(() => {
  for (const s of servers.splice(0)) s.close()
})

async function web(answer: (method: string, path: string, body: string, req: IncomingMessage) => [number, unknown?]) {
  const server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += chunk
    const [status, said] = answer(req.method ?? '', decodeURIComponent(req.url ?? ''), body, req)
    res.writeHead(status).end(said === undefined ? '' : JSON.stringify(said))
  })
  servers.push(server)
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`
}

async function adguard(rewrites: { domain: string; answer: string }[]) {
  const right = `Basic ${Buffer.from('tester:practice').toString('base64')}`
  return web((_, path, body, req) => {
    if (req.headers.authorization !== right) return [401]
    if (path === '/control/rewrite/list') return [200, rewrites]
    const { domain, answer } = JSON.parse(body)
    if (path === '/control/rewrite/add') rewrites.push({ domain, answer })
    else
      rewrites.splice(
        rewrites.findIndex((r) => r.domain === domain && r.answer === answer),
        1,
      )
    return [200]
  })
}

async function pihole(hosts: string[], calls: string[] = []) {
  return web((method, path, body, req) => {
    calls.push(`${method} ${path}`)
    if (path === '/api/auth' && method === 'POST')
      return JSON.parse(body).password === LOGIN.password ? [200, { session: { sid: 'sid' } }] : [401]
    if (req.headers['x-ftl-sid'] !== 'sid') return [401]
    if (path === '/api/config/dns/hosts') return [200, { config: { dns: { hosts } } }]
    const line = path.replace('/api/config/dns/hosts/', '')
    if (method === 'PUT') hosts.push(line)
    if (method === 'DELETE' && hosts.includes(line)) hosts.splice(hosts.indexOf(line), 1)
    return [200, {}]
  })
}

describe('AdGuard Home', () => {
  it('adds the record, corrects an old one, and leaves others alone', async () => {
    const rewrites = [
      { domain: NAME, answer: '192.168.1.99' },
      { domain: 'nas.home.arpa', answer: '192.168.1.5' },
    ]
    const url = await adguard(rewrites)
    await addRecord('adguard', url, LOGIN, WANTED)
    await addRecord('adguard', `${url}/#dns_rewrites`, LOGIN, WANTED)
    expect(rewrites).toEqual([
      { domain: 'nas.home.arpa', answer: '192.168.1.5' },
      { domain: NAME, answer: HOME },
    ])
  })
  it('says so when the login is wrong or nothing answers', async () => {
    const url = await adguard([])
    await expect(addRecord('adguard', url, { ...LOGIN, password: 'no' }, WANTED)).rejects.toThrow('refuses this login')
    await expect(addRecord('adguard', 'http://127.0.0.1:1', LOGIN, WANTED)).rejects.toThrow('Nothing answers')
    await expect(addRecord('adguard', 'file:///etc/passwd', LOGIN, WANTED)).rejects.toThrow('http://')
  })
})

describe('Pi-hole', () => {
  it('adds the record, drops what it remembered, and signs out', async () => {
    const hosts = [`192.168.1.99 ${NAME}`, '192.168.1.5 nas.home.arpa', `192.168.1.98 lg.home.arpa ${NAME}`]
    const calls: string[] = []
    await addRecord('pihole', await pihole(hosts, calls), LOGIN, WANTED)
    // A line that has other names too isn't taken away.
    expect(hosts).toEqual(['192.168.1.5 nas.home.arpa', `192.168.1.98 lg.home.arpa ${NAME}`, `${HOME} ${NAME}`])
    expect(calls).toContain('POST /api/action/restartdns')
    expect(calls.at(-1)).toBe('DELETE /api/auth')
  })
  it('changes nothing when the record is right', async () => {
    const calls: string[] = []
    await addRecord('pihole', await pihole([`${HOME} ${NAME}`], calls), LOGIN, WANTED)
    expect(calls).not.toContain('POST /api/action/restartdns')
  })
})

it('knows DNS servers by their page', () => {
  expect(kindOfPage('<title>Pi-hole Admin</title>')).toBe('pihole')
  expect(kindOfPage('<title>OpenWrt - LuCI</title>')).toBe('openwrt')
  expect(kindOfPage('<title>Welcome</title>')).toBe('other')
})

describe('Home Assistant’s announcement', () => {
  const name = '_home-assistant._tcp.local'
  const packet = (texts: string[]) => {
    const asked = question(name)
    const data = Buffer.concat(texts.map((t) => Buffer.concat([Buffer.from([Buffer.byteLength(t)]), Buffer.from(t)])))
    const head = Buffer.from(asked.subarray(0, 12))
    head.writeUInt16BE(1, 6)
    const record = Buffer.alloc(12)
    // Its name is the one of the question, by reference.
    record.writeUInt16BE(0xc00c, 0)
    record.writeUInt16BE(16, 2)
    record.writeUInt16BE(1, 4)
    record.writeUInt16BE(data.length, 10)
    return Buffer.concat([head, asked.subarray(12), record, data])
  }
  it('has its name, address and version', () => {
    const texts = announcement(
      packet(['location_name=Zuhause', 'version=2026.12.3', 'internal_url=http://ha.lan:8123/x']),
    )
    expect(homeFrom(texts ?? {}, HOME)).toEqual({
      name: 'Zuhause',
      url: 'http://ha.lan:8123',
      address: HOME,
      version: '2026.12.3',
    })
  })
  it('isn’t taken at its word for the address', () => {
    expect(homeFrom({ internal_url: 'javascript:alert(1)' }, HOME).url).toBe(`http://${HOME}:8123`)
    const endless = Buffer.concat([Buffer.alloc(12), Buffer.from([0xc0, 12])])
    endless.writeUInt16BE(1, 4)
    expect(() => announcement(endless)).toThrow()
  })
})

describe('Wi-Fi', () => {
  it('knows the networks of LG’s appliances and their passwords', () => {
    const passwords = {
      LGE_Washer_1a2b: '1a2b1a2b',
      LG_Dishwasher_58a9: '58a958a9',
      LG_Smart_Laundry_1234: '12341234',
      LGEwhisen_9C49: '9C499C49',
      'LGE_AC-58-45-48': 'lge12345',
      'LG_Smart_1a-2b-3c': 'lge12345',
      LGEwhisen_1a_2b_3c: 'lge12345',
      '[LG_Dishwasher]2584': '1111122222',
      LG_Smart_Dryer2_open: '',
      LG_Smart_Laundry2_open: '',
      LG_Smart_: '',
    }
    for (const [ssid, password] of Object.entries(passwords)) {
      expect(isAppliance(ssid), ssid).toBe(true)
      expect(appliancePassword(ssid), ssid).toBe(password)
    }
    // Four letters that aren't a password: the network itself says that it has none.
    expect(appliancePassword('LG_Smart_Oven', 'OPEN')).toBe('')
    for (const other of ['Home', 'LG G8 ThinQ_1234', 'DIRECT-ab-[LG] webOS TV'])
      expect(isAppliance(other), other).toBe(false)
  })
  it('joins one without a password on Windows', () => {
    expect(windowsProfile('LG_Smart_Dryer2_open', '')).toContain(
      '<authentication>open</authentication><encryption>none<',
    )
    expect(windowsProfile('LG_Smart_Dryer2_open', '')).not.toContain('sharedKey')
    expect(windowsProfile('LGE_Washer_1a2b', '1a2b1a2b')).toContain('<keyMaterial>1a2b1a2b<')
  })
  it('reads nmcli, with a colon in a name', () => {
    expect(fromNmcli('My\\: Wi-Fi:2412 MHz:WPA2\nFast:5180 MHz:WPA3\n:2412 MHz:\nCafe:2437 MHz:')).toEqual([
      { ssid: 'My: Wi-Fi', on24: true, security: 'WPA2_PSK' },
      { ssid: 'Fast', on24: false, security: 'WPA3_SAE' },
      { ssid: 'Cafe', on24: true, security: 'OPEN' },
    ])
  })
  it('reads netsh in another language', () => {
    const text = [
      'Schnittstellenname : WLAN',
      '',
      'SSID 1 : Zuhause',
      '    Netzwerktyp             : Infrastruktur',
      '    Authentifizierung       : WPA2-Personal',
      '    Verschlüsselung         : CCMP',
      '    BSSID 1                 : 00:11:22:33:44:55',
      '         Signal             : 90%',
      '         Band               : 2,4 GHz',
      '         Kanal              : 6',
    ].join('\r\n')
    expect(fromNetsh(text)).toEqual([{ ssid: 'Zuhause', on24: true, security: 'WPA2_PSK' }])
  })
  it('shows a network once, with 2.4 GHz if it has it anywhere', () => {
    const [one, ...more] = merge([
      { ssid: 'Home', on24: false, security: 'WPA2_PSK' },
      { ssid: 'Home', on24: true, security: 'WPA2_PSK' },
    ])
    expect(more).toEqual([])
    expect(one?.on24).toBe(true)
  })
})
