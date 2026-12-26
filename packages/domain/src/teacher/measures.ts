import type { TeacherFact } from './facts'
import type { TeacherWriter } from './context'

export type LessonStats = {
  lesson: string
  day: string
  platform: TeacherFact['platform']
  planned: number
  suggested: boolean
  started: boolean
  finished: boolean
  skipped: number
  online: number
  tickets: string[]
  unresolved: number
}
type Header = Pick<
  LessonStats,
  'lesson' | 'day' | 'platform' | 'planned' | 'suggested'
>

// A cumulative snapshot can arrive before an earlier one. No timer, durable
// answer queue or blocking dependency on analytics in the exercise path.
export class LessonMeasures {
  private online = new Set<number>()
  private tickets = new Set<string>()
  private unresolved = new Set<string>()
  private previous = ''
  private started = false
  constructor(
    private header: Header,
    private send: (stats: LessonStats) => void
  ) {}

  writer(writer: TeacherWriter, index: number): TeacherWriter {
    return {
      ...writer,
      invoke: async (body, signal) => {
        this.online.add(index)
        this.tickets.add(body.attemptId)
        try {
          const response = await writer.invoke(body, signal)
          const verdict = (response as { verdict?: string } | null)?.verdict
          if (!['accept', 'target', 'retry'].includes(verdict ?? ''))
            this.unresolved.add(body.attemptId)
          return response
        } catch (error) {
          this.unresolved.add(body.attemptId)
          throw error
        }
      },
    }
  }

  update(phase: string, skipped: number, deferred: number) {
    if (phase === 'answer') this.started = true
    const finished = phase === 'done' && !deferred
    const stats: LessonStats = {
      ...this.header,
      started: this.started,
      finished,
      skipped: finished ? skipped : 0,
      online: this.online.size,
      tickets: [...this.tickets],
      unresolved: this.unresolved.size,
    }
    const next = JSON.stringify(stats)
    if (this.previous === next) return
    this.previous = next
    this.send(stats)
  }
}
