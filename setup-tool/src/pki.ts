// The setup key pair: an RSA-2048 key whose public half goes into getDeviceInfo.publicKey. The module answers with
// encrypt_val = RSA(publicKey, 8 hex chars + sha256(uuid)); decrypting it proves the module took our key.
// Nothing else uses this key (the CA and client certificates come from Home Assistant's lg_laundry), so a lost key
// is simply made again. It stays in pki/ (gitignored) and never leaves this computer.
import { execFileSync } from 'node:child_process'
import { createHash, generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OPENSSL } from './config.ts'

export type SetupKey = { publicKeyPem: string; keyFile: string }

export function ensureSetupKey(dir: string): SetupKey {
  const keyFile = join(dir, 'setup.key')
  const pubFile = join(dir, 'setup.pub')
  if (!existsSync(keyFile) || !existsSync(pubFile)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    })
    writeFileSync(keyFile, privateKey, { mode: 0o600 })
    writeFileSync(pubFile, publicKey)
    console.log(`Created the setup key pair in ${dir}`)
  }
  return { publicKeyPem: normalizePem(readFileSync(pubFile, 'utf8')), keyFile }
}

// The module wants plain LF lines and a trailing newline.
export function normalizePem(pem: string): string {
  return `${pem
    .trim()
    .split('\n')
    .map((l) => l.trim())
    .join('\n')}\n`
}

// Self-check of encrypt_val. Only reports; setup goes on either way.
export function checkEncryptVal(encryptVal: string | undefined, uuid: string | undefined, keyFile: string): void {
  if (!encryptVal) {
    console.warn('!! encrypt_val is empty: the module rejected our publicKey (see extra: encryptRes)')
    return
  }
  for (const pad of ['pkcs1', 'oaep']) {
    try {
      const plain = execFileSync(
        OPENSSL,
        ['pkeyutl', '-decrypt', '-inkey', keyFile, '-pkeyopt', `rsa_padding_mode:${pad}`],
        { input: Buffer.from(encryptVal, 'base64'), stdio: ['pipe', 'pipe', 'ignore'] },
      )
      const expect = uuid ? createHash('sha256').update(uuid).digest() : undefined
      const match = expect?.equals(plain.subarray(-32))
      console.log(
        `encrypt_val decrypts with our key (${pad}); sha256(uuid) ${match ? 'matches' : `does not match: ${plain.toString('hex')}`}`,
      )
      return
    } catch {}
  }
  console.log(`encrypt_val could not be checked with ${OPENSSL}. Setup doesn't need this check.`)
}
