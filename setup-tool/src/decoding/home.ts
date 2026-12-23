// What the tool gets from Home Assistant and gives to it (custom_components/lg_laundry/tool.py). It can't operate the
// appliance: the only thing it makes it do is report its status.
import type { ModelFile } from './models.ts'

export type About = {
  id: string
  name: string
  type: 'washer' | 'dryer'
  model: string | null
  connected: boolean | null
  registered: boolean
  model_file: string | null
  listed: boolean
  own_file: boolean
  state: string | null
  remaining: number | null
  total: number | null
  settings: Record<string, string | number | boolean | null>
}
export type Records = About & {
  age: number | null
  last: number
  records: { number: number; time: string; data: string }[]
}

export interface Home {
  appliances(): Promise<{ appliances: About[]; not_configured: number }>
  records(id: string, after: number): Promise<Records>
  save(file: ModelFile): Promise<{ file: string }>
}

export function homeAssistant(address: string, token: string): Home {
  const base = new URL(address)
  async function call<T>(path: string, body?: unknown): Promise<T> {
    let reply: Response
    try {
      reply = await fetch(new URL(`/api/lg_laundry/${path}`, base), {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        ...(body ? { body: JSON.stringify(body) } : {}),
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
      })
    } catch (e) {
      const cause = (e as Error).cause as Error | undefined
      throw new Error(`Home Assistant doesn't answer at ${base.origin}: ${cause?.message || (e as Error).message}`)
    }
    if (reply.status === 401)
      throw new Error('Home Assistant refuses the access token. Make a new one and copy all of it')
    if (reply.status === 403) throw new Error("The access token has to be an administrator's")
    if (reply.status === 404)
      throw new Error('This Home Assistant has no LG Laundry integration of version 1.4 or later')
    if (reply.status === 503)
      throw new Error("The LG Laundry integration isn't running; see Settings > Devices & services")
    if (!reply.ok) {
      const said = (await reply.json().catch(() => ({}))) as { message?: string }
      throw new Error(said.message ?? `Home Assistant answered ${reply.status}`)
    }
    return (await reply.json()) as T
  }
  return {
    appliances: () => call('appliances'),
    records: (id, after) => call(`appliances/${id}/records?after=${after}`),
    save: (file) => call('model', file),
  }
}
