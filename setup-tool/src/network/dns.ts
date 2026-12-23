// The DNS records that send the appliances to Home Assistant; mostly one, for common.lgthinq.com. AdGuard Home and
// Pi-hole 6 take them from here; for other servers the page says where to add them.
import { getServers } from 'node:dns'
import { Resolver } from 'node:dns/promises'
import { isIPv4 } from 'node:net'
import { isPrivate } from '../check.ts'

export const NAME = 'common.lgthinq.com'
const TIMEOUT = 2500

export type DnsKind =
  | 'adguard'
  | 'pihole'
  | 'openwrt'
  | 'opnsense'
  | 'pfsense'
  | 'unifi'
  | 'technitium'
  | 'mikrotik'
  | 'other'
export type DnsServer = { address: string; kind: DnsKind; url: string | null }
export type DnsRecord = { name: string; address: string }
export type Login = { user: string; password: string }

const get = (url: string, init: RequestInit = {}) =>
  fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(TIMEOUT), ...init })

const PAGES: [RegExp, DnsKind][] = [
  [/adguard home/i, 'adguard'],
  [/pi-hole/i, 'pihole'],
  [/openwrt|luci/i, 'openwrt'],
  [/opnsense/i, 'opnsense'],
  [/pfsense/i, 'pfsense'],
  [/unifi/i, 'unifi'],
  [/technitium/i, 'technitium'],
  [/routeros|mikrotik/i, 'mikrotik'],
]
export const kindOfPage = (html: string): DnsKind => PAGES.find(([mark]) => mark.test(html))?.[1] ?? 'other'

async function look(url: string): Promise<{ kind: DnsKind; url: string } | undefined> {
  try {
    const pihole = await get(`${url}/api/auth`)
    const said = (await pihole.json().catch(() => null)) as { session?: { valid?: unknown } } | null
    if (typeof said?.session?.valid === 'boolean') return { kind: 'pihole', url }
    const page = await get(`${url}/`)
    const kind = kindOfPage((await page.text()).slice(0, 200_000))
    // Without a sign-in, AdGuard Home's page is only called Login. Its API is known by asking for the sign-in.
    if (kind === 'other' && page.ok && new URL(page.url).pathname === '/login.html') {
      const { status } = await get(`${url}/control/status`)
      if (status === 401 || status === 403) return { kind: 'adguard', url }
    }
    return { kind, url }
  } catch {
    return undefined
  }
}

/** What answers DNS at this address, by the web page next to it. */
export async function identify(address: string): Promise<DnsServer> {
  const looked = await Promise.all(
    ['', ':3000', ':8080', ':81', ':5380'].map((port) => look(`http://${address}${port}`)),
  )
  const known = looked.find((l) => l && l.kind !== 'other')
  return { address, kind: known?.kind ?? 'other', url: known?.url ?? null }
}

/** What this server itself says, whichever one the computer uses. address null: it has no record. */
export type DnsAnswer = { server: string; answers: boolean; address: string | null; ttl: number | null }
export async function askServer(server: string): Promise<DnsAnswer> {
  const resolver = new Resolver({ timeout: 2500, tries: 1 })
  resolver.setServers([server])
  try {
    const [first] = await resolver.resolve4(NAME, { ttl: true })
    return { server, answers: true, address: first?.address ?? null, ttl: first?.ttl ?? null }
  } catch (e) {
    const { code } = e as NodeJS.ErrnoException
    return { server, answers: code === 'ENOTFOUND' || code === 'ENODATA', address: null, ttl: null }
  }
}

/** The DNS servers this computer uses, which came from the router and so are the appliances' too. */
export function dnsServers(): Promise<DnsServer[]> {
  const own = getServers().filter((a) => isIPv4(a) && isPrivate(a) && !a.startsWith('127.'))
  return Promise.all([...new Set(own)].slice(0, 4).map(identify))
}

async function said(reply: Response, what: string): Promise<never> {
  if (reply.status === 401 || reply.status === 403) throw new Error(`${what} refuses this login.`)
  if (reply.status === 429) throw new Error(`${what} had too many wrong logins. Wait a few minutes.`)
  throw new Error(`${what} answered ${reply.status}: ${(await reply.text()).slice(0, 200)}`)
}

async function adguard(base: string, { user, password }: Login, records: DnsRecord[]): Promise<void> {
  const what = 'AdGuard Home'
  const headers = {
    Authorization: `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`,
    'Content-Type': 'application/json',
  }
  const post = async (path: string, body: unknown) => {
    const reply = await get(`${base}/control/rewrite/${path}`, { method: 'POST', headers, body: JSON.stringify(body) })
    if (!reply.ok) await said(reply, what)
  }
  const list = await get(`${base}/control/rewrite/list`, { headers })
  if (!list.ok) await said(list, what)
  const old = ((await list.json()) as { domain: string; answer: string }[] | null) ?? []
  for (const { name, address } of records) {
    const ours = old.filter((r) => r.domain.toLowerCase() === name)
    if (!ours.some((r) => r.answer === address)) await post('add', { domain: name, answer: address, enabled: true })
    for (const { domain, answer } of ours) if (answer !== address) await post('delete', { domain, answer })
  }
}

async function pihole(base: string, { password }: Login, records: DnsRecord[]): Promise<void> {
  const what = 'Pi-hole'
  const login = await get(`${base}/api/auth`, { method: 'POST', body: JSON.stringify({ password }) })
  if (!login.ok) await said(login, what)
  const { session } = (await login.json()) as { session: { sid: string | null } }
  const headers = { 'X-FTL-SID': session.sid ?? '' }
  const hosts = `${base}/api/config/dns/hosts`
  const change = async (method: string, line: string) => {
    const reply = await get(`${hosts}/${encodeURIComponent(line)}`, {
      method,
      headers,
      signal: AbortSignal.timeout(20_000),
    })
    if (!reply.ok) await said(reply, what)
  }
  try {
    const list = await get(hosts, { headers })
    if (!list.ok) await said(list, what)
    const { config } = (await list.json()) as { config: { dns: { hosts: string[] } } }
    let changed = false
    for (const { name, address } of records) {
      const ours = config.dns.hosts.filter((h) => h.toLowerCase().split(/\s+/).slice(1).includes(name))
      const line = `${address} ${name}`
      if (ours.includes(line)) continue
      changed = true
      await change('PUT', line)
      // A line with more names than this one stays.
      for (const old of ours) if (old !== line && old.split(/\s+/).length === 2) await change('DELETE', old)
    }
    // It would give LG's own address, which it remembers, for up to five more minutes.
    if (changed) await get(`${base}/api/action/restartdns`, { method: 'POST', headers }).catch(() => {})
  } finally {
    if (session.sid) await get(`${base}/api/auth`, { method: 'DELETE', headers }).catch(() => {})
  }
}

export async function addRecord(
  kind: 'adguard' | 'pihole',
  base: string,
  login: Login,
  records: DnsRecord[],
): Promise<void> {
  const url = new URL(base)
  if (!/^https?:$/.test(url.protocol)) throw new Error('The address has to start with http:// or https://')
  try {
    await (kind === 'adguard' ? adguard : pihole)(url.origin, login, records)
  } catch (e) {
    const cause = (e as Error).cause as Error | undefined
    if (cause || (e as Error).name === 'TimeoutError')
      throw new Error(`Nothing answers at ${url.origin} (${cause?.message || 'no answer'}).`)
    throw e
  }
}
