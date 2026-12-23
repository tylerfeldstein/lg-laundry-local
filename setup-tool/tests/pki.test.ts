import { execFileSync } from 'node:child_process'
import { constants, createHash, publicEncrypt, randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { OPENSSL } from '../src/config.ts'
import { ensureSetupKey, normalizePem } from '../src/pki.ts'

const dir = mkdtempSync(join(tmpdir(), 'lg-thinq-setup-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const hasOpenssl = (() => {
  try {
    execFileSync(OPENSSL, ['version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
})()

describe('ensureSetupKey', () => {
  it('creates an RSA key pair once and keeps it', () => {
    const a = ensureSetupKey(dir)
    expect(a.publicKeyPem).toMatch(/^-----BEGIN PUBLIC KEY-----\n[\s\S]+\n-----END PUBLIC KEY-----\n$/)
    // Windows has no such modes. There the key is as private as the folder it is in.
    if (process.platform !== 'win32') expect(statSync(a.keyFile).mode & 0o077).toBe(0)
    expect(ensureSetupKey(dir).publicKeyPem).toBe(a.publicKeyPem)
  })

  it.skipIf(!hasOpenssl)('decrypts a PKCS#1 v1.5 encrypt_val with openssl', () => {
    const { publicKeyPem, keyFile } = ensureSetupKey(dir)
    const uuid = '00000000-0000-0000-0000-000000000000'
    const plain = Buffer.concat([randomBytes(4), createHash('sha256').update(uuid).digest()])
    const enc = publicEncrypt({ key: publicKeyPem, padding: constants.RSA_PKCS1_PADDING }, plain)
    const out = execFileSync(
      OPENSSL,
      ['pkeyutl', '-decrypt', '-inkey', keyFile, '-pkeyopt', 'rsa_padding_mode:pkcs1'],
      {
        input: enc,
      },
    )
    expect(out.equals(plain)).toBe(true)
  })
})

describe('normalizePem', () => {
  it('trims lines and ends with one newline', () => {
    expect(normalizePem('  -----BEGIN-----  \r\n abc \n-----END-----\n\n')).toBe(
      '-----BEGIN-----\nabc\n-----END-----\n',
    )
  })
})
