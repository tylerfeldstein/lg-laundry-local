import { describe, expect, it } from 'vitest'
import { parseArgs } from '../src/args.ts'

describe('parseArgs', () => {
  it('reads the flags', () => {
    expect(parseArgs(['--init', '--no-rejoin'])).toEqual({ help: false, init: true, infoOnly: false, noRejoin: true })
    expect(parseArgs(['--info-only']).infoOnly).toBe(true)
    expect(parseArgs(['-h']).help).toBe(true)
  })

  it('refuses unknown flags', () => {
    expect(() => parseArgs(['--password=x'])).toThrow(/unknown argument/)
  })
})
