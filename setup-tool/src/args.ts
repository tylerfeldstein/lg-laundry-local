export const usage = `Usage: bun run setup [--init] [--info-only] [--no-rejoin]

Puts an LG ThinQ2 appliance (washer, dryer) that is in Wi-Fi setup mode on the home Wi-Fi. The Mac must be
joined to the appliance's own network (LGE_XXX_yyyy) first. Afterwards the appliance enrolls by itself with
Home Assistant's lg_laundry at https://common.lgthinq.com.

  --init        always send setDeviceInit (clear an earlier registration); sent anyway when isReg=Y
  --info-only   only read getDeviceInfo; no Wi-Fi name or password needed, nothing changes on the appliance
  --no-rejoin   don't switch the Mac back to the home Wi-Fi afterwards
  -h, --help    this text

Environment: THINQ_WIFI_SSID, THINQ_WIFI_PASSWORD (otherwise prompted; the password is not echoed),
THINQ_DEVICE_IP (192.168.120.254), THINQ_WIFI_INTERFACE (en0), THINQ_API_SERVER, THINQ_MQTT_SERVER.`

export type Args = { help: boolean; init: boolean; infoOnly: boolean; noRejoin: boolean }

export function parseArgs(argv: string[]): Args {
  const args: Args = { help: false, init: false, infoOnly: false, noRejoin: false }
  for (const a of argv) {
    if (a === '-h' || a === '--help') args.help = true
    else if (a === '--init') args.init = true
    else if (a === '--info-only') args.infoOnly = true
    else if (a === '--no-rejoin') args.noRejoin = true
    else throw new Error(`unknown argument: ${a}\n\n${usage}`)
  }
  return args
}
