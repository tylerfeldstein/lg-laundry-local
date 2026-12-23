// The text to paste into DNS servers that are set up with a file or a command. tests/end-to-end/web.py uses exactly this with
// the real servers.
import type { DnsKind, DnsRecord } from '../src/network/dns.ts'

export type System = DnsKind | 'dnsmasq' | 'unbound' | 'none'

export function settings(system: System, records: DnsRecord[]): { about: string; text: string } | null {
  switch (system) {
    case 'openwrt':
      return {
        about: 'On the router',
        text: [
          ...records.map((r) => `uci add_list dhcp.@dnsmasq[0].address='/${r.name}/${r.address}'`),
          "uci set dhcp.@dnsmasq[0].local_ttl='300'",
          'uci commit dhcp',
          '/etc/init.d/dnsmasq restart',
        ].join('\n'),
      }
    case 'dnsmasq':
      return {
        about: 'dnsmasq.conf',
        text: [...records.map((r) => `address=/${r.name}/${r.address}`), 'local-ttl=300'].join('\n'),
      }
    case 'unbound':
      return {
        about: 'unbound.conf',
        text: ['server:', ...records.map((r) => `  local-data: "${r.name}. 300 IN A ${r.address}"`)].join('\n'),
      }
    case 'mikrotik':
      return {
        about: 'In the router’s terminal',
        text: records.map((r) => `/ip dns static add name=${r.name} address=${r.address} ttl=5m`).join('\n'),
      }
    default:
      return null
  }
}
