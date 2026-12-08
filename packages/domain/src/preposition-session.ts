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

interface Run {
  id: string
  questions: PrepositionQuestion[]
  index: number
}
interface Lesson {
  progress: PrepositionPracticeState
  run?: Run
}
interface Snapshot {
  lesson?: Lesson
  busy: boolean
  error?: 'read' | 'write' | 'changed'
}
interface Storage {
  exclusive?: (key: string, work: () => Promise<void>) => Promise<void>
  read: (key: string) => Promise<string | null>
  write: (key: string, value: string) => Promise<void>
}
const pending = new Map<string, Promise<void>>()

// Serialize compare-and-save even when the previous screen is unmounting.
async function serialize(key: string, work: () => Promise<void>) {
  const next = (pending.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(work)
  pending.set(key, next)
  try {
    await next
  } finally {
    if (pending.get(key) === next) pending.delete(key)
  }
}
// The December 9 study uses its own backend and the original question/metrics contract.
export const isLegacyPracticePilot = (url: string | undefined) =>
  url?.replace(/\/+$/u, '') === 'https://rvxykehwxjxfqckybtdg.supabase.co'
export const prepositionSessionKey = (userId: string) =>
  'woordenaar:preposition-session:v2:' + userId
const questionAttemptId = (run: Run) => run.id + '/' + run.index

export class PrepositionSession {
  private snapshot: Snapshot = { busy: true }
  private listeners = new Set<() => void>()
  private stored: string | null = null
  private retrySave?: Lesson
  private readonly key: string
  constructor(
    userId: string,
    private material: PrepositionMaterial,
    private storage: Storage,
    private legacyKey: string,
    private makeId: () => string
  ) {
    this.key = prepositionSessionKey(userId)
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
    } catch {
      this.update({ busy: false, error: 'read' })
    }
  }
  private async save(lesson: Lesson) {
    this.retrySave = lesson
    this.update({ ...this.snapshot, busy: true, error: undefined })
    try {
      const commit = async () => {
        if ((await this.storage.read(this.key)) !== this.stored) {
          this.retrySave = undefined
          this.update({ ...this.snapshot, busy: false, error: 'changed' })
          return
        }
        const value = JSON.stringify(lesson)
        await this.storage.write(this.key, value)
        this.stored = value
        this.retrySave = undefined
        this.update({ lesson, busy: false })
      }
      await serialize(this.key, () =>
        this.storage.exclusive
          ? this.storage.exclusive(this.key, commit)
          : commit()
      )
    } catch {
      this.update({ ...this.snapshot, busy: false, error: 'write' })
    }
  }
  retry = () => (this.retrySave ? this.save(this.retrySave) : this.load())
  private available() {
    return this.snapshot.busy || this.snapshot.error
      ? undefined
      : this.snapshot.lesson
  }
  start = (theme?: PrepositionTheme) => {
    const lesson = this.available()
    if (!lesson || lesson.run) return
    const { questions } = selectPrepositionDeck(
      this.material,
      lesson.progress,
      toLocalDateKey(new Date()),
      theme
    )
    if (!questions.length) return
    const run = { id: this.makeId(), questions, index: 0 }
    return this.save({
      run,
      progress: openPrepositionQuestion(
        lesson.progress,
        questions[0],
        questionAttemptId(run)
      ),
    })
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
    if (progress !== lesson.progress) return this.save({ ...lesson, progress })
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
    const run = { ...lesson.run, index: lesson.run.index + 1 }
    const q = run.questions[run.index]
    return this.save({
      run,
      progress: q
        ? openPrepositionQuestion(lesson.progress, q, questionAttemptId(run))
        : lesson.progress,
    })
  }
  finish = () => {
    const lesson = this.available()
    if (lesson?.run && lesson.run.index === lesson.run.questions.length)
      return this.save({ progress: { ...lesson.progress, active: undefined } })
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
    hinted: results.filter(r => r?.method === 'hint').length,
  }
}
