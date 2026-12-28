import { calendarDay } from './preposition-progress'
import { serialize, type Storage } from './practice-storage'
import { toLocalDateKey } from './review-insights'

export type PracticeDay = {
  word_id: string
  day: string
  correct: boolean
  hinted?: boolean
}
type Day = PracticeDay
type Saved = { rows: Day[]; pending: Day[] }
export type SpellingExchange = (
  owner: string,
  days: Day[],
  signal: AbortSignal
) => Promise<unknown>
export const spellingHistoryKey = (owner: string) =>
  'woordenaar:spelling:v1:' + owner
export const spellingSyncEnabled = (url?: string) =>
  [
    'https://josxavjbcjbcjgulwcyy.supabase.co',
    'http://127.0.0.1:54321',
    'http://localhost:54321',
  ].includes(url?.replace(/\/+$/u, '') ?? '')

const key = (d: Day) => d.word_id + '/' + d.day

function readDays(value: unknown): Day[] {
  if (!Array.isArray(value)) throw new Error('Invalid spelling history')
  return value.map(row => {
    if (
      typeof row?.word_id !== 'string' ||
      typeof row.day !== 'string' ||
      typeof row.correct !== 'boolean' ||
      (row.hinted !== undefined && typeof row.hinted !== 'boolean')
    )
      throw new Error('Invalid spelling day')
    calendarDay(row.day)
    return {
      word_id: row.word_id,
      day: row.day,
      correct: row.correct && !row.hinted,
      ...(row.hinted && { hinted: true }),
    }
  })
}

function merge(rows: Day[], added: Day[]) {
  const byDay = new Map(rows.map(d => [key(d), d]))
  for (const d of added) {
    const prev = byDay.get(key(d))
    if (!prev || (prev.correct && !d.correct) || (!prev.hinted && d.hinted))
      byDay.set(key(d), d)
  }
  return [...byDay.values()]
}

type Mistake<Q> = {
  question: Q
  hints: number
  recoveredOn?: string
  missed: number
  lastMiss: string
  next: number | null
  passed: number
}
const dateOf = (n: number) => new Date(n * 86400000).toISOString().slice(0, 10)
export function spellingProgress<Q extends { wordId: string }>(
  questions: Q[],
  rows: Day[],
  today = toLocalDateKey(new Date()),
  language: 'en' | 'ru' = 'en'
) {
  const ru = language === 'ru'
  const current = calendarDay(today)
  const words = new Map(questions.map(q => [q.wordId, q]))
  const history = new Map<string, Mistake<Q>>()
  for (const row of rows.slice().sort((a, b) => a.day.localeCompare(b.day))) {
    const question = words.get(row.word_id)
    if (!question || row.day > today) continue
    const prev = history.get(row.word_id)
    const day = calendarDay(row.day)
    if (!row.correct || row.hinted) {
      history.set(row.word_id, {
        question,
        hints: (prev?.hints ?? 0) + Number(Boolean(row.hinted)),
        missed: (prev?.missed ?? 0) + 1,
        lastMiss: row.day,
        next: day + 1,
        passed: 0,
      })
    } else if (prev && prev.next !== null && day >= prev.next) {
      prev.passed++
      if (prev.passed === 3) prev.recoveredOn = row.day
      // A late return still requires distinct successful calendar days.
      prev.next =
        prev.passed === 3
          ? null
          : Math.max(
              day + 1,
              calendarDay(prev.lastMiss) + (prev.passed === 1 ? 3 : 7)
            )
    }
  }
  const items = [...history.values()].sort(
    (a, b) =>
      (a.next ?? Infinity) - (b.next ?? Infinity) ||
      b.lastMiss.localeCompare(a.lastMiss)
  )
  const active = items.filter(m => m.next !== null)
  const due = active
    .filter(m => m.next !== null && m.next <= current)
    .map(m => m.question)
  const recovered = items.length - active.length
  return {
    items: items.map(m => ({
      ...m,
      status:
        m.next === null
          ? ru
            ? 'Закреплено'
            : 'Recovered'
          : m.next <= current
            ? ru
              ? 'Пора повторить'
              : 'Due now'
            : (ru ? 'Повторить ' : 'Next ') + dateOf(m.next),
    })),
    due,
    active: active.map(m => m.question),
    recovered,
    summary: ru
      ? items.length
        ? `Закреплено ${recovered} из ${items.length} · Пора повторить ${due.length}`
        : 'Ошибок в правописании пока нет.'
      : items.length
        ? recovered +
          ' of ' +
          items.length +
          ' recovered · ' +
          due.length +
          ' due'
        : 'No spelling mistakes yet.',
  }
}
export const spellingSchedule =
  'Review on days 1, 3 and 7 after a mistake. A mistake or a revealed answer restarts the schedule. Extra practice on the same day won’t clear it.'

type Snapshot = { rows: Day[]; error?: 'save' | 'sync' }
export class PracticeDayHistory {
  private snapshot: Snapshot = { rows: [] }
  private listeners = new Set<() => void>()
  private unsaved: Day[] = []
  private readonly key: string
  // A full remote read omits deleted cards. Hide those from today's plan
  // without deleting their local history or pending offline answers.
  private available?: Set<string>
  planDays() {
    const { rows, error } = this.snapshot
    if (!this.available || error) return rows
    return rows.filter(row => this.available?.has(row.word_id))
  }
  constructor(
    private owner: string,
    private storage: Storage,
    private exchange?: SpellingExchange,
    namespace: 'spelling' | 'skills' = 'spelling',
    readonly teacher?: import('./teacher/practice').TeacherJournal
  ) {
    this.key =
      namespace === 'skills'
        ? 'woordenaar:skills:v1:' + owner
        : spellingHistoryKey(owner)
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  getSnapshot = () => this.snapshot
  private publish(snapshot: Snapshot) {
    this.snapshot = snapshot
    this.listeners.forEach(fn => fn())
  }

  // Re-read under the same lock on acknowledgement. Another screen or tab
  // may have recorded a miss while this device uploaded a correct answer.
  private async commit(remote?: Day[]) {
    let pending: Day[] = []
    const work = async () => {
      const raw = await this.storage.read(this.key)
      const saved: Saved = raw ? JSON.parse(raw) : { rows: [], pending: [] }
      const count = this.unsaved.length
      const existing = readDays(saved.rows)
      const byDay = new Map(existing.map(d => [key(d), d]))
      // Import older summaries idempotently, without re-uploading acknowledged days.
      const added = merge([], this.unsaved.slice(0, count)).filter(d => {
        const prev = byDay.get(key(d))
        return (
          !prev || (prev.correct && !d.correct) || (!prev.hinted && d.hinted)
        )
      })
      const rows = merge(existing, [...(remote ?? []), ...added])
      const acknowledged = new Map(remote?.map(d => [key(d), d]))
      pending = this.exchange
        ? merge(readDays(saved.pending), added).filter(d => {
            const accepted = acknowledged.get(key(d))
            return (
              !accepted ||
              (accepted.correct && !d.correct) ||
              (d.hinted && !accepted.hinted)
            )
          })
        : []
      if (added.length || remote) {
        await this.storage.write(this.key, JSON.stringify({ rows, pending }))
      }
      this.unsaved.splice(0, count)
      this.publish({ rows })
    }
    await serialize(this.key, () =>
      this.storage.exclusive ? this.storage.exclusive(this.key, work) : work()
    )
    return pending
  }

  record = (wordId: string, correct: boolean) => {
    this.unsaved.push({
      word_id: wordId,
      day: toLocalDateKey(new Date()),
      correct,
    })
    return this.sync(false)
  }
  recordDays = (days: PracticeDay[], pull = false) => {
    this.unsaved.push(...readDays(days))
    return this.sync(pull)
  }
  private async transfer(exchange: SpellingExchange, batch: Day[]) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 8000)
    let remote: Day[]
    try {
      remote = readDays(await exchange(this.owner, batch, controller.signal))
    } catch {
      if (this.snapshot.error !== 'save')
        this.publish({ ...this.snapshot, error: 'sync' })
      return false
    } finally {
      clearTimeout(timer)
    }
    if (!batch.length) this.available = new Set(remote.map(row => row.word_id))
    const left = await this.commit(remote)
    if (
      left.length &&
      (batch.length === 0 ||
        left.some(d =>
          batch.some(
            sent =>
              key(sent) === key(d) &&
              d.correct === sent.correct &&
              d.hinted === sent.hinted
          )
        ))
    )
      this.publish({ ...this.snapshot, error: 'sync' })
    return true
  }
  sync = async (pull = true) => {
    try {
      const pending = await this.commit()
      const exchange = this.exchange
      if (!exchange || (!pull && !pending.length)) return
      await serialize(this.key + ':upload', async () => {
        for (let i = 0; i < pending.length; i += 200) {
          if (!(await this.transfer(exchange, pending.slice(i, i + 200))))
            return
        }
        if (pull) await this.transfer(exchange, [])
      })
    } catch {
      this.publish({
        rows: merge(this.snapshot.rows, this.unsaved),
        error: 'save',
      })
    }
  }
}

export { PracticeDayHistory as SpellingHistory }
