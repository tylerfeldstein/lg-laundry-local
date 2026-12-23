// The whole tool against a stand-in for an appliance in setup mode: TLS 1.2 with an old-fashioned certificate
// (1024-bit key, SHA-1), JSON objects without delimiters, as src/session.ts describes.
import { spawn } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync } from 'node:fs'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import tls from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { isPrivate } from '../src/check.ts'
import { JsonSplitter, type Msg } from '../src/session.ts'
import { wifiDevice } from '../src/wifi.ts'

// Made for this test; used nowhere else.
const key = `-----BEGIN PRIVATE KEY-----
MIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAwggJcAgEAAoGBANNdTODStYV/lzXl
bry6MlFoC2E7XJYLRBwLNFXr/3kRcV4BaU2itKxq5aPMUFr601J/LmFUJQwBeKuU
FNnX6ERoL6yMpBOzCU6G/t8Tdp5c8kzFQeBwNA+Bj3mdElBymDbLSEBDhZ6gMEXb
bwDaRShKUOidZmxsTmVPu+iSAbtjAgMBAAECgYAXyQUQu8V/m2cZwpLenBlzfcDi
FTsLC4ODoGMoVCFwr1zRllkSSoAIcxMahrB4PIexXeyLOVvd6QB6VnSuOxTBAYx2
ILFxT8kJDEGagFWhMgom0T4fYGD7Tpv/2YBqjt1UXlEhXQBOGOiWYnDlIkhMLWih
TyC397lHTGvWDF7DAQJBAPNCsY09yIySyX9n2eO4tbfQ0NUyIho0l8phUd/o+5B2
8mCn6Ir/aQAKkiigXxcpfTaUvpOCqq0KIBxLescGToECQQDebvzU/yE13OzpgcAT
y1Lo13LdP+/RURYM8VL49fS4wd73S9STJq3TSe5TaMRu4dKFHFNsb4nGuJ+rpEWo
qJ/jAkEAt2SQdusdRt1jC6o/mm6mkO3cgt5I13jO9sRn9WawQTlrgXMU3bWwc1eE
2RwOlGey/nMlOhBInCwGCU7eQS2AAQJAbURUS0WxSMZoUyT7+D1PUzZTJMC9zDNr
A5ygx8/7Ea+bGhxUJp0/kqWkv7CdnmKsidsqWABKzCXxud2OopWDRQJAKkxaNmxZ
u1t5FZ/RdxK1eQcKeTmHTRCEPyvWbNXPzCp0MzQ9zxjMDCavWhLmqK9sZUWnFYGV
MPuJANTXI/Wovw==
-----END PRIVATE KEY-----`
const cert = `-----BEGIN CERTIFICATE-----
MIIBkjCB/AIJANu8HqmY9v3hMA0GCSqGSIb3DQEBBQUAMA4xDDAKBgNVBAMMA0xH
RTAeFw0yNjEyMjMxNDUzNDdaFw00NjEyMTgxNDUzNDdaMA4xDDAKBgNVBAMMA0xH
RTCBnzANBgkqhkiG9w0BAQEFAAOBjQAwgYkCgYEA011M4NK1hX+XNeVuvLoyUWgL
YTtclgtEHAs0Vev/eRFxXgFpTaK0rGrlo8xQWvrTUn8uYVQlDAF4q5QU2dfoRGgv
rIykE7MJTob+3xN2nlzyTMVB4HA0D4GPeZ0SUHKYNstIQEOFnqAwRdtvANpFKEpQ
6J1mbGxOZU+76JIBu2MCAwEAATANBgkqhkiG9w0BAQUFAAOBgQAaUUN3TJBauRC5
AmUqXM9bebVdrWcyjxTcnbaAKRV9cqifaRtXJdW0J/xmFWjmM1Sd7m5hgYI9ZLXk
lRVsxaZg7MlkUxjQV4yR+hIjpHG6KbEILmPIkhR2o1KhM++THgRa+G7d79Rg6DSM
wT+4LCNk7XUSpP2qanQTK16hE7v3Og==
-----END CERTIFICATE-----`

const UUID = '01234567-89AB-CDEF-0123-456789ABCDEF'
const PASSWORD = 'correct horse'
let server: tls.Server | undefined

afterEach(() => {
  server?.close()
})

// `registered`: isReg before and after setDeviceInit.
async function appliance(registered: [string, string], deviceType = '202', refuse?: string) {
  const got: Msg[] = []
  server = tls.createServer(
    { key, cert, maxVersion: 'TLSv1.2', ciphers: 'ECDHE-RSA-AES256-SHA:@SECLEVEL=0' },
    (sock) => {
      const split = new JsonSplitter()
      let isReg = registered[0]
      sock.on('error', () => {})
      sock.on('data', (chunk) => {
        for (const text of split.push(chunk.toString())) {
          const msg = JSON.parse(text) as Msg
          got.push(msg)
          if (msg.cmd === 'releaseDev') return sock.end()
          let data: Record<string, string> = { result: msg.cmd === refuse ? '105' : '000', subErrorCode: 'NONE' }
          if (msg.cmd === 'getDeviceInfo')
            data = { uuid: UUID, modelName: 'RC90V9_USA', deviceType, isReg, encrypt_val: 'AAAA' }
          if (msg.cmd === 'setDeviceInit') isReg = registered[1]
          const reply = JSON.stringify({ type: 'response', cmd: msg.cmd, data })
          sock.write(reply.slice(0, 20))
          setTimeout(() => sock.write(reply.slice(20)), 5)
        }
      })
    },
  )
  await new Promise<void>((done) => server?.listen(0, '127.0.0.1', done))
  return { got, port: (server.address() as AddressInfo).port }
}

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
