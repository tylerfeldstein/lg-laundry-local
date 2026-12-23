// The tool in the terminal, against a stand-in for an appliance in setup mode (appliance.ts).
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isPrivate } from '../src/check.ts'
import { wifiDevice } from '../src/network/wifi.ts'
import { appliance, close, UUID } from './appliance.ts'

const PASSWORD = 'correct horse'

afterEach(() => {
  close()
})

async function run(port: number, ...args: string[]) {
  // With --typed, not one of the tool's own, the Wi-Fi's name is typed.
  const typed = args[0] === '--typed'
  if (typed) args.shift()
  const dir = mkdtempSync(join(tmpdir(), 'lg-setup-'))
  const child = spawn(process.execPath, [join(import.meta.dirname, '../src/setup.ts'), '--no-rejoin', ...args], {
    env: {
      ...process.env,
      THINQ_DEVICE_IP: '127.0.0.1',
      THINQ_DEVICE_PORT: String(port),
      THINQ_WIFI_SSID: typed ? '' : 'Home',
      THINQ_WIFI_PASSWORD: PASSWORD,
      THINQ_PKI_DIR: join(dir, 'pki'),
      THINQ_CAPTURES_DIR: join(dir, 'captures'),
    },
  })
  if (typed) child.stdin.write('Typed Wi-Fi\n')
  let out = ''
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (d) => {
      out += d
    })
  const code = await new Promise<number | null>((done) => child.on('close', done))
  const read = (end: string) =>
    readdirSync(join(dir, 'captures'))
      .filter((f) => f.endsWith(end))
      .map((f) => readFileSync(join(dir, 'captures', f), 'utf8'))
      .join('\n')
  return { code, out, files: read(''), log: read('.log') }
}

describe('the setup tool', () => {
  it('sets an appliance up and prints what to add', async () => {
    const { got, port } = await appliance(['N', 'N'])
    const { code, out, files } = await run(port, '--skip-check')
    expect(out).toContain(`- id: ${UUID.toLowerCase()}\n      name: Dryer\n      type: dryer`)
    expect(code).toBe(0)
    expect(got.map((m) => m.cmd)).toEqual(['getDeviceInfo', 'setCertInfo', 'setApInfo', 'releaseDev'])
    expect(got[2]?.data).toMatchObject({
      ssid: Buffer.from('Home').toString('base64'),
      password: Buffer.from(PASSWORD).toString('base64'),
      security: 'WPA2_PSK',
      cipher: 'AES',
    })
    for (const text of [out, files]) {
      expect(text).not.toContain(PASSWORD)
      expect(text).not.toContain(Buffer.from(PASSWORD).toString('base64'))
    }
  }, 20_000)

  it('keeps a log that can be posted', async () => {
    const { port } = await appliance(['N', 'N'])
    const { code, out, log } = await run(port, '--typed', '--skip-check')
    expect(code, out).toBe(0)
    const lines = log.trim().split('\n')
    expect(lines.length).toBeGreaterThan(8)
    for (const line of lines) expect(line.split(' | '), line).toHaveLength(5)
    expect(log).toMatch(/ INFO setup \| dryer-cdef \| received \| /)
    for (const secret of [
      'Typed Wi-Fi',
      Buffer.from('Typed Wi-Fi').toString('base64'),
      PASSWORD,
      UUID,
      UUID.toLowerCase(),
      '127.0.0.1',
    ])
      expect(log).not.toContain(secret)
  }, 20_000)

  it('clears an earlier registration, and says so when the appliance keeps it', async () => {
    const { got, port } = await appliance(['Y', 'Y'])
    const { code, out } = await run(port, '--skip-check')
    expect(code).toBe(0)
    expect(got.map((m) => m.cmd).slice(0, 3)).toEqual(['getDeviceInfo', 'setDeviceInit', 'getDeviceInfo'])
    expect(out).toContain('delete it in the LG ThinQ app')
  }, 20_000)

  it('stops when the appliance refuses the Wi-Fi settings', async () => {
    const { got, port } = await appliance(['N', 'N'], '202', 'setApInfo')
    const { code, out } = await run(port, '--skip-check')
    expect(code).toBe(1)
    expect(out).toContain('refused setApInfo: result 105')
    expect(got.map((m) => m.cmd)).not.toContain('releaseDev')
  }, 20_000)

  it('--info-only changes nothing', async () => {
    const { got, port } = await appliance(['Y', 'N'], '401')
    const { code, out } = await run(port, '--info-only')
    expect(code).toBe(0)
    expect(got.map((m) => m.cmd)).toEqual(['getDeviceInfo'])
    expect(out).toContain('neither a washer (201) nor a dryer (202)')
  }, 20_000)
})

describe('the network check', () => {
  it('tells home addresses from public ones', () => {
    for (const a of ['10.1.2.3', '172.16.0.1', '172.31.0.1', '192.168.1.1', '100.64.0.1'])
      expect(isPrivate(a)).toBe(true)
    for (const a of ['3.5.6.7', '172.32.0.1', '192.169.0.1', '100.128.0.1']) expect(isPrivate(a)).toBe(false)
  })
})

describe('wifiDevice', () => {
  it('finds the Wi-Fi port on any Mac', () => {
    const ports =
      '\nHardware Port: Ethernet\nDevice: en0\nEthernet Address: x\n\nHardware Port: Wi-Fi\nDevice: en1\nEthernet Address: y\n'
    expect(wifiDevice(ports)).toBe('en1')
    expect(wifiDevice('')).toBeUndefined()
  })
})
