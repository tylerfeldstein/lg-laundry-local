// Setting one appliance up, from its setup network to the home Wi-Fi. The terminal (setup.ts) and the browser (web.ts) both run
// this. docs/developers/protocol.md has the protocol findings.
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { TLSSocket } from 'node:tls'
import { ciphers, type Security } from './args.ts'
import { config } from './config.ts'
import { rejoin } from './network/wifi.ts'
import { checkEncryptVal, ensureSetupKey } from './pki.ts'
import { connect, Session } from './session.ts'
import { about } from './transcript.ts'

const JOIN_TIMEOUT = 15 * 60_000
const TYPES: Record<string, 'washer' | 'dryer'> = { '201': 'washer', '202': 'dryer' }

export type Found = { id: string; model: string; type: 'washer' | 'dryer' | null }
export type Wifi = { ssid: string; password: string; security: Security }
export type Options = {
  infoOnly?: boolean
  init?: boolean
  rejoin?: boolean
  stage?: (stage: 'sending' | 'left') => void
}
export type Result = { found: Found; rejoined: boolean; keepsRegistration: boolean }

/** The appliance's setup connection. When it isn't there yet, waits for this computer to join its network. */
export async function waitForAppliance(waiting: () => void, signal?: AbortSignal): Promise<TLSSocket> {
  try {
    return await connect(3000)
  } catch {}
  waiting()
  const end = Date.now() + JOIN_TIMEOUT
  for (;;) {
    signal?.throwIfAborted()
    try {
      return await connect(4000)
    } catch (e) {
      if (Date.now() > end) throw e
      await sleep(1500, undefined, { signal })
    }
  }
}

export async function setUp(sock: TLSSocket, wifi: Wifi, options: Options = {}): Promise<Result> {
  const key = ensureSetupKey(config.pkiDir)
  const s = new Session(sock)
  const getInfo = () =>
    s.request('getDeviceInfo', {
      publicKey: key.publicKeyPem,
      constantConnect: 'Y',
      mqttServer: config.mqttServer,
      apiServer: config.apiServer,
    })
  let info = await getInfo()
  let d = info?.data ?? {}
  // An earlier setup (ours or LG's app) leaves a stored key, certificate and registration behind (isReg=Y).
  // setDeviceInit makes the module drop them and enroll afresh. --init forces it.
  if (!options.infoOnly && (d.isReg === 'Y' || options.init)) {
    console.log(`Module reports isReg=${d.isReg}; sending setDeviceInit to clear the earlier registration.`)
    await s.request('setDeviceInit', { set: 'true', constantConnect: 'Y' })
    info = await getInfo()
    d = info?.data ?? {}
    if (d.isReg === 'Y') {
      console.warn(
        '!! The appliance still reports an earlier registration (isReg=Y). Setup goes on, but if it never connects to ' +
          'MQTT, delete it in the LG ThinQ app, then run this again.',
      )
    }
  }
  mkdirSync(config.capturesDir, { recursive: true })
  writeFileSync(join(config.capturesDir, `setup-${d.uuid ?? 'unknown'}.json`), JSON.stringify(info, null, 2))
  console.log(
    `\nAppliance: model=${d.modelName} deviceType=${d.deviceType} uuid=${d.uuid} modem=${d.modemVer}/${d.demandType} ` +
      `protocol=${d.protocolVer} isReg=${d.isReg} lastError=${d.errorCode}/${d.subErrorCode}`,
  )
  const type = TYPES[d.deviceType ?? ''] ?? null
  if (d.uuid) about(type ?? 'appliance', d.uuid)
  if (!type)
    console.warn(`!! Type ${d.deviceType} is neither a washer (201) nor a dryer (202). lg_laundry can't read it.`)
  checkEncryptVal(d.encrypt_val, d.uuid, key.keyFile)
  const result = {
    found: { id: (d.uuid ?? '').toLowerCase(), model: d.modelName ?? '', type },
    rejoined: false,
    keepsRegistration: !options.infoOnly && d.isReg === 'Y',
  }
  if (options.infoOnly) return result

  options.stage?.('sending')
  const otp = randomBytes(36).toString('base64url').slice(0, 48)
  await s.request('setCertInfo', { otp, svccode: 'SVC202', svcphase: 'OP', constantConnect: 'Y' })
  await s.request(
    'setApInfo',
    {
      format: 'B64',
      ssid: Buffer.from(wifi.ssid).toString('base64'),
      security: wifi.security,
      cipher: ciphers[wifi.security],
      password: Buffer.from(wifi.password).toString('base64'),
      constantConnect: 'Y',
    },
    { log: false },
  )
  await s.request('releaseDev', undefined, { expectReply: false })
  await sleep(1000)
  console.log('\nreleaseDev sent: the appliance is leaving setup mode and joining the home Wi-Fi.')
  options.stage?.('left')
  result.rejoined = options.rejoin !== false && (await rejoin({ ssid: wifi.ssid }))
  return result
}

/** What is wrong with a Wi-Fi name and password, before the appliance is told. */
export function wifiProblem({ ssid, password, security }: Wifi): string | undefined {
  if (!ssid) return 'the Wi-Fi name is needed'
  if (security !== 'OPEN' && password.length < 8) return 'a Wi-Fi password has at least 8 characters'
  return undefined
}
