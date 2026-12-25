import type { TeacherCard, TeacherLesson, TeacherRequest } from './lesson'
import type { TeacherJournal } from './practice'
import type { TeacherFact } from './facts'
import { checkSpelling, orthographicVariant } from '../spelling-practice'
import { toLocalDateKey } from '../review-insights'

type Plan = Extract<TeacherLesson, { status: 'ready' }>
type Task = NonNullable<Awaited<ReturnType<Plan['steps'][number]['open']>>>
type Note = NonNullable<ReturnType<TeacherJournal['begin']>>
type Result = TeacherFact['result']
type Outcome = 'independent' | 'guided' | 'practice' | 'later' | 'skipped'
type Mark =
  'right' | 'wrong' | 'typo' | 'revealed' | 'corrected' | 'skipped' | 'disputed'
type Loader = (
  cards: readonly TeacherCard[],
  current: () => TeacherRequest | undefined
) => Promise<TeacherLesson>

export class TeacherSession {
  private listeners = new Set<() => void>()
  private version = 0
  private epoch = 0
  private note?: Note
  private pending: { result: Result; attempt: number }[] = []
  private outcomes: Outcome[] = []
  private plan?: Plan
  phase:
    | 'loading'
    | 'setup'
    | 'unavailable'
    | 'empty'
    | 'answer'
    | 'feedback'
    | 'done' = 'loading'
  task?: Task
  busy = false
  hinted = false
  retry = false
  input = ''
  mark?: Mark
  get step() {
    return this.plan?.steps[this.outcomes.length]
  }
  get error() {
    return this.pending.length > 0
  }
  get total() {
    return this.plan?.steps.length ?? 0
  }
  get seconds() {
    return this.plan?.seconds ?? 0
  }
  get index() {
    return this.outcomes.length
  }
  get choices() {
    return (
      this.task?.front.choices ??
      (this.hinted ? this.task?.hint().choices : undefined)
    )
  }
  count(outcome: Outcome) {
    return this.outcomes.filter(o => o === outcome).length
  }
  constructor(
    readonly request: TeacherRequest,
    private cards: readonly TeacherCard[],
    private loader: Loader,
    private journal?: TeacherJournal
  ) {}
  updateCards(cards: readonly TeacherCard[]) {
    this.cards = cards
  }
  private revisit = new Set<string>()
  get later() {
    return [...this.revisit]
  }
  get solution() {
    if (
      !this.task ||
      this.phase !== 'feedback' ||
      this.mark === 'skipped' ||
      this.mark === 'disputed'
    )
      return ''
    const { prompt } = this.task.front
    return this.task
      .reveal()
      .answers.map(a =>
        prompt === '___'
          ? a.join(' ')
          : a.reduce((line, v) => line.replace('___', v), prompt)
      )
      .join(' / ')
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  snapshot = () => this.version
  private emit() {
    this.version++
    for (const fn of this.listeners) fn()
  }
  dispose = () => {
    this.epoch++
  }
  private valid(epoch: number) {
    return (
      epoch === this.epoch && this.request.day === toLocalDateKey(new Date())
    )
  }
  private async run(work: (epoch: number) => Promise<void>) {
    if (this.busy) return
    const epoch = this.epoch
    this.busy = true
    this.emit()
    try {
      if (!this.valid(epoch)) this.phase = 'unavailable'
      else await work(epoch)
    } catch {
      if (this.epoch === epoch) this.phase = 'unavailable'
    } finally {
      if (this.epoch === epoch) {
        this.busy = false
        this.emit()
      }
    }
  }
  prepare = () => {
    this.epoch++
    this.busy = false
    this.phase = 'loading'
    this.plan = undefined
    this.outcomes = []
    this.revisit.clear()
    this.clear()
    return this.run(async epoch => {
      const plan = await this.loader(this.cards, () =>
        this.valid(epoch) ? this.request : undefined
      )
      if (!this.valid(epoch) || plan.status === 'unavailable')
        this.phase = 'unavailable'
      else if (plan.status === 'empty') this.phase = 'empty'
      else {
        this.plan = plan
        this.phase = 'setup'
      }
    })
  }
  private clear() {
    this.input = ''
    this.hinted = this.retry = false
    this.mark = undefined
    this.pending = []
    this.task = undefined
    this.note = undefined
  }
  private async open(epoch: number) {
    this.clear()
    if (!this.step) {
      this.phase = 'done'
      return
    }
    const task = await this.step.open(this.cards)
    if (!task || !this.valid(epoch)) {
      this.phase = 'unavailable'
      return
    }
    this.task = task
    this.note = this.journal?.begin(task.target(), task.spec)
    if (!this.note) {
      this.phase = 'unavailable'
      return
    }
    this.phase = 'answer'
  }
  start = () =>
    this.run(async e => {
      if (this.phase === 'setup') await this.open(e)
    })
  type = (value: string) => {
    if (this.busy || this.phase !== 'answer' || this.error || this.choices)
      return
    this.input = value
    this.emit()
  }

  private async save(result: Result, attempt = 1) {
    this.pending.push({ result, attempt })
    await this.flush()
  }
  private async flush() {
    while (this.pending.length) {
      const event = this.pending[0]
      if (!(await this.note?.(event.result, event.attempt))) return
      this.pending.shift()
    }
  }
  resend = () => this.run(() => this.flush())
  hint = () =>
    this.run(async () => {
      if (
        this.phase !== 'answer' ||
        this.error ||
        this.retry ||
        this.hinted ||
        this.choices
      )
        return
      this.hinted = true
      await this.save('hint')
    })
  answer = (value?: string) =>
    this.run(async () => {
      if (!this.task || this.phase !== 'answer' || this.error) return
      const submitted = (value ?? this.input).trim()
      if (!submitted || (this.choices && !this.choices.includes(submitted)))
        return
      this.input = submitted
      const { answers } = this.task.reveal()
      const exact = answers.some(
        parts => !checkSpelling(submitted, parts.join(' '))
      )
      const typo =
        !exact &&
        answers.some(parts => orthographicVariant(submitted, parts.join(' ')))
      this.mark = exact
        ? this.retry
          ? 'corrected'
          : 'right'
        : typo
          ? 'typo'
          : 'wrong'
      this.phase = 'feedback'
      const result = this.hinted
        ? exact
          ? 'helped'
          : 'hinted_miss'
        : this.mark
      // Keep the actual answer outcome as well as today's prior exposure.
      if (!this.retry && this.step?.fresh && !this.hinted)
        this.pending.push({ result: 'seen', attempt: 1 })
      await this.save(this.retry ? this.mark : result, this.retry ? 2 : 1)
    })
  explain = (mark: 'revealed' | 'skipped' | 'disputed') =>
    this.run(async () => {
      if (
        this.error ||
        this.retry ||
        this.phase !== (mark === 'disputed' ? 'feedback' : 'answer')
      )
        return
      if (this.mark === 'disputed' || this.mark === 'skipped') return
      this.phase = 'feedback'
      this.mark = mark
      await this.save(mark)
    })
  repeat = () => {
    if (
      this.busy ||
      this.phase !== 'feedback' ||
      this.retry ||
      this.error ||
      !this.needsWork
    )
      return
    this.retry = true
    this.input = ''
    this.hinted = false
    this.phase = 'answer'
    this.emit()
  }
  get needsWork() {
    return (
      this.mark === 'wrong' || this.mark === 'typo' || this.mark === 'revealed'
    )
  }
  private outcome(): Outcome {
    if (this.mark === 'skipped' || this.mark === 'disputed') return 'skipped'
    if (this.needsWork || this.retry) return 'later'
    if (this.hinted || this.task?.front.choices) return 'guided'
    return this.step?.fresh ? 'practice' : 'independent'
  }
  next = () =>
    this.run(async e => {
      if (this.error) return
      if (this.phase === 'answer' && this.retry) this.phase = 'feedback'
      if (this.phase !== 'feedback') return
      const result = this.outcome()
      if (result === 'later') this.revisit.add(this.solution)
      this.outcomes.push(result)
      await this.open(e)
    })
}
