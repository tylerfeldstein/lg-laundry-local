// The rules of ui/DESIGN.md that a machine can check: contrast as WCAG 2.2 AA asks for it, and no values outside the theme.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const UI = join(import.meta.dirname, '../ui')
const theme = readFileSync(join(UI, 'theme.css'), 'utf8')

const colours: Record<string, [light: string, dark: string]> = {}
for (const [, name = '', value = ''] of theme.matchAll(/--color-([\w-]+): ([^;]+);/g)) {
  const hex = value.match(/#[0-9a-f]{6}/gi)
  if (hex) colours[name] = [hex[0] ?? '', hex[1] ?? hex[0] ?? '']
}

function light(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((at) => {
    const c = Number.parseInt(hex.slice(at, at + 2), 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string): number {
  const [high = 0, low = 0] = [light(a), light(b)].sort((x, y) => y - x)
  return (high + 0.05) / (low + 0.05)
}

/** 1.4.3: text, on everything it is on. */
const TEXT: Record<string, string[]> = {
  ink: ['ground', 'surface', 'frame', 'picked', 'good-tint', 'bad-tint', 'note-tint'],
  'ink-soft': ['ground', 'surface', 'frame', 'picked', 'good-tint', 'bad-tint', 'note-tint'],
  bad: ['ground', 'surface', 'bad-tint'],
  good: ['ground', 'surface', 'good-tint'],
  note: ['note-tint'],
  action: ['surface', 'frame', 'picked'],
  'on-action': ['action', 'action-deep'],
  dark: ['water', 'done'],
}
/** 1.4.11 and 2.4.13: the edges of fields, the marks of a state, and the ring around what has the focus. */
const MARKS: Record<string, string[]> = {
  edge: ['ground', 'surface', 'frame', 'picked'],
  ink: ['ground', 'surface', 'picked'],
  dark: ['metal', 'knob'],
  action: ['ground', 'surface', 'picked'],
  water: ['dark', 'panel'],
  knob: ['panel'],
}

describe('contrast', () => {
  for (const [least, pairs] of [
    [4.5, TEXT],
    [3, MARKS],
  ] as const)
    for (const [front, backs] of Object.entries(pairs))
      for (const back of backs)
        it(`${front} on ${back} has ${least}:1`, () => {
          for (const mode of [0, 1] as const) {
            const ratio = contrast(colours[front]?.[mode] ?? '', colours[back]?.[mode] ?? '')
            expect(ratio, `${mode ? 'dark' : 'light'}: ${ratio.toFixed(2)}`).toBeGreaterThanOrEqual(least)
          }
        })
})

it('the app isn’t named after LG', () => {
  for (const file of ['index.html', 'public/icon.svg', 'components/navbar.tsx', 'steps.ts'])
    expect(readFileSync(join(UI, file), 'utf8'), file).not.toMatch(/\bLG\b/)
})

describe('the theme has every value', () => {
  const files = readdirSync(UI, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))
  for (const file of files)
    it(file, () => {
      const code = readFileSync(join(UI, file), 'utf8')
      expect(code.match(/#[0-9a-f]{3,8}\b/gi), 'a colour').toBeNull()
      expect(code.match(/\bstyle=/g), 'a style').toBeNull()
      const classes = [...code.matchAll(/(['"`])((?:(?!\1).)*)\1/g)].map((m) => m[2] ?? '')
      expect(
        classes.filter((c) => /(^|\s)[\w:-]+-\[[^\]]+\]/.test(c)),
        'a value of its own',
      ).toEqual([])
      expect(
        classes.filter((c) => /(^|\s)(uppercase|tracking-|bg-gradient|backdrop-)/.test(c)),
        'left out on purpose',
      ).toEqual([])
    })
  it('text is never smaller than 14 px', () => {
    const sizes = [...theme.matchAll(/--text-\w+: ([\d.]+)rem/g)].map((m) => Number(m[1]))
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(0.875)
  })
})
