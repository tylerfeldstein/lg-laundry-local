// The appliance through Home Assistant, which keeps its latest 500 different records.
import { setTimeout as sleep } from 'node:timers/promises'
import type { Machine } from './guide.ts'
import type { Home } from './home.ts'

const POLL = 1000
export const bytes = (data: string) => [...Buffer.from(data, 'hex')]

export class LiveMachine implements Machine {
  private home: Pick<Home, 'records'>
  private id: string
  private seen: number
  private latest: number[]
  private signal: AbortSignal | undefined
  private pace: number
  private pending: { rec: number[]; time: string }[] = []

  constructor(home: Pick<Home, 'records'>, id: string, seen: number, latest: number[], signal?: AbortSignal, pace = 1) {
    this.home = home
    this.id = id
    this.seen = seen
    this.latest = latest
    this.signal = signal
    this.pace = pace
  }

  /** `pace`: 1, or less for the tests, whose machine answers at once. */
  private sleep = (ms: number) => sleep(ms * this.pace, undefined, this.signal ? { signal: this.signal } : {})

  private async look(): Promise<{ age: number; fresh: boolean }> {
    for (let failures = 0; ; failures++) {
      try {
        let { age, records, last: newest } = await this.home.records(this.id, this.seen)
        if (newest < this.seen) records = (await this.home.records(this.id, 0)).records // Home Assistant was restarted
        for (const r of records) this.pending.push({ rec: bytes(r.data), time: r.time })
        const last = records.at(-1)
        if (last) {
          this.seen = last.number
          this.latest = bytes(last.data)
        }
        return { age: age ?? Number.POSITIVE_INFINITY, fresh: records.length > 0 }
      } catch (e) {
        // Home Assistant may restart, or the computer's Wi-Fi drop out: a cycle takes an hour.
        if (failures >= 60) throw e
        if (!failures) console.warn((e as Error).message, '- trying again')
        await this.sleep(5000)
      }
    }
  }

  async settled(): Promise<number[]> {
    const start = Date.now()
    let changed = start
    let heard = false
    for (;;) {
      await this.sleep(POLL / 2)
      const { age, fresh } = await this.look()
      const now = Date.now()
      if (fresh) changed = now
      const wait = (ms: number) => ms * this.pace
      heard ||= age * 1000 < now - start - wait(300)
      // Some washers don't answer when asked and only report changes, so silence means that nothing changed.
      if (now - changed >= wait(1500) && (heard || now - start >= wait(6000))) return this.latest
      if (now - start >= wait(20_000)) return this.latest
    }
  }

  async since(): Promise<{ rec: number[]; time: string }[]> {
    await this.look()
    return this.pending.splice(0)
  }

  wait = () => this.sleep(POLL)
}
