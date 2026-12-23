// The Wi-Fi network an appliance opens in setup mode. The names and passwords are from
// https://www.lg.com/us/support/getting-started-with-lg-thinq and from real machines.
import type { Security } from '../args.ts'

/** LGE_Washer_1a2b, LG_Dishwasher_1a2b, LG_Smart_Dryer2_open, LGE_AC-1a-2b-3c, LGEwhisen_1a2b, [LG_Dishwasher]1234 */
export const isAppliance = (ssid: string) => /^(\[LG_|LG_|LGE_|LGE[a-z]+_|LG Smart )/i.test(ssid)

/** Empty for a network without one. `security`: what the network itself says, if this computer sees it. */
export function appliancePassword(ssid: string, security?: Security | null): string {
  if (security === 'OPEN') return ''
  if (ssid.startsWith('[')) return '1111122222'
  if (/([-_][0-9a-z]{2}){3}$/i.test(ssid)) return 'lge12345'
  if (/^LGE_|_[0-9a-z]{4}$/i.test(ssid) && !/_open$/i.test(ssid)) return ssid.slice(-4).repeat(2)
  return ''
}
