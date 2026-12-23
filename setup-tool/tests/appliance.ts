// A stand-in for an appliance in setup mode: TLS 1.2 with an old-fashioned certificate (1024-bit key, SHA-1), JSON objects
// without delimiters, as src/session.ts describes.
import type { AddressInfo } from 'node:net'
import tls from 'node:tls'
import { JsonSplitter, type Msg } from '../src/session.ts'

// Made for this test; used nowhere else.
const key = `-----BEGIN PRIVATE KEY-----
MIICdgIBADANBgkqhkiG9w0BAQEFAASCAmAwggJcAgEAAoGBANNdTODStYV/lzXl
bry6MlFoC2E7XJYLRBwLNFXr/3kRcV4BaU2itKxq5aPMUFr601J/LmFUJQwBeKuU
FNnX6ERoL6yMpBOzCU6G/t8Tdp5c8kzFQeBwNA+Bj3mdElBymDbLSEBDhZ6gMEXb
bwDaRShKUOidZmxsTmVPu+iSAbtjAgMBAAECgYAXyQUQu8V/m2cZwpLenBlzfcDi
FTsLC4ODoGMoVCFwr1zRllkSSoAIcxMahrB4PIexXeyLOVvd6QB6VnSuOxTBAYx2
ILFxT8kJDEGagFWhMgom0T4fYGD7Tpv/2YBqjt1UXlEhXQBOGOiWYnDlIkhMLWih
TyC397lHTGvWDF7DAQJBAPNCsY09yIySyX9n2eO4tbfQ0NUyIho0l8phUd/o+5B2
8mCn6Ir/aQAKkiigXxcpfTaUvpOCqq0KIBxLescGToECQQDebvzU/yE13OzpgcAT
y1Lo13LdP+/RURYM8VL49fS4wd73S9STJq3TSe5TaMRu4dKFHFNsb4nGuJ+rpEWo
qJ/jAkEAt2SQdusdRt1jC6o/mm6mkO3cgt5I13jO9sRn9WawQTlrgXMU3bWwc1eE
2RwOlGey/nMlOhBInCwGCU7eQS2AAQJAbURUS0WxSMZoUyT7+D1PUzZTJMC9zDNr
A5ygx8/7Ea+bGhxUJp0/kqWkv7CdnmKsidsqWABKzCXxud2OopWDRQJAKkxaNmxZ
u1t5FZ/RdxK1eQcKeTmHTRCEPyvWbNXPzCp0MzQ9zxjMDCavWhLmqK9sZUWnFYGV
MPuJANTXI/Wovw==
-----END PRIVATE KEY-----`
const cert = `-----BEGIN CERTIFICATE-----
MIIBkjCB/AIJANu8HqmY9v3hMA0GCSqGSIb3DQEBBQUAMA4xDDAKBgNVBAMMA0xH
RTAeFw0yNjEyMjMxNDUzNDdaFw00NjEyMTgxNDUzNDdaMA4xDDAKBgNVBAMMA0xH
RTCBnzANBgkqhkiG9w0BAQEFAAOBjQAwgYkCgYEA011M4NK1hX+XNeVuvLoyUWgL
YTtclgtEHAs0Vev/eRFxXgFpTaK0rGrlo8xQWvrTUn8uYVQlDAF4q5QU2dfoRGgv
rIykE7MJTob+3xN2nlzyTMVB4HA0D4GPeZ0SUHKYNstIQEOFnqAwRdtvANpFKEpQ
6J1mbGxOZU+76JIBu2MCAwEAATANBgkqhkiG9w0BAQUFAAOBgQAaUUN3TJBauRC5
AmUqXM9bebVdrWcyjxTcnbaAKRV9cqifaRtXJdW0J/xmFWjmM1Sd7m5hgYI9ZLXk
lRVsxaZg7MlkUxjQV4yR+hIjpHG6KbEILmPIkhR2o1KhM++THgRa+G7d79Rg6DSM
wT+4LCNk7XUSpP2qanQTK16hE7v3Og==
-----END CERTIFICATE-----`

export const UUID = '01234567-89AB-CDEF-0123-456789ABCDEF'
let server: tls.Server | undefined
export const close = () => server?.close()

// `registered`: isReg before and after setDeviceInit.
export async function appliance(registered: [string, string], deviceType = '202', refuse?: string, port = 0) {
  const got: Msg[] = []
  server = tls.createServer(
    { key, cert, maxVersion: 'TLSv1.2', ciphers: 'ECDHE-RSA-AES256-SHA:@SECLEVEL=0' },
    (sock) => {
      const split = new JsonSplitter()
      let isReg = registered[0]
      sock.on('error', () => {})
      sock.on('data', (chunk) => {
        for (const text of split.push(chunk.toString())) {
          const msg = JSON.parse(text) as Msg
          got.push(msg)
          if (msg.cmd === 'releaseDev') return sock.end()
          let data: Record<string, string> = { result: msg.cmd === refuse ? '105' : '000', subErrorCode: 'NONE' }
          if (msg.cmd === 'getDeviceInfo')
            data = { uuid: UUID, modelName: 'RC90V9_USA', deviceType, isReg, encrypt_val: 'AAAA' }
          if (msg.cmd === 'setDeviceInit') isReg = registered[1]
          const reply = JSON.stringify({ type: 'response', cmd: msg.cmd, data })
          sock.write(reply.slice(0, 20))
          setTimeout(() => sock.write(reply.slice(20)), 5)
        }
      })
    },
  )
  await new Promise<void>((done) => server?.listen(port, '127.0.0.1', done))
  return { got, port: (server.address() as AddressInfo).port }
}
