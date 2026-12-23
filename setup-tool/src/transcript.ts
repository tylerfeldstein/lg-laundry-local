// Everything the tools print also goes to captures/<tool>-<time>.log (gitignored), in the form of the integration's own log
// (docs/logs.md), so that it can be pasted into an issue:
//
//   <time> <LEVEL> <part> | <appliance> | <event> | <what happened> | <name>=<value> ...
//
// On the screen the Wi-Fi password and the access token never appear. In the file, the Wi-Fi's name, the appliance's full id
// and addresses don't either.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const secrets: string[] = []
const names: string[] = []
let file: string | undefined
let part = 'setup'
let appliance = '-'

const add = (list: string[], value: string) => {
  if (!value) return
  for (const v of [value, Buffer.from(value).toString('base64')]) if (!list.includes(v)) list.push(v)
  list.sort((a, b) => b.length - a.length)
}

// Never shown and never written.
export const addSecret = (value: string) => add(secrets, value)
// Shown, but not written.
export const addPrivate = (value: string) => add(names, value)

export function redact(text: string): string {
  let out = text
  for (const s of secrets) out = out.split(s).join('***')
  return out
}

// Values in the appliance's setup messages that are nobody else's business.
const FIELDS =
  /("(?:\w*ssid|\w*mac\w*|password|otp|encrypt_val|publicKey|\w*cert\w*|csr|serial\w*|\w*latitude|\w*longitude)"\s*:\s*)"[^"]*"/gi
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi

export function safe(text: string): string {
  let out = redact(text)
  for (const s of names) out = out.split(s).join('<private>')
  return out
    .replace(FIELDS, '$1"<private>"')
    .replace(UUID, (id) => `appliance-${id.slice(-4).toLowerCase()}`)
    .replace(/\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/gi, '<mac>')
    .replace(/\b(?:\d{1,3}\.){3}(\d{1,3})\b/g, 'x.x.x.$1')
    .replace(/(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])/gi, '<ipv6>')
}

const oneLine = (text: string) => safe(text).replace(/\s+/g, ' ').trim()

export function line(level: string, event: string, text: string, about = ''): string {
  const details = about ? `about=${JSON.stringify(oneLine(about))}` : '-'
  return `${new Date().toISOString()} ${level} ${part} | ${appliance} | ${event} | ${oneLine(text).replaceAll('|', '/') || '-'} | ${details}`
}

const write = (text: string) => {
  if (file) appendFileSync(file, `${text}\n`)
}

/** The log so far, which can be posted. */
export const logText = () => (file ? readFileSync(file, 'utf8') : '')

// Only in the file.
export const note = (event: string, text: string, about = '') => write(line('INFO', event, text, about))

// From now on the lines are about this appliance.
export function about(kind: string, id: string): void {
  appliance = `${kind || 'appliance'}-${id.slice(-4).toLowerCase()}`
}

const format = (a: unknown[]) => a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')
const EVENTS: [RegExp, string][] = [
  [/^<-/, 'received'],
  [/^->/, 'sent'],
  [/^ok /, 'check'],
]

export function startTranscript(dir: string, tool = 'setup'): string {
  mkdirSync(dir, { recursive: true })
  part = tool
  file = join(dir, `${tool}-${new Date().toISOString().replaceAll(':', '-')}.log`)
  const levels = { log: 'INFO', warn: 'WARNING', error: 'ERROR' } as const
  for (const level of ['log', 'warn', 'error'] as const) {
    const orig = console[level].bind(console)
    console[level] = (...a: unknown[]) => {
      const text = redact(format(a))
      orig(text)
      const event = EVENTS.find(([start]) => start.test(text))?.[1] ?? (level === 'error' ? 'failed' : 'said')
      if (text.trim()) write(line(levels[level], event, text))
    }
  }
  return file
}
