// The names the integration has already, and what someone typed, as the engine wants it.
import translations from '../../../../custom_components/lg_laundry/translations/en.json'
import type { SettingView, Value, What } from '../../../src/decoding/types.ts'

type Words = Record<string, { name: string; state?: Record<string, string> }>
const SENSORS: Words = translations.entity.sensor
const SWITCHES: Words = translations.entity.binary_sensor
/** Home Assistant works these out itself, or they aren't on the machine's panel. */
const NOT_ON_THE_PANEL = new Set(['status', 'remaining', 'cycle_time', 'finishes_at', 'progress', 'running', 'error'])

export const STATES = Object.entries(SENSORS.status?.state ?? {})
const TITLES: Record<string, string> = { state: SENSORS.status?.name ?? '', total: SENSORS.cycle_time?.name ?? '' }
export const titleOf = (key: string, settings: Pick<SettingView, 'key' | 'title'>[] = []): string =>
  settings.find((s) => s.key === key)?.title ?? TITLES[key] ?? SENSORS[key]?.name ?? SWITCHES[key]?.name ?? key

/** "Heavy duty" and "heavy-duty" are the same name. */
export const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}+]+/gu, '')

/** What the integration has names for already in this setting. */
export const wordsFor = (key: string): string[] => [
  ...new Set(Object.values(SENSORS[key === 'state' ? 'status' : key]?.state ?? {})),
]

/** Settings the integration has a name for, and what kind each is. */
export const KNOWN: { key: string; name: string; what: What }[] = [
  ...Object.entries(SENSORS).map(([key, s]) => ({
    key,
    name: s.name,
    what: (s.state ? 'choice' : /^delay_/.test(key) ? 'time' : 'number') as What,
  })),
  ...Object.entries(SWITCHES).map(([key, s]) => ({ key, name: s.name, what: 'switch' as What })),
].filter(({ key }) => !NOT_ON_THE_PANEL.has(key))

export const knownSetting = (name: string) => KNOWN.find((k) => plain(k.name) === plain(name))

/** At most five names that go with what is typed: those that start with it first, and those that are used already last. */
export function suggest(text: string, words: string[], used: string[] = []): string[] {
  const typed = plain(text)
  if (!typed) return []
  const taken = new Set(used.map(plain))
  const rank = (word: string) =>
    (word
      .toLowerCase()
      .split(/[^\p{L}\p{N}]+/u)
      .some((part) => part.startsWith(text.trim().toLowerCase())) || plain(word).startsWith(typed)
      ? 0
      : 1) + (taken.has(plain(word)) ? 2 : 0)
  return [...new Set(words)]
    .filter((word) => plain(word).includes(typed))
    .map((word, i) => ({ word, i, rank: rank(word) }))
    .sort((a, b) => a.rank - b.rank || a.i - b.i)
    .slice(0, 5)
    .map(({ word }) => word)
}

/** Minutes, of a time as a machine's display shows it: 1:05, 1h 5, or 41. */
export function minutesOf(text: string): number | null {
  const [, hours, more] = text.trim().match(/^(\d{1,2})\s*(?::|h)\s*(\d{1,2})?\s*(?:m|min)?$/i) ?? []
  if (hours) return Number(more ?? 0) < 60 ? Number(hours) * 60 + Number(more ?? 0) : null
  const [, alone] = text.trim().match(/^(\d{1,3})\s*(?:m|min|minutes)?$/i) ?? []
  return alone ? Number(alone) : null
}

export const clockOf = (minutes: number): string => `${Math.floor(minutes / 60)}:${`${minutes % 60}`.padStart(2, '0')}`

/** What was typed as a value of this setting, and how the page calls that. Or what is wrong with it. */
export function readValue(
  key: string,
  what: What,
  text: string,
): { value: Value; label: string } | { problem: string } {
  const typed = text.trim()
  if (what === 'time') {
    const value = minutesOf(typed)
    return value === null
      ? { problem: 'Enter the time as the display shows it, such as 1:05, or 41 for minutes.' }
      : { value, label: clockOf(value) }
  }
  if (what === 'number')
    return /^[-+]?\d{1,5}$/.test(typed)
      ? { value: Number(typed), label: `${Number(typed)}` }
      : { problem: 'Enter the number that the machine shows, such as 2.' }
  if (!typed)
    return {
      problem:
        what === 'state' ? 'Choose what the machine is doing.' : 'Enter the name as it’s written on the machine.',
    }
  const names = SENSORS[key === 'state' ? 'status' : key]?.state ?? {}
  const known = Object.entries(names).find(([id, label]) => plain(label) === plain(typed) || id === typed)
  if (what === 'state' && !known) return { problem: 'Choose what the machine is doing.' }
  return known ? { value: known[0], label: known[1] } : { value: typed, label: typed }
}
