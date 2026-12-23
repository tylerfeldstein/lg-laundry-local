// Settings for the setup tool. Every value has a default; env vars override them.
import { existsSync } from 'node:fs'
import { join } from 'node:path'

export const ROOT = join(import.meta.dirname, '..')

export const config = {
  // The appliance's own setup endpoint on its SoftAP (LGE_XXX_yyyy).
  deviceIp: process.env.THINQ_DEVICE_IP ?? '192.168.120.254',
  devicePort: 5500,
  // Sent in getDeviceInfo. The firmware ignores both and always asks https://common.lgthinq.com/route
  // (Home Assistant's lg_laundry answers it) and takes its servers from there, so these are informational only.
  apiServer: process.env.THINQ_API_SERVER ?? 'https://common.lgthinq.com',
  mqttServer: process.env.THINQ_MQTT_SERVER ?? 'ssl://lg-mqtt.home.arpa:8883',
  // Mac Wi-Fi interface the tool rejoins the home network on after setup.
  wifiInterface: process.env.THINQ_WIFI_INTERFACE ?? 'en0',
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
export const legacyTls = {
  minVersion: 'TLSv1.2',
  maxVersion: 'TLSv1.2',
  ciphers: [
    'ECDHE-RSA-AES128-GCM-SHA256',
    'ECDHE-RSA-AES256-GCM-SHA384',
    'ECDHE-RSA-AES128-SHA',
    'ECDHE-RSA-AES256-SHA',
    'AES128-GCM-SHA256',
    'AES128-SHA',
    'AES256-SHA',
  ].join(':'),
} as const
