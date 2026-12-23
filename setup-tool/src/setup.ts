// The setup in a terminal; web.ts has it in the browser. Puts a ThinQ2 appliance in Wi-Fi setup mode on the home Wi-Fi. It then asks
// https://common.lgthinq.com/route and enrolls with Home Assistant's lg_laundry.
// ../docs/by-hand.md has the steps; ../docs/developers/protocol.md the protocol findings.
import { type Args, parseArgs, usage } from './args.ts'
import { checkHome, Problem } from './check.ts'
import { config } from './config.ts'
import { prompt } from './prompt.ts'
import { connect } from './session.ts'
import { setUp, waitForAppliance, wifiProblem } from './steps.ts'
import { addPrivate, addSecret, startTranscript } from './transcript.ts'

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
    if (!ssid) ssid = await prompt('Home Wi-Fi name (2.4 GHz) the appliance should join: ', 'private')
    if (!password && args.security !== 'OPEN') password = await prompt('Home Wi-Fi password (not shown): ', 'hidden')
    addSecret(password)
    addPrivate(ssid)
    const problem = wifiProblem({ ssid, password, security: args.security })
    if (problem) throw new Error(problem)
  }

  console.log(`Connecting to the appliance at ${config.deviceIp}:${config.devicePort}...`)
  const sock = args.infoOnly
    ? await connect()
    : await waitForAppliance(() =>
        console.log(
          '\nNow put the appliance in Wi-Fi setup mode (docs/by-hand.md, step 4) and join this computer to its ' +
            'network, whose name starts with LG (docs/troubleshooting.md has the passwords). Waiting for it...',
        ),
      )
  const { found, rejoined } = await setUp(
    sock,
    { ssid, password, security: args.security },
    { infoOnly: args.infoOnly, init: args.init, rejoin: !args.noRejoin },
  )
  if (args.infoOnly) return

  if (!rejoined) console.log('Switch this computer back to the home Wi-Fi now.')
  console.log('\nWithin a minute or two the Wi-Fi icon on the appliance should stop blinking and stay lit.')
  if (found.type) {
    const name = found.type === 'washer' ? 'Washer' : 'Dryer'
    console.log(
      '\nIf it is new, add it to configuration.yaml and restart Home Assistant. If lg_laundry: and appliances: are ' +
        'already there, add only the last three lines below them:\n\nlg_laundry:\n  appliances:\n' +
        `    - id: ${found.id}\n      name: ${name}\n      type: ${found.type}`,
    )
  }
  console.log('\nThen go on with docs/by-hand.md, step 5.')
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
