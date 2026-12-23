import type { Check } from '../src/check.ts'
import type { State } from '../src/web/state.ts'
import type { Row } from './components/basics.tsx'

const NAMES: Record<Check, string> = {
  dns: 'common.lgthinq.com leads to your network',
  https: 'LG Laundry answers on port 443',
  certificate: 'The certificate is correct',
  mqtt: 'A machine can connect over MQTT',
}

export const rows = (checks: State['checks']): Row[] => checks.map(({ id, state }) => ({ state, name: NAMES[id] }))
