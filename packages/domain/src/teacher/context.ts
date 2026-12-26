import type { SentenceRequest } from '../sentence-check'
import type { TeacherFact } from './facts'
import type { TeacherRequest } from './lesson'
import type { MiniTask } from '../mini-lesson'
import { WritingRound } from '../grammar/writing'
import { writingView } from '../grammar/writing-view'
import type { Activity } from './material'

export type TeacherWriter = {
  uuid: () => string
  platform: TeacherFact['platform']
  invoke: (request: SentenceRequest, signal: AbortSignal) => Promise<unknown>
}
export type WritingAction =
  'check' | 'hint' | 'why' | 'disputed' | 'revealed' | 'skipped'

// Keep the existing evaluator, attempt tickets, sample release and temporary
// draft lifetime. Only the Teacher journal and lesson clock receive credit.
export class TeacherWriting {
  readonly round: WritingRound
  private events: { result: TeacherFact['result']; attempt: number }[] = []
  private first = true
  constructor(
    private request: TeacherRequest,
    task: MiniTask,
    mode: NonNullable<Activity['writing']>,
    writer: TeacherWriter,
    private fresh: boolean
  ) {
    this.round = new WritingRound(
      {
        ...request,
        deck: [task],
        back: () => {},
        choice: {
          collection: request.collection ?? '',
          goals: [],
          format: mode,
          offset: 0,
        },
      },
      {
        ...writer,
        invoke: request.localOnly ? async () => null : writer.invoke,
        history: {
          record: async event => {
            const attempt = Math.max(
              1,
              event.attempt +
                Number(
                  event.result === 'skipped' || event.result === 'revealed'
                )
            )
            if (this.first && this.fresh)
              this.events.push({ result: 'seen', attempt: 1 })
            this.first = false
            const result =
              event.result === 'wrong' && event.help
                ? 'hinted_miss'
                : event.result
            this.events.push({ result, attempt })
          },
        },
      }
    )
    if (this.round.tasks.length !== 1) throw Error('Unavailable writing scene')
  }
  get view() {
    return writingView(this.round, this.request.scope)
  }
  get item() {
    return this.round.snapshot().items[0]
  }
  async perform(action: WritingAction) {
    if (action === 'check') {
      if (
        this.item.checked?.verdict === 'defer' &&
        this.item.checked.reason === 'unavailable'
      ) {
        // Resume an unresolved ticket without allocating another attempt.
        this.round.later()
        this.round.resume(0)
      }
      await this.round.check()
    } else if (action === 'why') this.round.why()
    else if (action === 'hint') this.round.hint()
    else this.round.finish(action)
    return this.events.splice(0)
  }
  outcome() {
    switch (this.item.done) {
      case 'right':
        return this.fresh ? 'practice' : 'independent'
      case 'helped':
        return 'guided'
      case 'revealed':
        return this.item.checked?.verdict === 'defer' ? 'skipped' : 'later'
      case 'corrected':
        return 'later'
      default:
        return 'skipped'
    }
  }
}
