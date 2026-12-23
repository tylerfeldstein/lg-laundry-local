// This computer's Wi-Fi: seeing the networks around, joining the appliance's, and going back home. Each system has its own
// tools for it, and none needs anything installed: macOS CoreWLAN through osascript and networksetup, Windows netsh, Linux
// NetworkManager's nmcli. Where they don't work, the user joins by hand and setup goes on.
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Security } from '../args.ts'
import { config } from '../config.ts'

const exec = promisify(execFile)
const run = async (command: string, ...args: string[]) =>
  (await exec(command, args, { encoding: 'utf8', timeout: 45_000, windowsHide: true })).stdout

/** `on24`: whether it is there on 2.4 GHz, the only band the appliances have. null: not known. */
export type Network = { ssid: string; on24: boolean | null; security: Security | null }

/** LGE_Washer_1a2b, which has a password, or LG_Smart_Dryer2_open, which has none. */
export const isAppliance = (ssid: string) => /^(LGE_.+_?[0-9a-z]{4}|LG_Smart_.+)$/i.test(ssid)
/** The last four characters of the network's name, twice. Empty for one that is open. */
export const appliancePassword = (ssid: string) => (/^LGE_/i.test(ssid) ? ssid.slice(-4).repeat(2) : '')

/** The device of the Mac's Wi-Fi port in `networksetup -listallhardwareports`: en0 on most, en1 on many iMacs and minis. */
export function wifiDevice(ports: string): string | undefined {
  return /Hardware Port: (?:Wi-Fi|AirPort)\s+Device: (\S+)/.exec(ports)?.[1]
}

const macDevice = async () =>
  config.wifiInterface ?? wifiDevice(await run('networksetup', '-listallhardwareports')) ?? 'en0'

// CWSecurity: 1 WEP; 2, 3 WPA; 4, 5 WPA2; 11 WPA3; 13 WPA2 and WPA3 mixed. CWChannelBand: 1 is 2.4 GHz.
const MAC_SCAN = `
ObjC.import('CoreWLAN')
const found = $.CWWiFiClient.sharedWiFiClient.interface.scanForNetworksWithSSIDError($(), null)
const all = found.isNil() ? [] : ObjC.unwrap(found.allObjects)
JSON.stringify(all.filter((n) => !n.ssid.isNil()).map((n) => ({
  ssid: ObjC.unwrap(n.ssid),
  on24: Number(n.wlanChannel.channelBand) === 1,
  security: [4, 5, 13].some((s) => n.supportsSecurity(s)) ? 'WPA2_PSK' : n.supportsSecurity(11) ? 'WPA3_SAE'
    : [2, 3].some((s) => n.supportsSecurity(s)) ? 'WPA_PSK' : n.supportsSecurity(0) ? 'OPEN' : null,
})))`

const kindOf = (text: string): Security | null =>
  /WPA2/i.test(text)
    ? 'WPA2_PSK'
    : /WPA3/i.test(text)
      ? 'WPA3_SAE'
      : /WPA/i.test(text)
        ? 'WPA_PSK'
        : /^(open|--)?$/i.test(text.trim())
          ? 'OPEN'
          : null

/** `nmcli -t -f SSID,FREQ,SECURITY device wifi list`: a colon in a name is written as \\: */
export function fromNmcli(text: string): Network[] {
  return text.split('\n').flatMap((line) => {
    const [ssid, freq = '', security = ''] = line.split(/(?<!\\):/).map((p) => p.replace(/\\(.)/g, '$1'))
    return ssid ? [{ ssid, on24: Number.parseInt(freq, 10) < 3000, security: kindOf(security) }] : []
  })
}

/** `netsh wlan show networks mode=bssid`. Its words are in the system's language, so this goes by their order and by the values. */
export function fromNetsh(text: string): Network[] {
  return text
    .split(/^SSID \d+ *: ?/m)
    .slice(1)
    .flatMap((part) => {
      const lines = part.split(/\r?\n/)
      const ssid = (lines[0] ?? '').trim()
      const value = (line = '') => line.slice(line.indexOf(':') + 1).trim()
      const bands = [...part.matchAll(/: *(2[.,]4|5|6) GHz/g)].map((m) => m[1]?.startsWith('2'))
      const channels = [...part.matchAll(/: (\d{1,3})\s*$/gm)].map((m) => Number(m[1]) <= 14)
      const on24 = bands.length ? bands.includes(true) : channels.length ? channels.includes(true) : null
      return ssid ? [{ ssid, on24, security: kindOf(value(lines[2])) }] : []
    })
}

/** One line for each name: a network has one for each access point and band. */
export function merge(networks: Network[]): Network[] {
  const all = new Map<string, Network>()
  for (const n of networks) {
    const before = all.get(n.ssid)
    all.set(n.ssid, before ? { ...before, on24: before.on24 || n.on24, security: before.security ?? n.security } : n)
  }
  return [...all.values()].sort((a, b) => a.ssid.localeCompare(b.ssid))
}

/** The networks around, or null if this system doesn't tell. */
export async function scan(): Promise<Network[] | null> {
  try {
    if (process.platform === 'darwin')
      return merge(JSON.parse(await run('osascript', '-l', 'JavaScript', '-e', MAC_SCAN)))
    if (process.platform === 'win32')
      return merge(fromNetsh(await run('netsh', 'wlan', 'show', 'networks', 'mode=bssid')))
    return merge(
      fromNmcli(await run('nmcli', '-t', '-f', 'SSID,FREQ,SECURITY', 'device', 'wifi', 'list', '--rescan', 'yes')),
    )
  } catch (e) {
    console.warn('The Wi-Fi networks around could not be read:', (e as Error).message.split('\n')[0])
    return null
  }
}

const xml = (text: string) => text.replace(/[<>&'"]/g, (c) => `&#${c.charCodeAt(0)};`)
export const windowsProfile = (ssid: string, password: string) => `<?xml version="1.0"?>
<WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>${xml(ssid)}</name>
<SSIDConfig><SSID><name>${xml(ssid)}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>manual</connectionMode>
<MSM><security><authEncryption><authentication>${password ? 'WPA2PSK' : 'open'}</authentication><encryption>${password ? 'AES' : 'none'}</encryption><useOneX>false</useOneX></authEncryption>
${password ? `<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>${xml(password)}</keyMaterial></sharedKey>` : ''}</security></MSM></WLANProfile>`

/** Joins the appliance's network. Gives what takes the computer back and forgets that network, or null if it didn't work. */
export async function joinAppliance(
  ssid: string,
): Promise<((home: { ssid: string; password: string }) => Promise<boolean>) | null> {
  const password = appliancePassword(ssid)
  try {
    if (process.platform === 'darwin') {
      const device = await macDevice()
      // It reports a failure in its output, with exit code 0.
      const said = (
        await run('networksetup', '-setairportnetwork', device, ssid, ...(password ? [password] : []))
      ).trim()
      if (said) throw new Error(said)
      return async (home) => {
        await run('networksetup', '-removepreferredwirelessnetwork', device, ssid).catch(() => {})
        return rejoin(home)
      }
    }
    if (process.platform === 'win32') {
      const before = /^\s*(?:Profile|Profil|Perfil|Profilo)\s*: (.+?)\s*$/m.exec(
        await run('netsh', 'wlan', 'show', 'interfaces'),
      )?.[1]
      const file = join(tmpdir(), `${randomUUID()}.xml`)
      writeFileSync(file, windowsProfile(ssid, password), { mode: 0o600 })
      try {
        await run('netsh', 'wlan', 'add', 'profile', `filename=${file}`, 'user=current')
      } finally {
        rmSync(file, { force: true })
      }
      await run('netsh', 'wlan', 'connect', `name=${ssid}`)
      return async () => {
        await run('netsh', 'wlan', 'delete', 'profile', `name=${ssid}`).catch(() => {})
        return before
          ? run('netsh', 'wlan', 'connect', `name=${before}`).then(
              () => true,
              () => false,
            )
          : false
      }
    }
    const active = await run('nmcli', '-t', '-f', 'UUID,TYPE', 'connection', 'show', '--active')
    const before = active
      .split('\n')
      .find((l) => l.endsWith('wireless'))
      ?.split(':')[0]
    await run('nmcli', 'device', 'wifi', 'connect', ssid, ...(password ? ['password', password] : []))
    return async () => {
      await run('nmcli', 'connection', 'delete', 'id', ssid).catch(() => {})
      return before
        ? run('nmcli', 'connection', 'up', 'uuid', before).then(
            () => true,
            () => false,
          )
        : false
    }
  } catch (e) {
    console.warn(`Could not join ${ssid}:`, (e as Error).message.split('\n')[0])
    return null
  }
}

/** Back to the home Wi-Fi on a Mac, whose keychain has the password if none is given. Elsewhere the user does it. */
export async function rejoin({ ssid, password }: { ssid: string; password?: string }): Promise<boolean> {
  if (process.platform !== 'darwin') return false
  try {
    const device = await macDevice()
    console.log(`Rejoining "${ssid}" on ${device}...`)
    const said = (await run('networksetup', '-setairportnetwork', device, ssid, ...(password ? [password] : []))).trim()
    if (said) console.warn(said)
    return said === ''
  } catch {
    return false
  }
}
