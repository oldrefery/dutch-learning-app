import { PracticeClock, type PracticeSpan } from './grammar/activity'
import { serialize, type Storage } from './practice-storage'
type Send = (spans: PracticeSpan[], signal: AbortSignal) => Promise<boolean>
// Store only ranges. Replays across restarts are idempotent on the server.
export class StudyTime {
  readonly clock = new PracticeClock()
  private key: string
  private timer?: ReturnType<typeof setTimeout>
  constructor(
    owner: string,
    private storage: Storage,
    private send: Send
  ) {
    this.key = 'woordenaar:study-time:v1:' + owner
  }
  touch = () => {
    this.clock.touch()
    if (!this.timer) this.timer = setTimeout(() => void this.flush(), 1500)
  }
  private async update(change?: (list: PracticeSpan[][]) => PracticeSpan[][]) {
    let list: PracticeSpan[][] = []
    const run = async () => {
      list = JSON.parse((await this.storage.read(this.key)) ?? '[]')
      if (change) {
        list = change(list)
        await this.storage.write(this.key, JSON.stringify(list))
      }
    }
    await serialize(
      this.key,
      () => this.storage.exclusive?.(this.key, run) ?? run()
    )
    return list
  }
  async flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    const { spans } = this.clock.take()
    try {
      if (spans) await this.update(list => [...list, spans])
      let complete = false
      await serialize(this.key + ':send', async () => {
        const pending = await this.update()
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), 4500)
        try {
          for (const batch of pending) {
            if (
              controller.signal.aborted ||
              !(await this.send(batch, controller.signal))
            )
              return
            await this.update(list =>
              list.filter(s => JSON.stringify(s) !== JSON.stringify(batch))
            )
          }
          complete = true
        } finally {
          clearTimeout(timer)
        }
      })
      return complete
    } catch {
      return false
    }
  }
}
