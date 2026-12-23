// The SoftAP setup protocol: JSON objects over TLS on 192.168.120.254:5500, with no delimiters between them.
import tls from 'node:tls'
import { config, legacyTls } from './config.ts'

export type Msg = { type: string; cmd: string; data?: Record<string, string> }

// Splits a stream of concatenated JSON objects on balanced braces (strings and escapes respected).
export class JsonSplitter {
  private buf = ''

  push(chunk: string): string[] {
    this.buf += chunk
    const out: string[] = []
    for (;;) {
      const start = this.buf.indexOf('{')
      if (start < 0) {
        this.buf = ''
        return out
      }
      let depth = 0
      let inStr = false
      let esc = false
      let end = -1
      for (let i = start; i < this.buf.length; i++) {
        const c = this.buf[i]
        if (inStr) {
          if (esc) esc = false
          else if (c === '\\') esc = true
          else if (c === '"') inStr = false
          continue
        }
        if (c === '"') inStr = true
        else if (c === '{') depth++
        else if (c === '}' && --depth === 0) {
          end = i
          break
        }
      }
      if (end < 0) {
        this.buf = this.buf.slice(start)
        return out
      }
      out.push(this.buf.slice(start, end + 1))
      this.buf = this.buf.slice(end + 1)
    }
  }

  get pending(): string {
    return this.buf
  }
}

export class Session {
  private split = new JsonSplitter()
  private waiters: ((m: Msg) => void)[] = []
  private queue: Msg[] = []

  private sock: tls.TLSSocket

  constructor(sock: tls.TLSSocket) {
    this.sock = sock
    sock.setEncoding('utf8')
    sock.on('data', (d: string) => {
      for (const text of this.split.push(d)) {
        console.log('<-', text)
        const msg = JSON.parse(text) as Msg
        const w = this.waiters.shift()
        if (w) w(msg)
        else this.queue.push(msg)
      }
    })
    sock.on('error', (e) => console.warn('appliance socket error:', e.message))
    sock.on('close', () =>
      console.log(
        'appliance closed the setup connection',
        this.split.pending ? `(unparsed: ${this.split.pending})` : '',
      ),
    )
    console.log('setup TLS:', sock.getProtocol(), sock.getCipher()?.name)
  }

  private next(timeoutMs: number): Promise<Msg> {
    const queued = this.queue.shift()
    if (queued) return Promise.resolve(queued)
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`no response within ${timeoutMs}ms`)), timeoutMs)
      this.waiters.push((m) => {
        clearTimeout(t)
        resolve(m)
      })
    })
  }

  // log: false prints only the command name (used for setApInfo, which carries the Wi-Fi password).
  async request(cmd: string, data?: Record<string, string>, { expectReply = true, log = true } = {}) {
    const text = JSON.stringify(data ? { type: 'request', cmd, data } : { type: 'request', cmd })
    console.log('->', log ? text : `{"type":"request","cmd":"${cmd}", ...redacted...}`)
    this.sock.write(text)
    if (!expectReply) return undefined
    const reply = await this.next(15_000)
    if (reply.cmd !== cmd) console.warn(`(reply was for "${reply.cmd}", expected "${cmd}")`)
    const result = reply.data?.result
    if (result !== undefined && result !== '000') {
      throw new Error(
        `the appliance refused ${cmd}: result ${result}, ${reply.data?.subErrorCode ?? 'no reason given'}`,
      )
    }
    return reply
  }
}

export function connect(timeoutMs = 10_000): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const sock = tls.connect({
      host: config.deviceIp,
      port: config.devicePort,
      // The module presents a self-signed certificate; there is nothing to verify it against.
      rejectUnauthorized: false,
      ...legacyTls,
    })
    // A timer of our own: Bun doesn't fire the socket's idle timeout while the TCP connect hangs, and its destroy()
    // emits 'secureConnect', so the listeners go before the socket does.
    const timer = setTimeout(() => {
      sock.removeAllListeners('secureConnect')
      sock.on('error', () => {})
      reject(
        new Error(
          `no answer from ${config.deviceIp}:${config.devicePort} within ${timeoutMs / 1000}s: ` +
            "is this computer on the appliance's LGE_ network, and is the appliance still in setup mode?",
        ),
      )
      sock.destroy()
    }, timeoutMs)
    sock.once('secureConnect', () => {
      clearTimeout(timer)
      resolve(sock)
    })
    sock.once('error', (e) => {
      clearTimeout(timer)
      reject(e)
    })
  })
}
