import { localSentenceCheck, type SentenceRequest } from '../sentence-check'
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
            // A successful paraphrase is a valid sentence but not evidence
            // that the learner used the specific dictionary word.
            const q = this.round.tasks[0]
            if (
              (event.result === 'right' &&
                mode === 'translate' &&
                !localSentenceCheck(q.task, this.item.answer) &&
                !this.item.answer
                  .normalize('NFC')
                  .toLowerCase()
                  .split(/[^\p{L}\p{M}'-]+/u)
                  .includes(q.word.normalize('NFC').toLowerCase())) ||
              (event.result === 'revealed' &&
                this.item.checked?.verdict === 'defer')
            ) {
              this.events.push({ result: 'seen', attempt })
              this.first = false
              return
            }
            if (
              this.first &&
              (this.fresh ||
                (event.result === 'skipped' && (event.help || q.task.required)))
            )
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
  // This is a conservative input guard, not a guarantee of anonymisation.
  get privateInput() {
    const text = this.item.answer.normalize('NFKC')
    return /@|(?:https?:\/\/|www\.)|(?:\d[\s()+.-]*){7}/iu.test(text)
  }
  async perform(action: WritingAction) {
    if (action === 'check' && this.privateInput) return []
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
        return this.item.metTargetLater ||
          this.item.checked?.verdict === 'defer'
          ? 'skipped'
          : 'later'
      case 'corrected':
        return this.item.metTargetLater ? 'guided' : 'later'
      default:
        return 'skipped'
    }
  }
}
