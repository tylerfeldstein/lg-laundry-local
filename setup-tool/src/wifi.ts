// Switching this computer back to the home Wi-Fi. Only macOS has a command that is there on every machine and takes the
// password from the keychain; elsewhere the user does it.
import { execFileSync } from 'node:child_process'
import { config } from './config.ts'

/** The device of the Mac's Wi-Fi port in `networksetup -listallhardwareports`: en0 on most, en1 on many iMacs and minis. */
export function wifiDevice(ports: string): string | undefined {
  return /Hardware Port: (?:Wi-Fi|AirPort)\s+Device: (\S+)/.exec(ports)?.[1]
}

export function rejoin(ssid: string): boolean {
  if (process.platform !== 'darwin') return false
  try {
    const device =
      config.wifiInterface ??
      wifiDevice(execFileSync('networksetup', ['-listallhardwareports'], { encoding: 'utf8' })) ??
      'en0'
    console.log(`Rejoining "${ssid}" on ${device} (password from the keychain)...`)
    // It reports a failure in its output, with exit code 0.
    const said = execFileSync('networksetup', ['-setairportnetwork', device, ssid], { encoding: 'utf8' }).trim()
    if (said) console.warn(said)
    return said === ''
  } catch {
    return false
  }
}
