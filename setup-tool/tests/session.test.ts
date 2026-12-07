import { describe, expect, it } from 'vitest'
import { JsonSplitter } from '../src/session.ts'

describe('JsonSplitter', () => {
  it('splits back-to-back objects', () => {
    const s = new JsonSplitter()
    expect(s.push('{"cmd":"a"}{"cmd":"b"}')).toEqual(['{"cmd":"a"}', '{"cmd":"b"}'])
    expect(s.pending).toBe('')
  })

  it('waits for the rest of an object split across chunks', () => {
    const s = new JsonSplitter()
    expect(s.push('{"type":"response","data":{"uuid":"0a1b')).toEqual([])
    expect(s.push('3763"}}{"cmd"')).toEqual(['{"type":"response","data":{"uuid":"0a1b3763"}}'])
    expect(s.push(':"x"}')).toEqual(['{"cmd":"x"}'])
  })

  it('ignores braces and escaped quotes inside strings', () => {
    const s = new JsonSplitter()
    const pem = '{"publicKey":"-----BEGIN {KEY}-----\\n\\"}\\"\\n"}'
    expect(s.push(pem)).toEqual([pem])
    expect(JSON.parse(pem).publicKey).toContain('{KEY}')
  })

  it('drops bytes before the first object', () => {
    const s = new JsonSplitter()
    expect(s.push('\u0000junk{"a":1}')).toEqual(['{"a":1}'])
  })
})
