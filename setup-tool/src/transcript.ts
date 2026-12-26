// Everything the tools print also goes to captures/<tool>-<time>.log (gitignored), in the form of the integration's own log
// (docs/logs.md), so that it can be pasted into an issue:
//
//   <time> <LEVEL> <part> | <appliance> | <event> | <what happened> | <name>=<value> ...
//
// None of these lines have the Wi-Fi's name or password, access tokens, complete ids, or names of the user's servers. The setup
// in the browser has only these lines, in its terminal too. The tools for the terminal talk to the user there, so they show
// addresses and ids, but never the password or a token.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const secrets: string[] = []
const names: string[] = []
let file: string | undefined
let screen: ((text: string) => void) | undefined // gets the same lines as the file
let part = 'setup'
let appliance = '-'

const add = (list: string[], value: string) => {
  if (!value) return
  for (const v of [value, Buffer.from(value).toString('base64')]) if (!list.includes(v)) list.push(v)
  list.sort((a, b) => b.length - a.length)
}

// Never shown and never written.
export const addSecret = (value: string) => add(secrets, value)
// Shown by the tools for the terminal, but not written. A single character is in every line.
export const addPrivate = (value: string) => {
  if (value.length > 1) add(names, value)
}

/** For what is offered to others, which has to be without any of these. */
export const privateWords = (): string[] => [...secrets, ...names]

export function redact(text: string): string {
  let out = text
  for (const s of secrets) out = out.split(s).join('***')
  return out
}

// Values in the appliance's setup messages that are nobody else's business.
const FIELDS =
  /("(?:\w*ssid|\w*mac\w*|password|otp|encrypt_val|publicKey|\w*cert\w*|csr|serial\w*|\w*latitude|\w*longitude)"\s*:\s*)"[^"]*"/gi
// The servers that the user's own names don't show in.
const PUBLIC = /^(?:[\w.-]+\.)?(?:lgthinq\.com|github\.com|home\.arpa|localhost)$|^homeassistant\.local$|^[\d.]+$|^\[/i
const SERVER = /\b(https?|wss?|ssl|mqtts?):\/\/([^\s/"'?#,)]+)/gi
const WORDS = /(Home Assistant|LG Laundry|Laundry Setup|Wi-Fi)/
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi

export function safe(text: string): string {
  let out = redact(text)
  // A Wi-Fi called "Home" is no reason to hide these; one called "Home Assistant" is.
  for (const s of names.filter((s) => WORDS.test(s))) out = out.split(s).join('<private>')
  for (const s of names)
    out = out
      .split(WORDS)
      .map((piece, i) => (i % 2 ? piece : piece.split(s).join('<private>')))
      .join('')
  return out
    .replaceAll(homedir(), '~')
    .replace(FIELDS, '$1"<private>"')
    .replace(SERVER, (all, scheme: string, at: string) => {
      const [host = '', port] = at.startsWith('[') ? [at] : at.split(':')
      return PUBLIC.test(host) && !at.includes('@')
        ? all
        : `${scheme}://<server>${port && !at.includes('@') ? `:${port}` : ''}`
    })
    .replace(UUID, (id) => `appliance-${id.slice(-4).toLowerCase()}`)
    .replace(/\b[0-9a-f]{2}(?:[:-][0-9a-f]{2}){5}\b/gi, '<mac>')
    .replace(/\b(?:\d{1,3}\.){3}(\d{1,3})\b/g, 'x.x.x.$1')
    .replace(/(?<![\w:])(?:[0-9a-f]{0,4}:){3,7}[0-9a-f]{0,4}(?![\w:])/gi, '<ipv6>')
}

const oneLine = (text: string) => safe(text).replace(/\s+/g, ' ').trim()

export type Level = 'INFO' | 'WARNING' | 'ERROR'
export type Details = Record<string, unknown>

/** As the integration writes them (custom_components/lg_laundry/log.py). */
function shown(value: unknown): string {
  if (value === null || value === undefined || value === '') return '-'
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  const text = oneLine(String(value))
  return /[\s|="]/.test(text) ? JSON.stringify(text) : text
}

export function line(level: Level, event: string, text: string, details: Details = {}, who = appliance): string {
  const more = Object.entries(details)
    .map(([name, value]) => `${name}=${shown(value)}`)
    .join(' ')
  return `${new Date().toISOString()} ${level} ${part} | ${who} | ${event} | ${oneLine(text).replaceAll('|', '/') || '-'} | ${more || '-'}`
}

const write = (text: string) => {
  screen?.(text)
  if (!file) return
  try {
    appendFileSync(file, `${text}\n`)
  } catch {
    // A full disk or a folder that can't be written doesn't end the setup.
  }
}

/** The log so far, which can be posted. */
export const logText = () => (file ? readFileSync(file, 'utf8') : '')

/** What the user was asked. */
export const note = (event: string, text: string, about = '') =>
  write(line('INFO', event, text, about ? { about } : {}))

const kinds = new Map<string, string>() // by id
const tag = (id: string, kind = kinds.get(id.toLowerCase()) ?? 'appliance') => `${kind}-${id.slice(-4).toLowerCase()}`

/** `id`: the appliance it is about, if it isn't the one that `about` said. */
export function event(level: Level, name: string, text: string, details: Details = {}, id?: string): void {
  if (id && (details.type === 'washer' || details.type === 'dryer')) kinds.set(id.toLowerCase(), details.type)
  write(line(level, name, text, details, id ? tag(id) : undefined))
}

/** What went wrong, and for a mistake of ours also where. */
export function failure(name: string, text: string, e: unknown, details: Details = {}, expected = false): void {
  const {
    message = String(e),
    stack = '',
    cause,
  } = (e ?? {}) as Error & { cause?: { code?: string; message?: string } }
  const at = stack
    .split('\n')
    .filter((l) => /^\s+at /.test(l) && !l.includes('node:'))
    .slice(0, 4)
    .map((l) =>
      l
        .trim()
        .replace(/^at /, '')
        .replace(/file:\/\/\S*\/setup-tool\//, ''),
    )
    .join(' < ')
  event('ERROR', name, `${text}: ${message}`, {
    ...details,
    ...(cause && { cause: cause.code ?? cause.message }),
    ...(!expected && at && { at }),
  })
}

// From now on the lines are about this appliance.
export function about(kind: string, id: string): void {
  if (kind) kinds.set(id.toLowerCase(), kind)
  appliance = tag(id)
}

/** ... and from now on about none. */
export const aboutNone = () => {
  appliance = '-'
}

const format = (a: unknown[]) => a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')
const EVENTS: [RegExp, string][] = [
  [/^<-/, 'received'],
  [/^->/, 'sent'],
  [/^ok /, 'check'],
]

/** `same`: the screen gets the same lines as the file. */
export function startTranscript(dir: string, tool = 'setup', same = false): string {
  part = tool
  if (same) screen = console.log.bind(console)
  try {
    mkdirSync(dir, { recursive: true })
  } catch (e) {
    event('WARNING', 'no_file', `The log can’t be saved: ${(e as Error).message}`)
    return ''
  }
  file = join(dir, `${tool}-${new Date().toISOString().replaceAll(':', '-')}.log`)
  const levels = { log: 'INFO', warn: 'WARNING', error: 'ERROR' } as const
  for (const level of ['log', 'warn', 'error'] as const) {
    const orig = console[level].bind(console)
    console[level] = (...a: unknown[]) => {
      const text = redact(format(a))
      if (!same) orig(/^(?:<-|->)/.test(text) ? safe(text) : text)
      const event = EVENTS.find(([start]) => start.test(text))?.[1] ?? (level === 'error' ? 'failed' : 'said')
      // The setup in the browser writes its checks itself.
      if (same && event === 'check') return
      if (text.trim()) write(line(levels[level], event, text))
    }
  }
  return file
}
