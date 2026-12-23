// `pnpm dev`: the page with hot reload, and the server started again after a change to it. The address stays the same.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { openBrowser } from './server.ts'

const port = process.env.THINQ_PORT ?? '5180'
const key = process.env.THINQ_KEY ?? randomBytes(18).toString('base64url')
const url = `http://127.0.0.1:${port}/#${key}`
const entry = process.argv[2] ?? join(import.meta.dirname, 'server.ts')
const child = spawn(process.execPath, ['--watch', '--watch-preserve-output', entry, '--dev'], {
  stdio: 'inherit',
  env: { ...process.env, THINQ_PORT: port, THINQ_KEY: key, THINQ_QUIET: '1' },
})
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => child.kill(signal))
child.on('exit', (code) => process.exit(code ?? 0))
process.stdout.write(`\n  LG Laundry setup, with hot reload:\n\n  ${url}\n\n`)
if (!process.env.THINQ_NO_BROWSER) setTimeout(() => openBrowser(url), 1500)
