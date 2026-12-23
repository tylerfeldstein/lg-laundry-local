// Finds Home Assistant the way its own phone apps do: it announces itself with multicast DNS as _home-assistant._tcp.
import { createSocket } from 'node:dgram'
import { networkInterfaces } from 'node:os'
import { isPrivate } from '../check.ts'

const SERVICE = '_home-assistant._tcp.local'
const PTR = 12
const TXT = 16

export type FoundHome = { name: string; url: string; address: string; version: string }

export function question(name: string): Buffer {
  const labels = name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)]))
  const header = Buffer.alloc(12)
  header.writeUInt16BE(1, 4)
  // Type PTR, class IN, with the bit that asks for an answer to this computer only.
  return Buffer.concat([header, ...labels, Buffer.from([0, 0, PTR, 0x80, 1])])
}

function readName(packet: Buffer, start: number): { name: string; next: number } {
  const labels: string[] = []
  let at = start
  let next = -1
  for (let hops = 0; hops < 64; hops++) {
    const size = packet.readUInt8(at)
    if (size >= 0xc0) {
      if (next < 0) next = at + 2
      at = packet.readUInt16BE(at) & 0x3fff
    } else if (size === 0) {
      return { name: labels.join('.'), next: next < 0 ? at + 1 : next }
    } else {
      labels.push(packet.toString('utf8', at + 1, at + 1 + size))
      at += size + 1
    }
  }
  throw new Error('a name without an end')
}

/** The texts of a Home Assistant's announcement: location_name, version, internal_url and so on. */
export function announcement(packet: Buffer): Record<string, string> | undefined {
  let at = 12
  for (let i = packet.readUInt16BE(4); i > 0; i--) at = readName(packet, at).next + 4
  const records = packet.readUInt16BE(6) + packet.readUInt16BE(8) + packet.readUInt16BE(10)
  for (let i = 0; i < records; i++) {
    const { name, next } = readName(packet, at)
    const type = packet.readUInt16BE(next)
    const size = packet.readUInt16BE(next + 8)
    const data = packet.subarray(next + 10, next + 10 + size)
    at = next + 10 + size
    if (type !== TXT || !name.toLowerCase().endsWith(SERVICE)) continue
    const texts: Record<string, string> = {}
    for (let t = 0; t < data.length; t += (data[t] ?? 0) + 1) {
      const text = data.toString('utf8', t + 1, t + 1 + (data[t] ?? 0))
      const eq = text.indexOf('=')
      if (eq > 0) texts[text.slice(0, eq)] = text.slice(eq + 1)
    }
    return texts
  }
  return undefined
}

export function homeFrom(texts: Record<string, string>, address: string): FoundHome {
  const given = [texts.internal_url, texts.base_url].find((u) => u && URL.canParse(u) && /^https?:/.test(u))
  return {
    name: (texts.location_name || 'Home Assistant').slice(0, 60),
    url: given ? new URL(given).origin : `http://${address}:8123`,
    address,
    version: texts.version ?? '',
  }
}

/** Every Home Assistant that answers within `ms`. Asked on each of this computer's networks: with a cable and Wi-Fi, a
 * multicast goes out on one of them only. */
export function findHomes(ms = 2500): Promise<FoundHome[]> {
  const found = new Map<string, FoundHome>()
  const addresses = Object.values(networkInterfaces()).flatMap((all) =>
    (all ?? []).filter((a) => a.family === 'IPv4' && !a.internal && isPrivate(a.address)).map((a) => a.address),
  )
  const sockets = addresses.map((own) => {
    const socket = createSocket({ type: 'udp4', reuseAddr: true })
    const ask = () => socket.send(question(SERVICE), 5353, '224.0.0.251', () => {})
    let again: NodeJS.Timeout | undefined
    // A network that went away is no reason to stop.
    socket.on('error', () => {})
    socket.on('close', () => clearTimeout(again))
    socket.on('message', (packet, from) => {
      try {
        const texts = announcement(packet)
        if (texts && isPrivate(from.address)) found.set(texts.uuid ?? from.address, homeFrom(texts, from.address))
      } catch {
        // Not every device on the network sends sound packets.
      }
    })
    socket.bind(0, own, () => {
      socket.setMulticastInterface(own)
      ask()
      again = setTimeout(ask, ms / 3)
    })
    return socket
  })
  return new Promise((done) => {
    setTimeout(() => {
      for (const socket of sockets) socket.close()
      done([...found.values()])
    }, ms)
  })
}
