// The setup in the browser: `pnpm start`, or `pnpm dev` with hot reload. The page (ui/) only shows things; what a page can't do
// is done here, on this computer: finding things on the network, switching the Wi-Fi, talking to an appliance. Only this
// computer can reach it, and only with the key in the page's address.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { release } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { config } from '../config.ts'
import { event, failure, startTranscript } from '../transcript.ts'
import { Engine, type Input, type Parts, real } from './engine.ts'
import { Refused, SOURCE } from './home.ts'

const BUILT = join(import.meta.dirname, '../../dist')
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
}
const HEADERS = {
  'Content-Security-Policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}
const MAX_BODY = 4096

async function body(req: IncomingMessage): Promise<Input> {
  let said = ''
  for await (const chunk of req) {
    said += chunk
    if (said.length > MAX_BODY) throw new Error('too long')
  }
  const value: unknown = JSON.parse(said || '{}')
  if (typeof value !== 'object' || value === null) throw new Error('not an object')
  return value as Input
}

type Page = (req: IncomingMessage, res: ServerResponse) => void

/** The built page. */
const built: Page = (req, res) => {
  const path = normalize(URL.parse(req.url ?? '/', 'http://localhost')?.pathname ?? '')
  const file = join(BUILT, path === '/' ? 'index.html' : path)
  const type = TYPES[extname(file)]
  if (!type || !file.startsWith(BUILT) || !existsSync(file)) return void res.writeHead(404).end()
  res.writeHead(200, { ...HEADERS, 'Content-Type': type, 'Cache-Control': 'no-store' }).end(readFileSync(file))
}

/** The page from its source, with hot reload. */
async function live(server: Server): Promise<Page> {
  const { createServer: createVite } = await import('vite')
  // Loaded here: Vite would write a copy of it next to it, and the server restarts at every new file that it loads.
  const { default: settings } = await import('../../ui/vite.config.ts')
  const vite = await createVite({
    ...settings,
    configFile: false,
    server: { ...settings.server, middlewareMode: true, ws: { server } },
  })
  return vite.middlewares
}

export async function serve(
  port: number,
  key: string,
  dev = false,
  parts: Parts = real,
): Promise<{ server: Server; engine: Engine; url: string }> {
  const server = createServer()
  await new Promise<void>((done, fail) => {
    server.once('error', fail)
    server.listen(port, '127.0.0.1', done)
  })
  const at = server.address()
  const host = `127.0.0.1:${typeof at === 'object' && at ? at.port : port}`
  const engine = new Engine(`http://${host}/`, parts)
  const page = dev ? await live(server) : built

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    // A name that leads here, instead of the address, would let another site's page in.
    if (req.headers.host !== host) return res.writeHead(403).end()
    const url = URL.parse(req.url ?? '/', `http://${host}`)
    if (!url) return res.writeHead(400).end()
    const answer = (status: number, said?: unknown) => {
      res.writeHead(status, { ...HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' })
      res.end(said === undefined ? undefined : JSON.stringify(said))
    }
    if (url.pathname === '/signed-in') {
      const ours = await engine.entered(url.searchParams.get('code') ?? '', url.searchParams.get('state') ?? '')
      // The key goes after the #, which a browser never sends anywhere. Another user of this computer doesn't get it.
      return res.writeHead(302, { Location: ours ? `/#${key}` : '/', 'Referrer-Policy': 'no-referrer' }).end()
    }
    if (!url.pathname.startsWith('/api/')) return page(req, res)
    // The browser's event stream can't send a header.
    if ((req.headers['x-key'] ?? url.searchParams.get('key')) !== key) return answer(403)
    if (req.method === 'GET' && url.pathname === '/api/log') return answer(200, await engine.log())
    if (req.method === 'GET' && url.pathname === '/api/state') {
      res.writeHead(200, { ...HEADERS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
      const leave = engine.listen((state) => res.write(`data: ${JSON.stringify(state)}\n\n`))
      return res.on('close', leave)
    }
    if (req.method !== 'POST') return answer(404)
    const name = url.pathname.slice('/api/'.length)
    try {
      const input = await body(req)
      if (name === 'page-error') {
        event('ERROR', 'page_error', String(input.text ?? '').slice(0, 1500))
        return answer(200, {})
      }
      if (name === 'sign-in') return answer(200, { go: await engine.enter(String(input.url ?? '')) })
      if (name === 'certificate') return answer(200, await engine.certificate())
      if (name === 'share') return answer(200, engine.share(input))
      if (name === 'cancel') engine.cancel()
      else if (name === 'quit') {
        if (engine.busyWithAppliance)
          return answer(409, { message: 'The appliance is being set up. This takes a few seconds.' })
        answer(200, {})
        return void engine.close().finally(() => process.exit(0))
      } else if (engine.knows(name)) engine.start(name, input)
      else return answer(404)
      answer(200, {})
    } catch (e) {
      const why = (e as { code?: string }).code ?? ''
      // What was entered can be corrected; anything else that throws here is a mistake of ours.
      if (e instanceof Refused) event('WARNING', 'refused', e.message, { job: name, why })
      else failure('failed', 'Failed on a request of the page', e, { job: name })
      answer(409, { message: (e as Error).message, help: (e as { code?: string }).code ?? '' })
    }
  }
  // Any website can send a request here, even if it doesn't get an answer. So none may end the setup, whatever is in it.
  server.on('request', (req, res) => {
    handle(req, res).catch((e) => {
      failure('failed', 'Failed on a request', e)
      if (!res.headersSent) res.writeHead(500)
      res.end()
    })
  })
  return { server, engine, url: `http://${host}/#${key}` }
}

export function openBrowser(url: string): void {
  const [command, ...args] =
    process.platform === 'darwin'
      ? ['open', url]
      : process.platform === 'win32'
        ? ['rundll32', 'url.dll,FileProtocolHandler', url]
        : ['xdg-open', url]
  // Without a browser to open, the address is on the screen.
  spawn(command as string, args, { stdio: 'ignore', detached: true })
    .on('error', () => {})
    .unref()
}

export async function main(dev: boolean, parts: Parts = real): Promise<void> {
  // In development the server restarts after a change, and the open page has to find it again.
  const key = process.env.THINQ_KEY ?? randomBytes(18).toString('base64url')
  const { engine, url } = await serve(Number(process.env.THINQ_PORT ?? 0), key, dev, parts)
  if (!process.env.THINQ_QUIET) {
    process.stdout.write(
      `\n  Laundry Setup is open in your browser. If it isn’t, open this address:\n\n  ${url}\n\n  Press Ctrl+C here when you are done.\n\n`,
    )
    if (!process.env.THINQ_NO_BROWSER) openBrowser(url)
  }
  startTranscript(config.capturesDir, 'setup', true)
  const about = JSON.parse(readFileSync(join(SOURCE, 'manifest.json'), 'utf8')) as { version: string }
  event('INFO', 'running', 'Laundry Setup runs', {
    version: about.version,
    system: `${process.platform} ${release()} ${process.arch}`,
    node: process.version,
    dev,
  })
  // Node ends the setup after either; this only has it in the log first.
  process.on('uncaughtExceptionMonitor', (e) => failure('failed', 'The setup ended', e))
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.once(signal, () => void engine.close().finally(() => process.exit(0)))
}

if (import.meta.main) await main(process.argv.includes('--dev'))
