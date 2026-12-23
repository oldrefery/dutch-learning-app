import { type Storage, serialize } from './practice-storage'
import { calendarDay } from './preposition-progress'
import type { PresentEvent, PresentFact } from './present-practice'

export type PresentExchange = (
  owner: string,
  events: PresentEvent[],
  signal: AbortSignal
) => Promise<unknown>
type Data = { queue: PresentEvent[]; facts: PresentFact[] }
export class PresentHistory {
  private key: string
  constructor(
    private owner: string,
    private storage: Storage,
    private exchange: PresentExchange
  ) {
    this.key = 'woordenaar:present:v1:' + owner
  }
  private async update(fn: (d: Data) => boolean) {
    let data: Data = { queue: [], facts: [] }
    const run = async () => {
      const raw = await this.storage.read(this.key)
      if (raw) data = JSON.parse(raw)
      if (!Array.isArray(data.queue) || !Array.isArray(data.facts))
        throw Error('Invalid practice history')
      if (fn(data)) await this.storage.write(this.key, JSON.stringify(data))
    }
    await serialize(
      this.key,
      () => this.storage.exclusive?.(this.key, run) ?? run()
    )
    return data
  }
  async record(event: PresentEvent) {
    await this.update(d => {
      d.queue.push(event)
      return true
    })
  }
  async load(flushOnly = false) {
    let online = false
    await serialize(this.key + ':exchange', async () => {
      let local = await this.update(() => false)
      if (flushOnly && !local.queue.length) return
      do {
        const batch = local.queue.slice(0, 100)
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 4500)
        try {
          const facts = await this.exchange(
            this.owner,
            batch,
            controller.signal
          )
          if (!Array.isArray(facts)) break
          for (const fact of facts) calendarDay(fact.day)
          const ids = new Set(batch.map(e => e.id))
          local = await this.update(d => {
            d.queue = d.queue.filter(e => !ids.has(e.id))
            d.facts = facts
            return true
          })
          online = !local.queue.length
        } catch {
          break
        } finally {
          clearTimeout(timer)
        }
      } while (local.queue.length)
    })
    const { queue, facts } = await this.update(() => false)
    return { online: online && !queue.length, history: [...facts, ...queue] }
  }
  flush() {
    void this.load(true).catch(() => {})
  }
}
