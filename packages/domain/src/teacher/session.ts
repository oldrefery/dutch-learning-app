import { matchesGap } from '../sentence-check'
import type { TeacherCard, TeacherLesson, TeacherRequest } from './lesson'
import {
  TeacherWriting,
  type TeacherWriter,
  type WritingAction,
} from './context'
import { LessonReview, type TeacherReviewOutbox } from './review'
import type { SRSAssessmentType } from '../srs'
import type { LessonMeasures } from './measures'
import type { TeacherJournal } from './practice'
import type { TeacherFact, TeacherSkill } from './facts'
import { meaningRetry } from '../recall-cue'
import { orthographicVariant } from '../spelling-practice'
import { toLocalDateKey } from '../review-insights'

type Plan = Extract<TeacherLesson, { status: 'ready' }>
type Task = NonNullable<Awaited<ReturnType<Plan['steps'][number]['open']>>>
type Note = NonNullable<ReturnType<TeacherJournal['begin']>>
type Result = TeacherFact['result']
type Outcome =
  | 'deferred'
  | 'review'
  | 'independent'
  | 'guided'
  | 'practice'
  | 'later'
  | 'skipped'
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
  private measures?: LessonMeasures
  paused: TeacherSkill[] = []
  pauseFailed = false
  get gentle() {
    return this.plan?.gentle
  }
  get freshCount() {
    return this.plan?.steps.filter(s => s.fresh).length ?? 0
  }
  get mixed() {
    return (this.request.focus ?? 'mixed') === 'mixed'
  }
  changePause = async (change: TeacherSkill | 'reset') => {
    if (
      this.busy ||
      !this.mixed ||
      !['setup', 'empty'].includes(this.phase) ||
      !this.valid(this.epoch)
    )
      return
    const epoch = this.epoch
    this.busy = true
    this.emit()
    try {
      await this.journal?.store.topics(this.request.day, change)
      if (this.epoch === epoch) await this.prepare()
    } catch {
      if (this.epoch === epoch) {
        this.pauseFailed = true
        this.busy = false
        this.emit()
      }
    }
  }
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
  retryMessage = ''
  hinted = false
  retry = false
  input = ''
  mark?: Mark
  writing?: TeacherWriting
  private drafts = new Map<number, TeacherWriting>()
  private resumed?: number
  get deferred() {
    return [...this.drafts.keys()]
  }
  get returning() {
    return this.resumed !== undefined
  }
  get writingCount() {
    return this.plan?.steps.filter(s => s.writing).length ?? 0
  }
  review?: LessonReview
  remaining?: number
  private reviewSlots = new Set<number>()
  get reviewCount() {
    return this.reviewSlots.size
  }
  get firstReview() {
    return this.reviewSlots.has(0)
  }
  get studying() {
    return (
      !this.busy &&
      (this.review
        ? ['question', 'revealed'].includes(this.review.status)
        : this.phase === 'answer' || this.phase === 'feedback')
    )
  }
  get step() {
    return this.plan?.steps[this.index]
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
    return this.resumed ?? this.outcomes.length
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
    private journal?: TeacherJournal,
    private box?: TeacherReviewOutbox,
    private writer?: TeacherWriter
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
  private discard() {
    this.input = ''
    this.writing?.round.dispose()
    this.writing = undefined
    for (const draft of this.drafts.values()) draft.round.dispose()
    this.drafts.clear()
    this.resumed = undefined
  }
  dispose = () => {
    this.discard()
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
        this.measures?.update(
          this.phase,
          this.count('skipped'),
          this.drafts.size
        )
        this.busy = false
        this.emit()
      }
    }
  }
  prepare = () => {
    this.discard()
    this.epoch++
    this.busy = false
    this.phase = 'loading'
    this.plan = undefined
    this.measures = undefined
    this.outcomes = []
    this.reviewSlots.clear()
    this.remaining = undefined
    this.revisit.clear()
    this.clear()
    return this.run(async epoch => {
      const pending = await this.box?.deliver()
      if (!this.valid(epoch)) return
      if (pending?.status === 'pending' || pending?.status === 'storage') {
        this.phase = 'unavailable'
        return
      }
      this.pauseFailed = false
      if (this.mixed && this.journal) {
        try {
          this.paused = await this.journal.store.topics(this.request.day)
        } catch {
          this.pauseFailed = true
        }
      }
      if (!this.valid(epoch)) return
      const request = this.mixed
        ? { ...this.request, paused: this.paused }
        : this.request
      const plan = await this.loader(this.cards, () =>
        this.valid(epoch) ? request : undefined
      )
      if (!this.valid(epoch) || plan.status === 'unavailable')
        this.phase = 'unavailable'
      else if (plan.status === 'empty') this.phase = 'empty'
      else {
        this.plan = plan
        // Reserve only full, unassisted due-card fronts in mixed lessons.
        // Never reinterpret a requested typing, error or grammar exercise.
        if (
          this.box &&
          (this.request.focus ?? 'mixed') === 'mixed' &&
          this.request.support !== 'more'
        ) {
          plan.steps.forEach((s, i) => {
            if (
              this.reviewSlots.size < (this.request.minutes * 2) / 5 &&
              s.reason === 'review' &&
              s.reviewDue &&
              s.skill === 'recall' &&
              s.format === 'typed'
            )
              this.reviewSlots.add(i)
          })
        }
        this.phase = 'setup'
        this.measures = this.journal?.lesson(
          this.request.day,
          this.total,
          this.mixed &&
            !this.request.targets &&
            !this.paused.length &&
            (this.request.support ?? 'auto') === 'auto'
        )
      }
    })
  }
  private clear() {
    this.input = ''
    this.retryMessage = ''
    this.hinted = this.retry = false
    this.mark = undefined
    this.pending = []
    this.task = undefined
    this.note = undefined
    this.review = undefined
    this.writing?.round.dispose()
    this.writing = undefined
  }
  private async open(epoch: number) {
    this.clear()
    if (!this.step) {
      this.phase = 'done'
      return
    }
    const cards = this.cards
    const task = await this.step.open(cards)
    if (epoch !== this.epoch) return
    if (
      !task ||
      !this.valid(epoch) ||
      (cards !== this.cards && !task.current(this.cards))
    ) {
      this.phase = 'unavailable'
      return
    }
    this.task = task
    this.note = this.journal?.begin(task.target(), task.spec, task.project)
    if (!this.note) {
      this.phase = 'unavailable'
      return
    }
    if (this.box && this.reviewSlots.has(this.index)) {
      const card = this.cards.find(
        c =>
          c.word_id === task.target().wordId &&
          c.user_id === this.request.owner &&
          !c.deleted_at
      )
      if (!card || task.front.prompt !== '___' || task.front.choices) {
        this.phase = 'unavailable'
        return
      }
      this.review = new LessonReview(this.box, this.request, card)
      this.phase = 'answer'
      return
    }
    if (task.writing) {
      const scene = task.sentence()
      if (!this.writer || !scene) {
        this.phase = 'unavailable'
        return
      }
      const saved = this.drafts.get(this.index)
      if (saved) {
        saved.round.resume(0)
        this.drafts.delete(this.index)
        if (!saved.view.task) {
          this.outcomes[this.index] = 'skipped'
          this.resumed = undefined
          this.phase = 'done'
          return
        }
      }
      this.writing =
        saved ??
        new TeacherWriting(
          this.request,
          scene,
          task.writing,
          this.measures?.writer(this.writer, this.index) ?? this.writer,
          this.step.fresh
        )
      this.input = this.writing.item.answer
    }
    if (task.project) await this.save('seen')
    if (this.valid(epoch)) this.phase = 'answer'
  }
  private current() {
    if (this.task?.current(this.cards)) return true
    this.phase = 'unavailable'
    return false
  }
  start = () =>
    this.run(async e => {
      if (this.phase === 'setup') await this.open(e)
    })
  revealReview = () =>
    this.run(async () => {
      if (this.review?.status !== 'question' || !this.current()) return
      this.review.reveal()
      this.phase = 'feedback'
      // The learner can leave without grading. Record exposure only, never
      // an exercise answer or a second assessment alongside the Review.
      await this.save('seen')
    })
  skipReview = () =>
    this.run(async () => {
      if (
        !this.review ||
        !['question', 'revealed'].includes(this.review.status)
      )
        return
      this.review.status = 'skipped'
      this.mark = 'skipped'
      this.phase = 'feedback'
    })
  changeGrade = () =>
    this.run(async () => {
      if (this.review?.status === 'saved') this.review.status = 'edit'
      else if (this.review?.status === 'edit') this.review.status = 'saved'
    })
  grade = (assessment?: SRSAssessmentType) =>
    this.run(async epoch => {
      const review = this.review
      if (!review || this.error || this.phase !== 'feedback') return
      // A retry or correction must keep its original event even after sync.
      if (review.status === 'revealed' && !this.current()) return
      await review.grade(assessment)
      if (!this.valid(epoch)) {
        this.phase = 'unavailable'
        return
      }
      if (review.status === 'saved') this.remaining = review.receipt?.remaining
      if (review.status === 'stale') this.remaining = undefined
    })
  type = (value: string) => {
    if (
      this.review ||
      this.busy ||
      this.phase !== 'answer' ||
      this.error ||
      this.choices
    )
      return
    if (this.writing) {
      this.writing.round.edit(value)
      this.input = this.writing.item.answer
    } else {
      this.input = value
      this.retryMessage = ''
    }
    this.emit()
  }

  write = (action: WritingAction) =>
    this.run(async e => {
      const w = this.writing
      if (!w || this.error) return
      if (
        !this.task?.current(this.cards) ||
        (this.task.project && !(await this.task.live())) ||
        !this.valid(e)
      ) {
        this.phase = 'unavailable'
        return
      }
      const events = await w.perform(action)
      if (
        !this.valid(e) ||
        !this.task?.current(this.cards) ||
        (this.task.project && !(await this.task.live()))
      ) {
        this.phase = 'unavailable'
        return
      }
      this.pending.push(...events)
      this.phase = w.item.done ? 'feedback' : 'answer'
      await this.flush()
    })
  defer = () =>
    this.run(async e => {
      const w = this.writing
      if (
        !w ||
        this.error ||
        w.item.attempt ||
        this.returning ||
        w.privateInput
      )
        return
      w.round.later()
      if (!w.item.pendingUntil) return
      this.drafts.set(this.index, w)
      this.writing = undefined
      this.outcomes.push('deferred')
      await this.open(e)
    })
  resume = (index: number) =>
    this.run(async e => {
      if (this.phase !== 'done' || !this.drafts.has(index)) return
      this.resumed = index
      await this.open(e)
    })
  remove = (index: number) =>
    this.run(async () => {
      if (this.phase !== 'done' || !this.drafts.has(index)) return
      this.drafts.get(index)?.round.dispose()
      this.drafts.delete(index)
      this.outcomes[index] = 'skipped'
    })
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
    this.writing
      ? this.write('hint')
      : this.run(async () => {
          if (
            this.review ||
            this.phase !== 'answer' ||
            this.error ||
            this.retry ||
            this.hinted ||
            this.choices
          )
            return
          if (!this.current()) return
          this.hinted = true
          await this.save('hint')
        })
  answer = (value?: string) =>
    this.writing
      ? this.write('check')
      : this.run(async () => {
          if (
            this.review ||
            !this.task ||
            this.phase !== 'answer' ||
            this.error
          )
            return
          const submitted = (value ?? this.input).trim()
          if (!submitted || (this.choices && !this.choices.includes(submitted)))
            return
          if (
            !this.current() ||
            (this.task.project &&
              (!(await this.task.live()) || !this.current()))
          ) {
            this.phase = 'unavailable'
            return
          }
          this.input = submitted
          const prompt = this.task.front.prompt
          const { answers, equivalents } = this.task.reveal()
          if (prompt === '___' && !this.choices) {
            this.retryMessage = meaningRetry(
              answers[0][0],
              submitted,
              equivalents,
              this.request.scope.language
            )
            if (this.retryMessage) {
              this.input = ''
              return
            }
          }
          const exact = answers.some(parts =>
            matchesGap(submitted, prompt, parts)
          )
          const typo =
            !exact &&
            answers.some(parts =>
              orthographicVariant(submitted, parts.join(' '))
            )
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
        this.writing ||
        this.review ||
        this.error ||
        this.retry ||
        this.phase !== (mark === 'disputed' ? 'feedback' : 'answer')
      )
        return
      if (this.mark === 'disputed' || this.mark === 'skipped') return
      this.phase = 'feedback'
      if (mark === 'revealed' && !this.current()) return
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
      if (
        this.review &&
        !['skipped', 'saved', 'stale'].includes(this.review.status)
      )
        return
      if (this.writing) {
        if (!this.writing.item.done) return
        const result = this.writing.outcome()
        if (result === 'later')
          this.revisit.add(this.writing.round.tasks[0].word)
        if (this.returning) {
          this.outcomes[this.index] = result
          this.resumed = undefined
          this.clear()
          this.phase = 'done'
          return
        }
        this.outcomes.push(result)
        await this.open(e)
        return
      }
      const result = this.review
        ? this.review.receipt
          ? 'review'
          : 'skipped'
        : this.outcome()
      if (result === 'later') this.revisit.add(this.solution)
      this.outcomes.push(result)
      await this.open(e)
    })
}
