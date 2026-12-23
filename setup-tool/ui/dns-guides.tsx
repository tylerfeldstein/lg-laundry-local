// Where a DNS record is added, for each system.
import type { DnsRecord } from '../src/network/dns.ts'
import { Logo, type LogoName } from './components/logo.tsx'
import type { System } from './dns-settings.ts'

export const SYSTEMS: readonly (readonly [System, string])[] = [
  ['adguard', 'AdGuard Home'],
  ['pihole', 'Pi-hole'],
  ['unifi', 'UniFi'],
  ['opnsense', 'OPNsense'],
  ['pfsense', 'pfSense'],
  ['openwrt', 'OpenWrt'],
  ['mikrotik', 'MikroTik'],
  ['technitium', 'Technitium DNS'],
  ['dnsmasq', 'dnsmasq'],
  ['unbound', 'Unbound'],
  ['other', 'Another router or DNS server'],
  ['none', 'My router has no setting for it'],
]
export const NAMES = Object.fromEntries(SYSTEMS) as Record<System, string>

const LOGOS: Record<System, LogoName> = {
  adguard: 'adguard',
  pihole: 'pihole',
  unifi: 'unifi',
  opnsense: 'opnsense',
  pfsense: 'pfsense',
  openwrt: 'openwrt',
  mikrotik: 'mikrotik',
  technitium: 'technitium',
  dnsmasq: 'terminal',
  unbound: 'unbound',
  other: 'router',
  none: 'unknown',
}
/** To choose from; `found`: the ones that were found, with their addresses. */
export const systemTiles = (found: { kind: string; address: string }[] = []) =>
  SYSTEMS.map(([key, name]) => {
    const at = key !== 'other' && found.find((s) => s.kind === key)
    return { key, name, logo: <Logo name={LOGOS[key]} />, ...(at ? { tag: `Found at ${at.address}` } : {}) }
  })

const split = (name: string) => {
  const [host = '', ...domain] = name.split('.')
  return `host ${host}, domain ${domain.join('.')}`
}
const each = (records: DnsRecord[]) => records.map((r) => split(r.name)).join('; ')

export function whereToAdd(system: System, records: DnsRecord[]): string[] {
  switch (system) {
    case 'adguard':
      return ['Open Filters > DNS rewrites.', 'Choose Add DNS rewrite, and enter the name and the address.']
    case 'pihole':
      return ['Open Settings > Local DNS Records.', 'Enter the name and the address, and add it.']
    case 'unifi':
      return [
        'Open Settings > Policy Table > Create New Policy > DNS. In Network 9.3 it is Settings > Policy Engine > DNS.',
        'Choose the type Host (A), and enter the name and the address.',
      ]
    case 'opnsense':
      return [
        'Open Services > Unbound DNS > Overrides.',
        `Add a host override: ${each(records)}, with the address.`,
        'Apply the change.',
      ]
    case 'pfsense':
      return [
        'Open Services > DNS Resolver > Host Overrides.',
        `Add one: ${each(records)}, with the address.`,
        'Save and apply the change.',
      ]
    case 'technitium':
      return [
        'Open Zones > Add Zone. Enter the name, and choose Primary Zone.',
        'In that zone choose Add Record: name @, type A, a TTL of 300, and the address.',
      ]
    case 'openwrt':
      return [
        'Sign in to the router with SSH.',
        'Run the commands below. The one with local_ttl gives the record a lifetime, which some machines need.',
      ]
    case 'mikrotik':
      return ['Open the router’s terminal, in WinBox or with SSH.', 'Run the command below.']
    case 'dnsmasq':
      return [
        'Add the lines below to its configuration. The one with local-ttl gives the record a lifetime, which some machines need.',
        'Restart dnsmasq.',
      ]
    case 'unbound':
      return ['Add the lines below to its configuration.', 'Reload Unbound.']
    case 'none':
      return [
        'If you use Home Assistant OS, install the AdGuard Home app. Otherwise, run AdGuard Home or Pi-hole on a system that’s always on.',
        'In your router’s DHCP settings, enter that system’s address as the only DNS server.',
        'Disconnect this computer from the network and connect it again, so that it gets the new setting.',
        'Then choose AdGuard Home or Pi-hole here.',
      ]
    default:
      return [
        'Look for local DNS, host names, static DNS or DNS override in its settings.',
        'Add the name and the address.',
      ]
  }
}
