// Does what the appliance will do after setup, from this computer on the home network, and says what is wrong:
// DNS, https://common.lgthinq.com with the CA it hands out, and an MQTT connection.
import { randomUUID, X509Certificate } from 'node:crypto'
import { lookup, Resolver } from 'node:dns/promises'
import { isIPv4 } from 'node:net'
import tls from 'node:tls'

const HOST = 'common.lgthinq.com'
const TIMEOUT = 8000

// As the Wi-Fi modules: TLS 1.2 with ECDHE-RSA only.
const moduleTls = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  ciphers: 'ECDHE-RSA-AES256-GCM-SHA384:ECDHE-RSA-AES128-GCM-SHA256:ECDHE-RSA-AES128-SHA',
} as const

/** The parts of the check, in order. */
export const CHECKS = ['dns', 'https', 'certificate', 'mqtt'] as const
export type Check = (typeof CHECKS)[number]

/** `help` names the explanation in the browser (ui/help.tsx). */
export class Problem extends Error {
  help: string
  constructor(message: string, help = '') {
    super(message)
    this.help = help
  }
}
const reason = (e: unknown) => {
  const { code, message } = e as NodeJS.ErrnoException
  return code ?? message
}

// macOS answers this for an app that isn't allowed on the local network.
const blocked = (e: unknown) => process.platform === 'darwin' && (e as NodeJS.ErrnoException).code === 'EHOSTUNREACH'

export function isPrivate(address: string): boolean {
  const [a = 0, b = 0] = address.split('.').map(Number)
  return (
    a === 10 ||
    a === 127 ||
    (a === 172 && b >= 16 && b < 32) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b < 128)
  )
}

async function resolve(name: string, anyTtl: boolean): Promise<{ address: string; text: string }> {
  if (isIPv4(name)) return { address: name, text: `${name} is an address` }
  let address: string
  try {
    address = (await lookup(name, { family: 4 })).address
  } catch (e) {
    throw new Problem(
      `${name} has no address here (${reason(e)}). Add a DNS record for it: docs/install.md, "DNS".`,
      'no-address',
    )
  }
  if (!isPrivate(address)) {
    throw new Problem(
      `${name} is ${address}, which isn't on your network${name === HOST ? ": that is LG's own server" : ''}. ` +
        'Add the DNS record (docs/install.md, "DNS"), and check that this computer uses the same DNS server as the ' +
        "appliance will: no VPN, and no private or secure DNS in the browser's or system's settings.",
      'not-home',
    )
  }
  const resolver = new Resolver({ timeout: 3000, tries: 1 })
  const answers = await resolver.resolve4(name, { ttl: true }).catch(() => [])
  const ttl = answers.find((a) => a.address === address)?.ttl
  if (ttl === 0 && !anyTtl) {
    throw new Problem(
      `the DNS answer for ${name} has a TTL of 0, which some LG modules ignore. Give the record a TTL, such as 300 ` +
        '(dnsmasq and Pi-hole: local-ttl=300).',
      'ttl',
    )
  }
  return { address, text: `${name} is ${address}${ttl === undefined ? '' : ` (TTL ${ttl})`}` }
}

function connect(address: string, port: number, servername: string, ca?: string): Promise<tls.TLSSocket> {
  return new Promise((done, fail) => {
    const sock = tls.connect({
      host: address,
      port,
      // An IP address is checked against the certificate, but not sent as a server name.
      ...(isIPv4(servername)
        ? { checkServerIdentity: (_: string, cert: tls.PeerCertificate) => tls.checkServerIdentity(servername, cert) }
        : { servername }),
      ...(ca ? { ca } : { rejectUnauthorized: false }),
      ...moduleTls,
    })
    const timer = setTimeout(() => sock.destroy(new Error(`no answer within ${TIMEOUT / 1000} s`)), TIMEOUT)
    sock.once('secureConnect', () => {
      clearTimeout(timer)
      done(sock)
    })
    sock.once('error', (e) => {
      clearTimeout(timer)
      fail(e)
    })
  })
}

// One request per connection, and only what the module needs of HTTP.
async function get(address: string, path: string, ca?: string): Promise<unknown> {
  let sock: tls.TLSSocket
  try {
    sock = await connect(address, 443, HOST, ca)
  } catch (e) {
    if (ca) {
      throw new Problem(
        `the certificate of https://${HOST} doesn't verify against the CA that lg_laundry hands out (${reason(e)}). ` +
          'If a reverse proxy serves it, give it server.crt and server.key from ca_dir.',
        'certificate',
      )
    }
    throw new Problem(
      `nothing usable answers on ${address}, port 443 (${reason(e)}). Is lg_laundry running, and does its log say that it ` +
        "couldn't open the port? With Home Assistant in Docker, the port also has to be published.",
      blocked(e) ? 'mac-permission' : 'port',
    )
  }
  const text = await new Promise<string>((done, fail) => {
    const chunks: Buffer[] = []
    sock.setTimeout(TIMEOUT, () => sock.destroy(new Error('no answer')))
    sock.on('data', (d: Buffer) => chunks.push(d))
    sock.once('end', () => done(Buffer.concat(chunks).toString('utf8')))
    sock.once('error', fail)
    sock.write(
      `GET ${path} HTTP/1.1\r\nHost: ${HOST}\r\nx-device-id: check\r\nx-model-name: setup-tool\r\nConnection: close\r\n\r\n`,
    )
  }).catch((e) => {
    throw new Problem(`https://${HOST}${path} gave no answer (${reason(e)})`, 'port')
  })
  sock.destroy()
  const status = Number(text.split(' ', 2)[1])
  const who = /^server: *([\w./ -]{1,40})/im.exec(text.slice(0, 4000))?.[1]
  const calls = who && !/aiohttp|python/i.test(who) ? ` It calls itself ${who}.` : ''
  const hint =
    status === 404
      ? ' The Host header has to reach lg_laundry as common.lgthinq.com.'
      : status === 400
        ? ' Home Assistant refuses X-Forwarded-For from a proxy it does not trust (docs/server-setup.md, "Port 443 is taken").'
        : ''
  if (status !== 200)
    throw new Problem(
      `https://${HOST}${path} answers ${status || 'something that is not HTTP'}.${hint}${calls}`,
      status === 400 ? 'forwarded' : 'other-server',
    )
  try {
    // From the first to the last brace: also right when the body is sent in chunks as one piece.
    const body = text.slice(text.indexOf('\r\n\r\n'))
    const answer = JSON.parse(body.slice(body.indexOf('{'), body.lastIndexOf('}') + 1))
    if (answer.resultCode !== '0000') throw new Error(`resultCode ${answer.resultCode}`)
    return answer.result
  } catch (e) {
    throw new Problem(
      `https://${HOST}${path} doesn't answer like lg_laundry (${reason(e)}). Something else has port 443.${calls}`,
      'other-server',
    )
  }
}

async function mqttConnect(address: string, port: number, name: string, ca: string): Promise<void> {
  let sock: tls.TLSSocket
  try {
    sock = await connect(address, port, name, ca)
  } catch (e) {
    throw new Problem(
      `the MQTT server ${name}:${port} can't be used (${reason(e)}). A refused or missing connection means that the port ` +
        "isn't open; a certificate error, that it isn't the one lg_laundry made (server.crt in ca_dir).",
      'mqtt',
    )
  }
  const id = Buffer.from(randomUUID())
  const body = Buffer.concat([Buffer.from([0, 6]), Buffer.from('MQIsdp'), Buffer.from([3, 2, 0, 60, 0, id.length]), id])
  const answer = await new Promise<Buffer>((done) => {
    sock.setTimeout(TIMEOUT, () => done(Buffer.alloc(0)))
    sock.once('data', done)
    sock.once('close', () => done(Buffer.alloc(0)))
    sock.once('error', () => done(Buffer.alloc(0)))
    sock.write(Buffer.concat([Buffer.from([0x10, body.length]), body]))
  })
  sock.end(Buffer.from([0xe0, 0]))
  if (answer.length < 4 || answer[0] !== 0x20 || answer[3] !== 0) {
    throw new Problem(
      `the MQTT server refuses an appliance's connection (${answer.length ? `code ${answer[3]}` : 'it closed it'}). It has to ` +
        'accept MQTT 3.1 with a 36-character client id and no user name on this port.',
      'mqtt-refused',
    )
  }
}

/** Throws a Problem at the first thing that would stop an appliance. `passed` hears of each part that is right. `known`
 * has addresses that count whatever the DNS says, to tell a wrong server from a wrong record. `anyTtl` lets a lifetime of 0
 * pass, which only some appliances ignore. */
export async function checkHome(
  passed: (check: Check, text: string) => void = () => {},
  known: Record<string, string> = {},
  anyTtl = false,
): Promise<void> {
  const ok = (check: Check, text: string) => {
    console.log(`ok   ${text}`)
    passed(check, text)
  }
  const given = known[HOST]
  const { address, text } = given ? { address: given, text: '' } : await resolve(HOST, anyTtl)
  if (!given) ok('dns', text)
  const route = (await get(address, '/route')) as { mqttServer?: string }
  ok('https', `https://${HOST}/route answers: MQTT server ${route.mqttServer}`)

  const names = (await get(address, '/route/certificate')) as string[]
  const cas = await Promise.all(
    names.map(
      async (name) =>
        ((await get(address, `/route/certificate?name=${name}`)) as { certificatePem: string }).certificatePem,
    ),
  )
  const ca = cas[0]
  if (!ca || cas.some((c) => c !== ca)) throw new Problem('lg_laundry hands out no CA, or different ones')
  if (!new X509Certificate(ca).ca)
    throw new Problem('the CA that lg_laundry hands out is not a valid CA. Update lg_laundry.')
  await get(address, '/route', ca)
  ok('certificate', 'the CA is valid, and the HTTPS certificate verifies against it')

  const [, name, port] = /^ssl:\/\/([^:/]+):(\d+)$/.exec(route.mqttServer ?? '') ?? []
  if (!name || !port) throw new Problem(`mqtt_server is ${route.mqttServer}; it has to look like ssl://<name>:<port>`)
  const broker = name === HOST ? address : (known[name] ?? (await resolve(name, anyTtl)).address)
  await mqttConnect(broker, Number(port), name, ca)
  ok('mqtt', `${name}:${port} accepts an appliance's MQTT connection`)
}
