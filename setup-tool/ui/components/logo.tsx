// The products' own logos, on white in light and dark, because that is what they are drawn for.
import {
  CircleHelp,
  FolderInput,
  Laptop,
  type LucideIcon,
  Router,
  Server,
  Smartphone,
  Terminal,
  Wifi,
} from 'lucide-react'
import adguard from '../logos/adguard-home.svg'
import apple from '../logos/apple.svg'
import caddy from '../logos/caddy.svg'
import docker from '../logos/docker.svg'
import github from '../logos/github.svg'
import home from '../logos/home-assistant.svg'
import mikrotik from '../logos/mikrotik.svg'
import mosquitto from '../logos/mosquitto.svg'
import nginx from '../logos/nginx.svg'
import openwrt from '../logos/openwrt.svg'
import opnsense from '../logos/opnsense.svg'
import pfsense from '../logos/pfsense.svg'
import pihole from '../logos/pi-hole.svg'
import technitium from '../logos/technitium.svg'
import traefik from '../logos/traefik.svg'
import unbound from '../logos/unbound.svg'
import unifi from '../logos/unifi.svg'
import makerCloud from '../pictures/maker-cloud.svg'
import { cx } from './basics.tsx'

const LOGOS = {
  adguard,
  apple,
  caddy,
  docker,
  github,
  home,
  // Our own mark, on purpose: LG's logo isn't used anywhere.
  makerCloud,
  mikrotik,
  mosquitto,
  nginx,
  openwrt,
  opnsense,
  pfsense,
  pihole,
  technitium,
  traefik,
  unbound,
  unifi,
}
/** For what has no logo of its own. */
const ICONS = {
  computer: Laptop,
  folder: FolderInput,
  phone: Smartphone,
  router: Router,
  server: Server,
  terminal: Terminal,
  unknown: CircleHelp,
  wifi: Wifi,
} satisfies Record<string, LucideIcon>
export type LogoName = keyof typeof LOGOS | keyof typeof ICONS

/** The name of the product stands next to it, so it says nothing itself. */
export function Logo({ name, big }: { name: LogoName; big?: boolean }) {
  const chip = cx('grid shrink-0 place-items-center rounded-field bg-knob ring-1 ring-line', big ? 'size-14' : 'size-9')
  if (name in LOGOS)
    return (
      <span className={chip}>
        <img
          src={LOGOS[name as keyof typeof LOGOS]}
          alt=""
          className={cx('object-contain', big ? 'size-9' : 'size-6')}
        />
      </span>
    )
  const Icon = ICONS[name as keyof typeof ICONS]
  return (
    <span className={cx(chip, 'text-dark')}>
      <Icon aria-hidden className={big ? 'size-7' : 'size-5'} />
    </span>
  )
}
