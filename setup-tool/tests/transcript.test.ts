import { describe, expect, it } from 'vitest'
import { addSecret, redact } from '../src/transcript.ts'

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
