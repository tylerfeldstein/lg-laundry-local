// SoftAP setup client: puts a ThinQ2 appliance in Wi-Fi setup mode on the home Wi-Fi. The appliance then asks
// https://common.lgthinq.com/route and enrolls with Home Assistant's lg_laundry.
// README.md has the steps; ../docs/developers/protocol.md the protocol findings.
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Args, ciphers, parseArgs, usage } from './args.ts'
import { checkHome, Problem } from './check.ts'
import { config } from './config.ts'
import { checkEncryptVal, ensureSetupKey } from './pki.ts'
import { connect, Session } from './session.ts'
import { addSecret, startTranscript } from './transcript.ts'
import { rejoin } from './wifi.ts'

const JOIN_TIMEOUT = 15 * 60_000
const TYPES: Record<string, string> = { '201': 'washer', '202': 'dryer' }

async function prompt(question: string, hidden = false): Promise<string> {
  process.stdout.write(question)
  const stdin = process.stdin
  const raw = hidden && stdin.isTTY
  if (raw) stdin.setRawMode(true)
  return new Promise((resolve) => {
    let value = ''
    const onData = (buf: Buffer) => {
      for (const ch of buf.toString('utf8')) {
        if (ch === '\r' || ch === '\n') {
          stdin.off('data', onData)
          if (raw) stdin.setRawMode(false)
          stdin.pause()
          process.stdout.write('\n')
          resolve(value)
          return
        }
        if (ch === '\u0003') {
          if (raw) stdin.setRawMode(false)
          process.exit(130)
        }
        if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1)
        else value += ch
      }
    }
    stdin.resume()
    stdin.on('data', onData)
  })
}

// The appliance's setup connection. When it isn't there yet, wait for this computer to join its network.
async function connectAppliance(wait: boolean) {
  if (!wait) return connect()
  try {
    return await connect(3000)
  } catch {}
  console.log(
    '\nNow put the appliance in Wi-Fi setup mode (README.md, "Setting an appliance up") and join this computer to its ' +
      'network, LGE_<model>_<xxxx>. The password is the last four characters, twice. Waiting for it...',
  )
  const end = Date.now() + JOIN_TIMEOUT
  for (;;) {
    try {
      return await connect(4000)
    } catch (e) {
      if (Date.now() > end) throw e
      await sleep(1500)
    }
  }
}

async function main(args: Args) {
  const transcript = startTranscript(config.capturesDir)
  console.log('setup', {
    ...args,
    transcript,
    platform: process.platform,
    runtime: process.versions.bun ? 'bun' : process.version,
  })

  if (args.check || !(args.skipCheck || args.infoOnly)) {
    console.log('Checking what the appliance will need on the home network (this computer has to be on it now)...')
    try {
      await checkHome()
    } catch (e) {
      if (!(e instanceof Problem)) throw e
      throw new Problem(
        `${e.message}\n\nThe appliance would fail at the same point. Fix this first and run it again` +
          `${args.check ? '' : ", or pass --skip-check if this computer is already on the appliance's network"}.`,
      )
    }
    if (args.check) {
      console.log(
        '\nEverything an appliance needs answers. It was checked from this computer: the appliance needs to reach the same DNS server and ports.',
      )
      return
    }
  }

  let ssid = process.env.THINQ_WIFI_SSID ?? ''
  let password = process.env.THINQ_WIFI_PASSWORD ?? ''
  addSecret(password)
  if (!args.infoOnly) {
    if (!ssid) ssid = await prompt('Home Wi-Fi name (2.4 GHz) the appliance should join: ')
    if (!password && args.security !== 'OPEN') password = await prompt('Home Wi-Fi password (not shown): ', true)
    addSecret(password)
    if (!ssid) throw new Error('the Wi-Fi name is needed')
    if (args.security !== 'OPEN' && password.length < 8) throw new Error('a Wi-Fi password has at least 8 characters')
  }

  const key = ensureSetupKey(config.pkiDir)
  console.log(`Connecting to the appliance at ${config.deviceIp}:${config.devicePort}...`)
  const s = new Session(await connectAppliance(!args.infoOnly))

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
  if (!args.infoOnly && (d.isReg === 'Y' || args.init)) {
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
  writeFileSync(join(config.capturesDir, `setup-${d.uuid ?? 'unknown'}.json`), JSON.stringify(info, null, 2))
  console.log(
    `\nAppliance: model=${d.modelName} deviceType=${d.deviceType} uuid=${d.uuid} modem=${d.modemVer}/${d.demandType} ` +
      `protocol=${d.protocolVer} isReg=${d.isReg} lastError=${d.errorCode}/${d.subErrorCode}`,
  )
  const type = TYPES[d.deviceType ?? '']
  if (!type)
    console.warn(`!! Type ${d.deviceType} is neither a washer (201) nor a dryer (202). lg_laundry can't read it.`)
  checkEncryptVal(d.encrypt_val, d.uuid, key.keyFile)
  if (args.infoOnly) return

  const otp = randomBytes(36).toString('base64url').slice(0, 48)
  await s.request('setCertInfo', { otp, svccode: 'SVC202', svcphase: 'OP', constantConnect: 'Y' })
  await s.request(
    'setApInfo',
    {
      format: 'B64',
      ssid: Buffer.from(ssid).toString('base64'),
      security: args.security,
      cipher: ciphers[args.security],
      password: Buffer.from(password).toString('base64'),
      constantConnect: 'Y',
    },
    { log: false },
  )
  await s.request('releaseDev', undefined, { expectReply: false })
  await sleep(1000)
  console.log('\nreleaseDev sent: the appliance is leaving setup mode and joining the home Wi-Fi.')

  if (args.noRejoin || !rejoin(ssid)) console.log('Switch this computer back to the home Wi-Fi now.')
  console.log('\nWithin a minute or two the Wi-Fi icon on the appliance should stop blinking and stay lit.')
  if (type) {
    const name = type === 'washer' ? 'Washer' : 'Dryer'
    console.log(
      '\nIf it is new, add it to configuration.yaml and restart Home Assistant. If lg_laundry: and appliances: are ' +
        'already there, add only the last three lines below them:\n\nlg_laundry:\n  appliances:\n' +
        `    - id: ${d.uuid?.toLowerCase()}\n      name: ${name}\n      type: ${type}`,
    )
  }
  console.log('\nThen see README.md, "Check the result".')
}

let args: Args
try {
  args = parseArgs(process.argv.slice(2))
} catch (e) {
  console.error((e as Error).message)
  process.exit(2)
}
if (args.help) {
  console.log(usage)
  process.exit(0)
}
main(args).then(
  () => process.exit(0),
  (e) => {
    console.error('\nNot done:', (e as Error).message ?? e)
    process.exit(1)
  },
)
