import { describe, expect, it } from 'vitest'
import { parseArgs } from '../src/args.ts'

describe('parseArgs', () => {
  it('reads the flags', () => {
    expect(parseArgs(['--init', '--no-rejoin'])).toMatchObject({
      init: true,
      noRejoin: true,
      check: false,
      security: 'WPA2_PSK',
    })
    expect(parseArgs(['--info-only']).infoOnly).toBe(true)
    expect(parseArgs(['--check']).check).toBe(true)
    expect(parseArgs(['--security', 'WPA3_SAE']).security).toBe('WPA3_SAE')
    expect(parseArgs(['-h']).help).toBe(true)
  })

  it('refuses unknown flags and values', () => {
    expect(() => parseArgs(['--password=x'])).toThrow(/unknown argument/)
    expect(() => parseArgs(['--security', 'toString'])).toThrow(/must be one of/)
    expect(() => parseArgs(['--security'])).toThrow(/must be one of/)
  })
})
