import { describe, expect, it } from 'vitest'
import { about, addPrivate, addSecret, line, redact } from '../src/transcript.ts'

describe('redact', () => {
  it('hides a secret and its base64 form', () => {
    addSecret('correct horse battery')
    const b64 = Buffer.from('correct horse battery').toString('base64')
    expect(redact(`pw=correct horse battery b64=${b64}`)).toBe('pw=*** b64=***')
  })

  it('leaves other text alone', () => {
    expect(redact('{"cmd":"setCertInfo"}')).toBe('{"cmd":"setCertInfo"}')
  })
})

describe('the log file', () => {
  it("has the integration's form, without anything private", () => {
    addPrivate('MyHomeWifi')
    about('dryer', '00000000-0000-4000-8000-0000000000ab')
    const text = line(
      'INFO',
      'received',
      '<- {"uuid":"00000000-0000-4000-8000-0000000000ab","ssid":"Neighbour","macAddress":"AA:BB:CC:DD:EE:FF","modelName":"X|Y"}\n at 192.168.1.20 on MyHomeWifi',
    )
    expect(text.split(' | ')).toHaveLength(5)
    expect(text).toMatch(/^\d{4}-\d\d-\d\dT[\d:.]+Z INFO setup \| dryer-00ab \| received \| /)
    expect(text).toContain('"modelName":"X/Y"')
    expect(text).toContain('x.x.x.20')
    for (const secret of ['00000000-0000', 'Neighbour', 'AA:BB', '192.168', 'MyHomeWifi', '\n'])
      expect(text).not.toContain(secret)
  })
  it('leaves times alone', () => {
    expect(line('INFO', 'said', 'Time on the display: 1:05')).toContain('1:05')
  })
})
