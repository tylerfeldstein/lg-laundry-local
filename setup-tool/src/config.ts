// Settings for the setup tool. Every value has a default; env vars override them.
import { constants } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const ROOT = join(import.meta.dirname, '..')

export const config = {
  // The appliance's own setup endpoint on its SoftAP (LGE_XXX_yyyy or LG_Smart_XXX_open).
  deviceIp: process.env.THINQ_DEVICE_IP ?? '192.168.120.254',
  devicePort: Number(process.env.THINQ_DEVICE_PORT ?? 5500),
  // Sent in getDeviceInfo. The firmware ignores both and always asks https://common.lgthinq.com/route
  // (Home Assistant's lg_laundry answers it) and takes its servers from there, so these are informational only.
  apiServer: process.env.THINQ_API_SERVER ?? 'https://common.lgthinq.com',
  mqttServer: process.env.THINQ_MQTT_SERVER ?? 'ssl://common.lgthinq.com:8886',
  // The Mac's Wi-Fi interface, for rejoining the home network after setup; found by itself when not set.
  wifiInterface: process.env.THINQ_WIFI_INTERFACE,
  // Local only, never committed (.gitignore): the setup RSA key pair and the run transcripts.
  pkiDir: process.env.THINQ_PKI_DIR ?? join(ROOT, 'pki'),
  capturesDir: process.env.THINQ_CAPTURES_DIR ?? join(ROOT, 'captures'),
}

// Used only to check encrypt_val with PKCS#1 v1.5, which Node and Bun refuse for private decryption.
// macOS's /usr/bin/openssl is LibreSSL; Homebrew's OpenSSL 3 is preferred.
export const OPENSSL =
  [
    '/opt/homebrew/opt/openssl@3/bin/openssl',
    '/opt/homebrew/opt/openssl/bin/openssl',
    '/usr/local/opt/openssl@3/bin/openssl',
  ].find(existsSync) ?? 'openssl'

// The Wi-Fi modules speak TLS 1.2 only and prefer legacy ECDHE-RSA-*-CBC-SHA suites,
// which modern TLS stacks don't offer by default. Both appliances negotiated ECDHE-RSA-AES256-GCM-SHA384.
const suites = [
  'ECDHE-RSA-AES128-GCM-SHA256',
  'ECDHE-RSA-AES256-GCM-SHA384',
  'ECDHE-RSA-AES128-SHA',
  'ECDHE-RSA-AES256-SHA',
  'AES128-GCM-SHA256',
  'AES128-SHA',
  'AES256-SHA',
]

// Node's OpenSSL refuses short keys, SHA-1 signatures and servers without secure renegotiation unless told otherwise,
// and the appliance's own certificate may have any of these. Bun's BoringSSL doesn't, and doesn't know the options.
const openssl = process.versions.bun
  ? {}
  : {
      secureOptions: constants.SSL_OP_LEGACY_SERVER_CONNECT | constants.SSL_OP_ALLOW_UNSAFE_LEGACY_RENEGOTIATION,
      sigalgs:
        'RSA+SHA256:RSA+SHA384:RSA+SHA512:RSA-PSS+SHA256:RSA-PSS+SHA384:RSA-PSS+SHA512:ECDSA+SHA256:ECDSA+SHA384:RSA+SHA1:ECDSA+SHA1',
    }

export const legacyTls = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  ciphers: [...suites, ...(process.versions.bun ? [] : ['@SECLEVEL=0'])].join(':'),
  ...openssl,
} as const
