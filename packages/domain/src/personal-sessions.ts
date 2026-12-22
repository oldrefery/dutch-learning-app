import { serialize, type Storage } from './practice-storage'

type Platform = 'ios' | 'android' | 'web'
type RoundEvent = {
  round_id: string
  platform: Platform
  retry: boolean
  started_at: string
  finished_at?: string
}
type Exchange = (
  owner: string,
  events: RoundEvent[],
  signal: AbortSignal
) => Promise<boolean>
const uuid =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const timestamp = (s: unknown): s is string =>
  typeof s === 'string' &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString() === s

// Reconstruct from the allowlist. Local storage can contain stale or unrelated data.
function read(value: string | null): RoundEvent[] {
  const events = JSON.parse(value ?? '[]')
  if (!Array.isArray(events)) return []
  return events.flatMap(row => {
    if (
      typeof row?.round_id !== 'string' ||
      !uuid.test(row.round_id) ||
      !['web', 'ios', 'android'].includes(row.platform) ||
      typeof row.retry !== 'boolean' ||
      !timestamp(row.started_at) ||
      (row.finished_at !== undefined && !timestamp(row.finished_at))
    )
      return []
    const { round_id, platform, retry, started_at, finished_at } = row
    return [{ round_id, platform, retry, started_at, finished_at }]
  })
}

// Keep one pending snapshot per round. Persist before sending, never hold
// a storage lock across the request, and only remove the version acknowledged.
export class PersonalSessions {
  private key: string
  constructor(
    private owner: string,
    private platform: Platform,
    private storage: Storage,
    private randomId: () => string,
    private exchange: Exchange
  ) {
    this.key = 'woordenaar:personal-sessions:v1:' + owner
  }
  start(retry: boolean) {
    const event: RoundEvent = {
      round_id: this.randomId(),
      platform: this.platform,
      retry,
      started_at: new Date().toISOString(),
    }
    void this.save(event)
    return () => {
      const now = new Date().toISOString()
      void this.save({
        ...event,
        finished_at: now < event.started_at ? event.started_at : now,
      })
    }
  }
  private async change(update: (rows: RoundEvent[]) => RoundEvent[]) {
    const commit = async () => {
      const rows = read(await this.storage.read(this.key))
      await this.storage.write(
        this.key,
        JSON.stringify(update(rows).slice(-128))
      )
    }
    await serialize(this.key, () =>
      this.storage.exclusive
        ? this.storage.exclusive(this.key, commit)
        : commit()
    )
  }
  private async save(event: RoundEvent) {
    try {
      await this.change(rows => [
        ...rows.filter(x => x.round_id !== event.round_id),
        event,
      ])
      await this.flush()
    } catch {
      /* Analytics must not block practice when storage is unavailable. */
    }
  }
  async flush() {
    try {
      await serialize(this.key + ':send', async () => {
        for (let i = 0; i < 4; i++) {
          const batch = read(await this.storage.read(this.key)).slice(0, 32)
          if (!batch.length) return
          const controller = new AbortController()
          const timer = setTimeout(() => controller.abort(), 10000)
          try {
            if (!(await this.exchange(this.owner, batch, controller.signal)))
              return
          } finally {
            clearTimeout(timer)
          }
          await this.change(rows =>
            rows.filter(
              row =>
                !batch.some(
                  sent =>
                    sent.round_id === row.round_id &&
                    sent.finished_at === row.finished_at
                )
            )
          )
        }
      })
    } catch {
      /* Keep the queue for the next focus or reconnect. */
    }
  }
}
