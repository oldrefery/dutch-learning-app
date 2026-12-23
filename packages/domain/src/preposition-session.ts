import { eligibleQuestion, practiceThemes } from './scope-material'
import { materialVersion, scopeKey } from './learning-scope'
import { serialize, type Storage } from './practice-storage'
import {
  selectPrepositionDeck,
  type PrepositionMaterial,
  type PrepositionQuestion,
} from './preposition-practice'
import {
  importPrepositionHistory,
  newPrepositionPractice,
  openPrepositionQuestion,
  showPrepositionHint,
  submitPrepositionAnswer,
  type PrepositionPracticeState,
} from './preposition-progress'
import type { PrepositionTheme } from './preposition-catalog'
import { toLocalDateKey } from './review-insights'

import {
  exchangeWithDeadline,
  visitObservation,
  sessionObservation,
  recallObservation,
  type PrepositionExchange,
  type PracticeObservation,
} from './preposition-sync'

interface Run {
  scope?: string
  id: string
  questions: PrepositionQuestion[]
  index: number
  // Only runs opened by the instrumented client belong to the new cohort.
  observation?: PracticeObservation
  recall?: PracticeObservation
}
interface Lesson {
  progress: PrepositionPracticeState
  uploadId?: string
  pending?: Record<string, PracticeObservation>
  visit?: PracticeObservation
  run?: Run
}
interface Snapshot {
  lesson?: Lesson
  busy: boolean
  offline?: boolean
  unsavedAnswer?: boolean
  error?: 'read' | 'write' | 'changed'
}
export const prepositionSessionKey = (userId: string) =>
  'woordenaar:preposition-session:v2:' + userId
const questionAttemptId = (run: Run) => run.id + '/' + run.index

export class PrepositionSession {
  private snapshot: Snapshot = { busy: true }
  private listeners = new Set<() => void>()
  private stored: string | null = null
  private retrySave?: Lesson
  private readonly key: string
  private syncing?: Promise<void>
  private initialPull?: Promise<void>
  private dirty = false
  constructor(
    private userId: string,
    private material: PrepositionMaterial,
    private storage: Storage,
    private legacyKey: string,
    private makeId: () => string,
    private exchange?: PrepositionExchange,
    private onResult?: (
      goalId: string,
      result: PrepositionPracticeState['completed'][string]['result']
    ) => void
  ) {
    this.key = prepositionSessionKey(userId)
  }
  get themes() {
    return practiceThemes(this.material)
  }
  private get stamp() {
    const scope = this.material.scope
    return scope
      ? [materialVersion, this.material.revision, scopeKey(scope)].join('/')
      : undefined
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  getSnapshot = () => this.snapshot
  private update(value: Snapshot) {
    this.snapshot = value
    for (const notify of this.listeners) notify()
  }
  load = async () => {
    this.update({ busy: true })
    try {
      await serialize(this.key, async () => {
        const value = await this.storage.read(this.key)
        let lesson: Lesson
        if (value !== null) {
          lesson = JSON.parse(value)
          const { progress, run } = lesson
          if (
            progress?.version !== 2 ||
            !progress.goals ||
            !progress.completed ||
            (run &&
              (!Array.isArray(run.questions) ||
                !Number.isInteger(run.index) ||
                run.index < 0 ||
                run.index > run.questions.length ||
                !run.questions.length ||
                (run.index < run.questions.length &&
                  progress.active?.id !== questionAttemptId(run))))
          )
            throw new Error('Invalid lesson')
          if (
            run &&
            this.stamp &&
            (run.scope !== this.stamp ||
              !run.questions.every(q => eligibleQuestion(this.material, q)) ||
              (progress.active &&
                JSON.stringify(progress.active.question) !==
                  JSON.stringify(run.questions[run.index])))
          ) {
            // Preserve attempts, hints already submitted, seen contexts and pending telemetry.
            lesson = {
              ...lesson,
              run: undefined,
              progress: { ...progress, active: undefined },
            }
          }
        } else {
          const legacy = await this.storage.read(this.legacyKey)
          lesson = {
            progress: importPrepositionHistory(
              newPrepositionPractice(),
              legacy ? JSON.parse(legacy) : {},
              this.material.legacyWords
            ),
          }
        }
        this.stored = value
        this.update({ lesson, busy: false })
      })
      if (this.exchange) {
        this.initialPull = this.observeVisitAndSync()
        await this.initialPull
      }
    } catch {
      this.update({ busy: false, error: 'read' })
    }
  }
  async observeVisitAndSync() {
    const lesson = this.available()
    if (!lesson || !this.exchange) return
    const event = visitObservation(
      Object.keys(this.material.personal).length > 0
    )
    if (
      lesson.visit?.day !== event.day ||
      (!lesson.visit.personal && event.personal)
    ) {
      // Preserve the first opening time when personal material appears later today.
      if (lesson.visit?.day === event.day) event.opened = lesson.visit.opened
      await this.save(
        this.observe(
          { ...lesson, visit: event, uploadId: this.makeId() },
          event
        ),
        'visit'
      )
    }
    await this.sync()
  }
  private observe(lesson: Lesson, event?: PracticeObservation): Lesson {
    return event
      ? { ...lesson, pending: { ...lesson.pending, [event.id]: event } }
      : lesson
  }
  sync = (): Promise<void> => {
    if (!this.exchange || !this.available()) return Promise.resolve()
    if (this.syncing) {
      this.dirty = true
      return this.syncing
    }
    this.syncing = this.drain().finally(() => {
      this.syncing = undefined
    })
    return this.syncing
  }
  private async drain() {
    do {
      this.dirty = false
      const lesson = this.available()
      if (!lesson || !this.exchange) return
      const batch = Object.values(lesson.pending ?? {}).slice(0, 64)
      try {
        const goals = await exchangeWithDeadline(
          this.exchange,
          this.userId,
          lesson.progress.goals,
          batch
        )
        // A newer local action owns the current state and will enqueue another flush.
        if (lesson !== this.available()) continue
        const pending = { ...lesson.pending }
        for (const e of batch) delete pending[e.id]
        // A running deck stays stable. A new deck uses the canonical server history.
        const merged = {
          ...lesson,
          pending,
          uploadId: Object.keys(pending).length ? lesson.uploadId : undefined,
          progress: lesson.run
            ? lesson.progress
            : { ...lesson.progress, goals },
        }
        if (JSON.stringify(merged) !== this.stored)
          await this.save(merged, 'sync')
        else if (this.snapshot.offline)
          this.update({ ...this.snapshot, offline: false })
        if (Object.keys(pending).length && !this.snapshot.error)
          this.dirty = true
      } catch {
        if (this.snapshot.lesson)
          this.update({ ...this.snapshot, offline: true })
        // A retry or a newer local save may have arrived while this request
        // was in flight. Drain that request once, even if the old one failed.
      }
    } while (this.dirty)
  }

  private async save(
    lesson: Lesson,
    source: 'action' | 'visit' | 'sync' = 'action'
  ) {
    const send = source === 'action'
    if (send && this.exchange) lesson = { ...lesson, uploadId: this.makeId() }
    const previous = this.snapshot.lesson?.progress.active
    this.retrySave = lesson
    this.update({ ...this.snapshot, busy: true })
    try {
      const commit = async () => {
        if ((await this.storage.read(this.key)) !== this.stored) {
          this.retrySave = undefined
          this.update({
            lesson: this.snapshot.lesson,
            busy: false,
            error: 'changed',
          })
          return
        }
        const value = JSON.stringify(lesson)
        await this.storage.write(this.key, value)
        this.stored = value
        this.retrySave = undefined
        this.update({
          lesson,
          busy: false,
          offline: source !== 'sync' && this.snapshot.offline,
        })
      }
      await serialize(this.key, () =>
        this.storage.exclusive
          ? this.storage.exclusive(this.key, commit)
          : commit()
      )
      if (send && !this.snapshot.error) {
        const active = lesson.progress.active
        if (active?.result && previous?.id === active.id && !previous.result)
          this.onResult?.(active.question.goalId, active.result)
        void this.sync()
      }
    } catch {
      const active = lesson.progress.active
      this.update({
        ...this.snapshot,
        busy: false,
        error: 'write',
        unsavedAnswer: Boolean(
          active?.result && previous?.id === active.id && !previous.result
        ),
      })
    }
  }
  retry = () => {
    if (this.snapshot.busy || !this.snapshot.error) return
    return this.retrySave ? this.save(this.retrySave) : this.load()
  }
  private available() {
    return this.snapshot.busy || this.snapshot.error
      ? undefined
      : this.snapshot.lesson
  }
  start = async (theme?: PrepositionTheme) => {
    if (this.initialPull) await this.initialPull
    if (this.syncing) await this.syncing
    const lesson = this.available()
    if (!lesson || lesson.run) return
    const { questions } = selectPrepositionDeck(
      this.material,
      lesson.progress,
      toLocalDateKey(new Date()),
      theme
    )
    if (!questions.length) return
    const run: Run = {
      id: this.makeId(),
      questions,
      index: 0,
      scope: this.stamp,
    }
    if (this.exchange) run.observation = sessionObservation(run.id, questions)
    return this.openQuestion(this.observe(lesson, run.observation), run)
  }

  private openQuestion(lesson: Lesson, run: Run) {
    const question = run.questions[run.index]
    const observed = run.observation && question
    const now = observed ? new Date() : undefined
    run.recall =
      observed && question.mode === 'recall'
        ? recallObservation(questionAttemptId(run), question, now)
        : undefined
    const progress = question
      ? openPrepositionQuestion(
          lesson.progress,
          question,
          questionAttemptId(run),
          now?.toISOString()
        )
      : lesson.progress
    return this.save(this.observe({ ...lesson, run, progress }, run.recall))
  }
  private changeAnswer(
    transform: (
      progress: PrepositionPracticeState,
      id: string
    ) => PrepositionPracticeState
  ) {
    const lesson = this.available()
    if (!lesson?.run || lesson.run.index >= lesson.run.questions.length) return
    const progress = transform(lesson.progress, questionAttemptId(lesson.run))
    if (progress === lesson.progress) return
    const run = { ...lesson.run }
    let updated: Lesson = { ...lesson, run, progress }
    if (run.recall && progress.active) {
      run.recall = {
        ...run.recall,
        hinted: progress.active.hinted,
        hintedDay:
          run.recall.hintedDay ??
          (progress.active.hinted ? toLocalDateKey(new Date()) : undefined),
        answeredDay: progress.active.result?.day,
        correct: progress.active.result?.correct,
      }
      updated = this.observe(updated, run.recall)
    }
    // The final answer completes the lesson even if the results screen is never opened.
    if (
      run.observation &&
      run.index + 1 === run.questions.length &&
      progress.active?.result
    ) {
      run.observation = {
        ...run.observation,
        finished: true,
        finishedDay: progress.active.result.day,
      }
      return this.save(this.observe(updated, run.observation))
    }
    return this.save(updated)
  }
  hint = () => this.changeAnswer(showPrepositionHint)
  answer = (text: string) =>
    this.changeAnswer((p, id) =>
      submitPrepositionAnswer(p, id, text, toLocalDateKey(new Date()))
    )
  next = () => {
    const lesson = this.available()
    if (
      !lesson?.run ||
      !lesson.progress.active?.result ||
      lesson.run.index >= lesson.run.questions.length
    )
      return
    return this.openQuestion(lesson, {
      ...lesson.run,
      index: lesson.run.index + 1,
    })
  }
  finish = () => {
    const lesson = this.available()
    if (lesson?.run && lesson.run.index === lesson.run.questions.length)
      return this.save({
        ...lesson,
        run: undefined,
        progress: { ...lesson.progress, active: undefined },
      })
  }
}

export function prepositionResults(lesson: Lesson) {
  const run = lesson.run!
  const results = run.questions.map(
    (_, i) => lesson.progress.completed[run.id + '/' + i]?.result
  )
  return {
    correct: results.filter(r => r?.correct).length,
    total: results.length,
    typed: results.filter(r => r?.method === 'typed' && r.correct).length,
    typedTotal: results.filter(r => r?.method === 'typed').length,
    hintedCorrect: results.filter(r => r?.method === 'hint' && r.correct)
      .length,
    hinted: results.filter(r => r?.method === 'hint').length,
  }
}

// Reconnect can happen after leaving Practice. A delivery receipt lives outside
// the lesson so a background upload can never overwrite a mounted screen.
const backgroundUploads = new Map<string, Promise<void>>()
export function flushSavedPrepositions(
  owner: string,
  storage: Pick<Storage, 'read' | 'write'>,
  exchange: PrepositionExchange
) {
  const key = prepositionSessionKey(owner)
  const current = backgroundUploads.get(key)
  if (current) return current
  const work = async () => {
    const raw = await storage.read(key)
    if (!raw) return
    const lesson: Lesson = JSON.parse(raw)
    if (
      !lesson.uploadId ||
      lesson.uploadId === (await storage.read(key + ':delivered'))
    )
      return
    const events = Object.values(lesson.pending ?? {})
    // A changed familiar context can have no corresponding analytics event.
    for (let i = 0; i < Math.max(1, events.length); i += 64) {
      await exchangeWithDeadline(
        exchange,
        owner,
        lesson.progress.goals,
        events.slice(i, i + 64)
      )
    }
    await storage.write(key + ':delivered', lesson.uploadId)
  }
  const promise = work()
    .catch(() => {})
    .finally(() => {
      backgroundUploads.delete(key)
    })
  backgroundUploads.set(key, promise)
  return promise
}
