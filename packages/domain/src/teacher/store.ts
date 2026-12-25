import { serialize, type Storage } from '../practice-storage'
import { toLocalDateKey } from '../review-insights'
import {
  isTeacherFact,
  teacherId,
  teacherSnapshot,
  type TeacherFact,
} from './facts'

export interface TeacherTransport {
  save(
    owner: string,
    events: TeacherFact[],
    signal: AbortSignal
  ): Promise<boolean>
  read(
    owner: string,
    words: string[],
    day: string,
    signal: AbortSignal
  ): Promise<unknown>
}

const queue = (raw: string | null): TeacherFact[] => {
  const rows: unknown = JSON.parse(raw ?? '[]')
  if (!Array.isArray(rows)) throw Error('Invalid memory queue')
  return rows.filter(isTeacherFact)
}
async function request<T>(work: (signal: AbortSignal) => Promise<T>) {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), 5000)
  try {
    return await work(ctrl.signal)
  } finally {
    clearTimeout(timer)
  }
}

export class TeacherStore {
  private key: string
  constructor(
    readonly owner: string,
    private storage: Storage,
    private transport: TeacherTransport
  ) {
    this.key = 'woordenaar:teacher:v1:' + owner
  }
  private change(update: (rows: TeacherFact[]) => TeacherFact[]) {
    const commit = async () => {
      const rows = queue(await this.storage.read(this.key))
      await this.storage.write(this.key, JSON.stringify(update(rows)))
    }
    return serialize(this.key, () =>
      this.storage.exclusive
        ? this.storage.exclusive(this.key, commit)
        : commit()
    )
  }
  // Confirm local durability first. Overlapping screens share a queue.
  async record(fact: TeacherFact) {
    try {
      if (!teacherId(this.owner) || !isTeacherFact(fact)) return false
      await this.change(rows => {
        const prev = rows.find(r => r.id === fact.id)
        if (!prev) return [...rows, fact]
        if (
          (Object.keys(prev) as (keyof TeacherFact)[]).some(
            k => prev[k] !== fact[k]
          )
        )
          throw Error('Conflicting memory event')
        return rows
      })
      void this.flush()
      return true
    } catch {
      return false
    }
  }
  async flush() {
    let ok = false
    try {
      await serialize(this.key + ':send', async () => {
        for (;;) {
          const rows = queue(await this.storage.read(this.key))
          if (!rows.length) {
            ok = true
            return
          }
          const batch = rows.slice(0, 50)
          if (
            !(await request(signal =>
              this.transport.save(this.owner, batch, signal)
            ))
          )
            return
          const sent = new Set(batch.map(e => e.id))
          await this.change(pending => pending.filter(e => !sent.has(e.id)))
        }
      })
    } catch {
      return false
    }
    return ok
  }
  async load(ids: string[], day = toLocalDateKey(new Date())) {
    const words = [...new Set(ids)]
    if (
      !teacherId(this.owner) ||
      !words.every(teacherId) ||
      words.length > 25 ||
      !(await this.flush())
    )
      return
    try {
      const raw = await request(signal =>
        this.transport.read(this.owner, words, day, signal)
      )
      return teacherSnapshot(raw, this.owner, day, words)
    } catch {
      return
    }
  }
}
