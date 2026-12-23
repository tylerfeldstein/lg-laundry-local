// The log of the setup in the browser: whoever reads it has to see what was done, what came of it, and nothing private.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { Problem } from '../src/check.ts'
import { startTranscript } from '../src/transcript.ts'
import { type Parts, real, shorten } from '../src/web/engine.ts'
import type { HomeAssistant } from '../src/web/home.ts'
import { serve } from '../src/web/server.ts'

const dir = mkdtempSync(join(tmpdir(), 'lg-log-'))
const ID = '00000000-0000-4000-8000-0000000000ab'
const NAMES = ['laundry.example.com', 'MyHomeWifi', 'correct horse', 'Phone of Someone', '192.168.', ID]
const machine = {
  id: ID,
  name: 'Washer',
  type: 'washer',
  model: 'F3P2',
  connected: true,
  state: 'idle',
  model_file: null,
}
const machines: unknown[] = []
const screen: string[] = []
let it_: Awaited<ReturnType<typeof serve>>

const parts = {
  ...real,
  addressOf: async () => '192.168.1.20',
  checkHome: async () => {
    throw new Problem('common.lgthinq.com is 203.0.113.9, which isn’t on your network', 'not-home')
  },
  wifi: { ...real.wifi, scan: async () => [{ ssid: 'MyHomeWifi', on24: true, security: 'WPA2_PSK' }] },
  waitForAppliance: async () => {
    throw new TypeError('something is undefined')
  },
  home: (address: string, client: string) =>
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
        mqtt: false,
        settings: { mqtt_server: null, mqtt_host: null, https_port: null, yaml: false },
        integration: 'on',
        ways: [],
        own: ['192.168.1.20'],
        phones: [{ id: '1', name: 'Phone of Someone' }],
      }),
      appliances: async () => ({ appliances: machines, new: [] }),
      diagnostics: async () =>
        `LG Laundry 1.1.0 (built-in)\n12:00 WARNING mqtt | - | tls_failed | from https://laundry.example.com | -`,
    }) as unknown as HomeAssistant,
} as unknown as Parts

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation((text: string) => void screen.push(text))
  startTranscript(dir, 'setup', true)
  it_ = await serve(0, 'key', false, parts)
})
afterAll(async () => {
  await it_.engine.close()
  it_.server.closeAllConnections()
  it_.server.close()
  rmSync(dir, { recursive: true, force: true })
})

it('has every step, how it ended, and what changed, in one form and without anything private', async () => {
  const base = `http://127.0.0.1:${(it_.server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown = {}) =>
    fetch(`${base}/api/${path}`, { method: 'POST', headers: { 'x-key': 'key' }, body: JSON.stringify(body) })
  const job = async (name: string, body: unknown = {}) => {
    await post(name, body)
    await vi.waitFor(() => expect(it_.engine.state.job).toBeNull())
  }
  const { go } = (await (await post('sign-in', { url: 'https://laundry.example.com' })).json()) as { go: string }
  await fetch(go, { redirect: 'manual' })
  machines.push(machine)
  await job('look')
  machines[0] = { ...machine, connected: false }
  await job('look')
  await job('networks')
  await job('check')
  await job('machine', { ssid: 'MyHomeWifi', password: 'correct horse', security: 'WPA2_PSK', network: '' })
  await job('machine', { ssid: 'MyHomeWifi', password: 'short', security: 'WPA2_PSK', network: '' })
  await post('page-error', { text: 'x is not a function' })

  const file = readFileSync(join(dir, readdirSync(dir)[0] ?? ''), 'utf8')
  expect(screen.join('\n')).toBe(file.trimEnd()) // the terminal has the same lines
  for (const l of file.trimEnd().split('\n')) {
    expect(l).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z (INFO|WARNING|ERROR) setup \| /)
    expect(l.split(' | ')).toHaveLength(5)
  }
  for (const wanted of [
    '| signed_in | Signed in to Home Assistant | address=https://<server> ios_devices=1 own_addresses=x.x.x.20',
    '| done | Signing in | job=sign-in seconds=',
    'washer-00ab | machine | The machine, as Home Assistant has it | type=washer model=F3P2 connected=yes state=idle',
    'washer-00ab | machine | The machine isn’t connected | ',
    '| networks | Looked for Wi-Fi networks | machines=- others=1',
    'where=network check=dns state=failed',
    'why=not-home',
    '| machine_input | What was entered for the machine | security=WPA2_PSK on_2_4_ghz=yes',
    'something is undefined | job=machine',
    '| refused | A Wi-Fi password has at least 8 characters. | job=machine why=input',
    'ERROR setup | - | page_error | x is not a function | -',
  ])
    expect(file).toContain(wanted)
  expect(file).toMatch(/something is undefined \| .* at="?.*log\.test\.ts/) // a mistake of ours: where it was

  const all = (await (await fetch(`${base}/api/log`, { headers: { 'x-key': 'key' } })).json()) as string
  expect(all).toContain('LG Laundry 1.1.0 (built-in)')
  expect(all).toContain('tls_failed')
  for (const secret of NAMES) expect(all).not.toContain(secret)
})

it('keeps the first line and the latest ones when it is too long for an issue', () => {
  const text = Array.from({ length: 1000 }, (_, i) => `line ${i} ${'x'.repeat(100)}`).join('\n')
  const short = shorten(text)
  expect(short.length).toBeLessThan(28_100)
  expect(short.startsWith('line 0 ')).toBe(true)
  expect(short).toContain('earlier lines are left out')
  expect(short.split('\n').at(-1)).toMatch(/^line 999 /)
  expect(shorten('a\nb\n')).toBe('a\nb')
})
