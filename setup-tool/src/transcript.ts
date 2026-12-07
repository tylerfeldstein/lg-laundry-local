// Everything the tool prints also goes to captures/setup-<time>.log (gitignored), for comparing runs.
// The Wi-Fi password is never printed; as a second guard, any registered secret (and its base64 form, which is
// how setApInfo carries it) is replaced with *** before a line reaches the console or the file.
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const secrets: string[] = []

export function addSecret(value: string): void {
  if (!value) return
  for (const v of [value, Buffer.from(value).toString('base64')]) if (!secrets.includes(v)) secrets.push(v)
  secrets.sort((a, b) => b.length - a.length)
}

export function redact(text: string): string {
  let out = text
  for (const s of secrets) out = out.split(s).join('***')
  return out
}

const format = (a: unknown[]) => a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')

export function startTranscript(dir: string): string {
  mkdirSync(dir, { recursive: true })
  const file = join(dir, `setup-${new Date().toISOString().replaceAll(':', '-')}.log`)
  for (const level of ['log', 'warn', 'error'] as const) {
    const orig = console[level].bind(console)
    console[level] = (...a: unknown[]) => {
      const line = redact(format(a))
      orig(line)
      appendFileSync(file, `${new Date().toISOString()} ${level} ${line}\n`)
    }
  }
  return file
}
