import { serialize, type Storage } from '../practice-storage'
import { createReviewFlow } from '../review-flow'
import {
  beginReviewSubmission,
  revealReviewAnswer,
  getAllowedReviewAssessments,
  settleReviewSubmission,
} from '../review-flow-assessment'
import type { ReviewFlowState } from '../review-flow.types'
import type { SRSAssessmentType as Grade } from '../srs'
import type { TeacherCard, TeacherRequest } from './lesson'
import { calendarDay } from '../preposition-progress'
import { teacherId } from './facts'

export type TeacherReviewCommand = {
  event: string
  word: string
  day: string
  at: string
  ms: number
  assessment: Grade
  due: string
  collection: string | null
  last: string | null
  opened: string
  profile: number
  correction?: string
  revision?: number
}
type Receipt = {
  status: 'saved'
  event: string
  word: string
  assessment: Grade
  revision: number
  next: string
  remaining: number
}
type Result = Receipt | { status: 'stale' | 'pending' | 'storage' }
type Exchange = (
  owner: string,
  command: TeacherReviewCommand,
  signal: AbortSignal
) => Promise<unknown>

const grades: Grade[] = ['again', 'hard', 'good', 'easy']
const fields = new Set([
  'event',
  'word',
  'day',
  'at',
  'ms',
  'assessment',
  'due',
  'collection',
  'last',
  'opened',
  'profile',
  'correction',
  'revision',
])
function instant(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\d[T ]\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|[+-]\d\d:?\d\d)?$/u.test(
      value
    ) &&
    Number.isFinite(Date.parse(value))
  )
}
function date(value: unknown): value is string {
  try {
    return typeof value === 'string' && Number.isInteger(calendarDay(value))
  } catch {
    return false
  }
}
// Validate before both local persistence and network replay. In particular
// never forward a text field from a damaged or incompatible stored command.
function validCommand(c: TeacherReviewCommand) {
  return (
    Object.keys(c).every(k => fields.has(k)) &&
    teacherId(c.event) &&
    teacherId(c.word) &&
    (c.collection === null || teacherId(c.collection)) &&
    (c.last === null || instant(c.last)) &&
    instant(c.at) &&
    instant(c.opened) &&
    date(c.day) &&
    date(c.due) &&
    grades.includes(c.assessment) &&
    Number.isSafeInteger(c.ms) &&
    c.ms >= 0 &&
    c.ms <= 3600000 &&
    Number.isSafeInteger(c.profile) &&
    c.profile >= 0 &&
    ((c.correction === undefined && c.revision === undefined) ||
      (teacherId(c.correction) &&
        Number.isSafeInteger(c.revision) &&
        c.revision! >= 0))
  )
}
function accepted(value: unknown, c: TeacherReviewCommand): Result {
  const expected = c.revision === undefined ? 0 : c.revision + 1
  const r = value as Partial<Receipt> | undefined
  if ((value as { status?: string })?.status === 'stale')
    return { status: 'stale' }
  if (
    r?.status === 'saved' &&
    r.event === c.event &&
    r.word === c.word &&
    grades.includes(r.assessment!) &&
    Number.isSafeInteger(r.revision) &&
    r.revision! >= expected &&
    (r.revision! > expected || r.assessment === c.assessment) &&
    Number.isSafeInteger(r.remaining) &&
    r.remaining! >= 0 &&
    date(r.next)
  )
    return r as Receipt
  return { status: 'pending' }
}

// One durable, owner-specific slot. Do not send a second command over an
// unresolved one, even across tabs or after an unmount. Contains no answers.
export class TeacherReviewOutbox {
  private key: string
  constructor(
    readonly owner: string,
    readonly uuid: () => string,
    private storage: Storage,
    private exchange: Exchange,
    private refresh: () => void
  ) {
    this.key = 'woordenaar:teacher-review:v1:' + owner
  }
  async deliver(command?: TeacherReviewCommand): Promise<Result | undefined> {
    let result: Result | undefined
    let refresh = false
    const work = async () => {
      const raw = await this.storage.read(this.key)
      const previous = JSON.parse(raw ?? 'null') as TeacherReviewCommand | null
      if (previous && command && JSON.stringify(command) !== raw)
        throw Error('Previous review pending')
      const c = previous ?? command
      if (!c) return
      if (!teacherId(this.owner) || !validCommand(c))
        throw Error('Invalid review identity')
      if (!previous) await this.storage.write(this.key, JSON.stringify(c))
      result = { status: 'pending' }
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 9000)
      try {
        const response = accepted(
          await this.exchange(this.owner, c, controller.signal),
          c
        )
        if (response.status === 'pending') return
        refresh = true
        await this.storage.write(this.key, 'null')
        result = response
      } finally {
        clearTimeout(timer)
      }
    }
    try {
      await serialize(this.key, () =>
        this.storage.exclusive ? this.storage.exclusive(this.key, work) : work()
      )
      if (refresh) this.refresh()
      return result
    } catch {
      return result ?? { status: 'storage' }
    }
  }
}

export class LessonReview {
  private flow: ReviewFlowState<null>
  private base?: TeacherReviewCommand
  private pending?: TeacherReviewCommand
  status:
    | 'question'
    | 'revealed'
    | 'saved'
    | 'edit'
    | 'pending'
    | 'storage'
    | 'stale'
    | 'skipped' = 'question'
  receipt?: Receipt
  constructor(
    private box: TeacherReviewOutbox,
    private request: TeacherRequest,
    private card: TeacherCard
  ) {
    if (request.owner !== box.owner || card.user_id !== box.owner)
      throw Error('Invalid owner')
    this.flow = createReviewFlow({
      sessionId: box.uuid(),
      userId: box.owner,
      now: Date.now(),
      questions: [
        {
          id: card.word_id,
          wordId: card.word_id,
          mode: 'dutch-production',
          payload: null,
          options: [],
        },
      ],
    })
  }
  reveal() {
    if (this.status !== 'question') return
    this.flow = revealReviewAnswer(this.flow, this.card.word_id, Date.now())
    if (this.flow.active?.revealed) this.status = 'revealed'
  }
  get choices() {
    if (this.status === 'edit')
      return grades.filter(g => g !== this.receipt?.assessment)
    return this.status === 'revealed'
      ? getAllowedReviewAssessments(this.flow)
      : []
  }
  async grade(assessment?: Grade) {
    if (assessment) {
      if (!this.choices.includes(assessment)) return
      if (this.receipt && this.base) {
        this.pending = {
          ...this.base,
          assessment,
          correction: this.box.uuid(),
          revision: this.receipt.revision,
        }
      } else {
        const event = this.box.uuid()
        const word = this.card.word_id
        const next = beginReviewSubmission(this.flow, word, event, assessment)
        if (next === this.flow || !next.active) return
        this.flow = next
        const { startedAt, answeredAt } = next.active
        this.base = this.pending = {
          event,
          word,
          assessment,
          day: this.request.day,
          at: new Date().toISOString(),
          ms: Math.min(3600000, answeredAt! - startedAt),
          opened: new Date(startedAt).toISOString(),
          collection: this.card.collection_id,
          last: this.card.last_reviewed_at ?? null,
          due: this.card.next_review_date.slice(0, 10),
          profile: this.request.revision,
        }
      }
    }
    if (!this.pending) return
    const response = await this.box.deliver(this.pending)
    if (response?.status === 'saved') {
      this.flow = settleReviewSubmission(
        this.flow,
        this.flow.sessionId,
        this.pending.event,
        { status: 'saved' }
      )
      this.receipt = response
      this.pending = undefined
    }
    this.status = response?.status ?? 'pending'
  }
}
