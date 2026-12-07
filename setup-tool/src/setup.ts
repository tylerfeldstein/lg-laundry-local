// SoftAP setup client: puts a ThinQ2 appliance in Wi-Fi setup mode on the home Wi-Fi. The appliance then asks
// https://common.lgthinq.com/route and enrolls with Home Assistant's lg_laundry.
// README.md has the steps; ../docs/protocol.md the protocol findings.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { type Args, parseArgs, usage } from './args.ts'
import { config } from './config.ts'
import { checkEncryptVal, ensureSetupKey } from './pki.ts'
import { connect, Session } from './session.ts'
import { addSecret, startTranscript } from './transcript.ts'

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

async function main(args: Args) {
  const transcript = startTranscript(config.capturesDir)
  console.log('setup', { ...args, ...config, transcript })

  let ssid = process.env.THINQ_WIFI_SSID ?? ''
  let password = process.env.THINQ_WIFI_PASSWORD ?? ''
  addSecret(password)
  if (!args.infoOnly) {
    if (!ssid) ssid = await prompt('Home Wi-Fi name (2.4 GHz) the appliance should join: ')
    if (!password) password = await prompt('Home Wi-Fi password (not shown): ', true)
    addSecret(password)
    if (!ssid || !password) throw new Error('the Wi-Fi name and password are both needed')
  }

  const key = ensureSetupKey(config.pkiDir)
  console.log(
    `Connecting to the appliance at ${config.deviceIp}:${config.devicePort} (the Mac must be on its LGE_ network)...`,
  )
  const s = new Session(await connect())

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
  }
  writeFileSync(join(config.capturesDir, `setup-${d.uuid ?? 'unknown'}.json`), JSON.stringify(info, null, 2))
  console.log(
    `\nAppliance: model=${d.modelName} deviceType=${d.deviceType} uuid=${d.uuid} modem=${d.modemVer}/${d.demandType} ` +
      `protocol=${d.protocolVer} isReg=${d.isReg} lastError=${d.errorCode}/${d.subErrorCode}`,
  )
  checkEncryptVal(d.encrypt_val, d.uuid, key.keyFile)
  if (args.infoOnly) return

  const otp = randomBytes(36).toString('base64url').slice(0, 48)
  await s.request('setCertInfo', { otp, svccode: 'SVC202', svcphase: 'OP', constantConnect: 'Y' })
  await s.request(
    'setApInfo',
    {
      format: 'B64',
      ssid: Buffer.from(ssid).toString('base64'),
      security: 'WPA2_PSK',
      cipher: 'AES',
      password: Buffer.from(password).toString('base64'),
      constantConnect: 'Y',
    },
    { log: false },
  )
  await s.request('releaseDev', undefined, { expectReply: false })
  await sleep(1000)
  console.log('\nreleaseDev sent: the appliance is leaving setup mode and joining the home Wi-Fi.')

  if (!args.noRejoin) {
    console.log(`Rejoining "${ssid}" on ${config.wifiInterface} (password from the keychain)...`)
    try {
      execFileSync('networksetup', ['-setairportnetwork', config.wifiInterface, ssid], { stdio: 'inherit' })
    } catch {
      console.warn('Could not rejoin automatically: switch the Mac back to the home Wi-Fi now.')
    }
  }
  console.log(
    'Next: the appliance asks common.lgthinq.com/route, gets its certificate and connects to your MQTT broker. ' +
      'Check sensor.washer_status / sensor.dryer_status in Home Assistant (setup-tool/README.md, "Check the result").',
  )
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
    console.error('setup failed:', (e as Error).message ?? e)
    process.exit(1)
  },
)
