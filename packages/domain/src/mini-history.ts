import type { Evidence } from './grammar/evidence'
import type { SentenceMode } from './sentence-check'
import type { MiniTask } from './mini-lesson'
import { serialize, type Storage } from './practice-storage'
import type { GrammarStamp } from './grammar/types'
export type MiniEvent = (GrammarStamp | { edition?: never; phase?: never }) &
  Partial<Evidence> & {
    id: string
    session: string
    version: 1
    step: number
    kind: MiniTask['kind'] | SentenceMode
    attempt: number
    help: number
    matched: number
    result:
      | 'target'
      | 'unchecked'
      | 'wrong'
      | 'right'
      | 'corrected'
      | 'helped'
      | 'revealed'
      | 'skipped'
      | 'disputed'
    day: string
    platform: 'ios' | 'android' | 'web'
  }
type Exchange = (
  owner: string,
  events: MiniEvent[],
  signal: AbortSignal
) => Promise<boolean>

export class MiniHistory {
  private key: string
  constructor(
    private owner: string,
    private storage: Storage,
    private exchange: Exchange
  ) {
    this.key = 'woordenaar:mini:v1:' + owner
  }
  private async update(change?: (queue: MiniEvent[]) => MiniEvent[]) {
    let queue: MiniEvent[] = []
    const run = async () => {
      queue = JSON.parse((await this.storage.read(this.key)) ?? '[]')
      if (!Array.isArray(queue)) throw Error('Invalid lesson queue')
      if (change) {
        queue = change(queue)
        await this.storage.write(this.key, JSON.stringify(queue))
      }
    }
    await serialize(
      this.key,
      () => this.storage.exclusive?.(this.key, run) ?? run()
    )
    return queue
  }
  async record(event: MiniEvent) {
    await this.update(queue => [...queue, event])
    this.flush()
  }
  async sync() {
    let complete = false
    await serialize(this.key + ':send', async () => {
      let local = await this.update()
      while (local.length) {
        const batch = local.slice(0, 50)
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 4500)
        try {
          if (!(await this.exchange(this.owner, batch, controller.signal)))
            return
          const ids = new Set(batch.map(e => e.id))
          local = await this.update(queue => queue.filter(e => !ids.has(e.id)))
        } finally {
          clearTimeout(timer)
        }
      }
      complete = true
    })
    return complete
  }
  flush() {
    void this.sync().catch(() => {})
  }
}
