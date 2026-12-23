export const usage = `Usage: node src/setup.ts [options]

Puts an LG ThinQ2 appliance (washer, dryer) on the home Wi-Fi, where it enrolls by itself with Home Assistant's
lg_laundry. Start it on the home network: it first checks that everything the appliance will need answers, then says
when to join the appliance's own network (LGE_XXX_yyyy or LG_Smart_XXX_open).

  --check       only check the home network's side (DNS, certificates, HTTPS, MQTT); changes nothing
  --info-only   only read the appliance's model and uuid, on its own network; changes nothing
  --skip-check  don't check first
  --init        clear an earlier registration even if the appliance reports none
  --no-rejoin   don't switch this computer back to the home Wi-Fi afterwards (it only can on a Mac)
  --security X  the home Wi-Fi's security: WPA2_PSK (default, also for WPA2/WPA3 mixed), WPA3_SAE, WPA_PSK or OPEN
  -h, --help    this text

Environment: THINQ_WIFI_SSID, THINQ_WIFI_PASSWORD (otherwise prompted; the password is not echoed),
THINQ_DEVICE_IP (192.168.120.254), THINQ_WIFI_INTERFACE (found by itself), THINQ_API_SERVER, THINQ_MQTT_SERVER.`

// The cipher that goes with each kind of security (anszom/rethink rethink-setup.ts). Only WPA2_PSK was tried here.
export const ciphers = { WPA2_PSK: 'AES', WPA3_SAE: 'AES', WPA_PSK: 'TKIP_AES', OPEN: 'NONE' } as const
export type Security = keyof typeof ciphers

export type Args = {
  help: boolean
  check: boolean
  skipCheck: boolean
  init: boolean
  infoOnly: boolean
  noRejoin: boolean
  security: Security
}

export function parseArgs(argv: string[]): Args {
  const args: Args = {
    help: false,
    check: false,
    skipCheck: false,
    init: false,
    infoOnly: false,
    noRejoin: false,
    security: 'WPA2_PSK',
  }
  const rest = [...argv]
  for (let a = rest.shift(); a !== undefined; a = rest.shift()) {
    if (a === '-h' || a === '--help') args.help = true
    else if (a === '--check') args.check = true
    else if (a === '--skip-check') args.skipCheck = true
    else if (a === '--init') args.init = true
    else if (a === '--info-only') args.infoOnly = true
    else if (a === '--no-rejoin') args.noRejoin = true
    else if (a === '--security') {
      const value = rest.shift() ?? ''
      if (!Object.hasOwn(ciphers, value))
        throw new Error(`--security must be one of ${Object.keys(ciphers).join(', ')}`)
      args.security = value as Security
    } else throw new Error(`unknown argument: ${a}\n\n${usage}`)
  }
  return args
}
