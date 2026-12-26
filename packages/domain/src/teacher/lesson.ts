import { activeGrammar } from '../grammar/bank'
import { published } from '../grammar/release'
import {
  grammarProgress,
  readProgress,
  type GrammarProgress,
} from '../grammar/progression'
import { isScope, scopeKey, materialVersion } from '../learning-scope'
import { calendarDay } from '../preposition-progress'
import { toLocalDateKey } from '../review-insights'
import type { PracticeDay, PracticeDayHistory } from '../spelling-history'
import { teacherId } from './facts'
import type { TeacherJournal } from './practice'
import {
  material,
  type TeacherCard,
  type TeacherRequest,
  type Activity,
  activityCue,
  writingSeconds,
} from './material'
import { rankWindow, select, shortlist } from './selection'

export type { TeacherCard, TeacherRequest } from './material'
export type { TeacherReason } from './selection'

type LessonSource = {
  journal: TeacherJournal
  current: () => TeacherRequest | undefined
  catalog: (signal: AbortSignal) => Promise<unknown>
  history: () => Promise<
    { days: PracticeDay[]; progress?: GrammarProgress } | undefined
  >
}

function requestKey(r?: TeacherRequest) {
  if (
    !r ||
    !isScope(r.scope) ||
    !teacherId(r.owner) ||
    (r.minutes !== 5 && r.minutes !== 10) ||
    ![
      'mixed',
      'mistakes',
      'fresh',
      'grammar',
      'recall',
      'context',
      'translate',
      'compose',
    ].includes(r.focus ?? 'mixed') ||
    !['auto', 'less', 'more'].includes(r.support ?? 'auto') ||
    !Number.isSafeInteger(r.revision) ||
    r.revision < 0 ||
    (r.collection !== undefined && !teacherId(r.collection))
  )
    return
  return JSON.stringify([
    r.owner,
    r.revision,
    r.day,
    scopeKey(r.scope),
    materialVersion,
    r.minutes,
    r.collection,
    r.focus,
    r.support,
    r.localOnly,
    r.targets,
    r.paused,
  ])
}

function exercise(
  activity: Activity,
  language: TeacherRequest['scope']['language']
) {
  const { task, format, skill, writing } = activity
  const { kind, cue, prompt, choices, answers, why } = task
  // Only front is renderable before the first attempt. In particular, never
  // render bank titles, dictionary metadata, unmasked examples or debug IDs.
  return {
    writing,
    front: {
      kind,
      cue,
      prompt: writing ? '___' : prompt,
      ...(format === 'choice' && { choices }),
    },
    spec: {
      source: 'teacher' as const,
      language,
      skill,
      format,
      cue: activityCue(activity),
    },
    hint: () =>
      format !== 'choice' && choices
        ? { choices }
        : { initial: Array.from(answers[0][0])[0] },
    reveal: () => ({ answers, why, grammar: task.grammar }),
  }
}

const unavailable = { status: 'unavailable' } as const
const empty = { status: 'empty' } as const

// Request and cards come from the same owner-scoped snapshot. This planner
// never opens transfer, begins an attempt, advances SRS or credits study time.
export async function planTeacherLesson(
  r: TeacherRequest,
  cards: readonly TeacherCard[],
  source: LessonSource
) {
  try {
    const key = requestKey(r)
    const valid = () =>
      !!key && key === requestKey(source.current()) && key === requestKey(r)
    const { journal } = source
    if (!valid() || journal.store.owner !== r.owner) return unavailable
    calendarDay(r.day)
    if (
      !cards.some(
        w =>
          w.user_id === r.owner &&
          !w.deleted_at &&
          (r.collection === undefined || r.collection === w.collection_id)
      )
    )
      return empty
    const [active, history] = await Promise.all([
      activeGrammar(published.map(e => e.edition).join(','), source.catalog),
      source.history(),
    ])
    if (
      !valid() ||
      !history ||
      (history.progress && history.progress.day !== r.day)
    )
      return unavailable
    const { days, progress } = history
    const grammar = progress && grammarProgress(progress)
    const pool = material(r, cards, active)
    if (
      r.targets &&
      (r.focus !== 'recall' ||
        r.targets.length > 25 ||
        !r.targets.every(teacherId))
    )
      return unavailable
    // Resolve ambiguous translations across the entire collection before narrowing.
    const eligible = r.targets
      ? pool.filter(row => r.targets?.includes(row.q.wordId))
      : pool
    const { rows, pending } = shortlist(r, eligible, days, grammar)
    if (!rows.length || (r.localOnly && r.focus === 'compose')) return empty
    const candidates: Awaited<ReturnType<typeof rankWindow>> = []
    const visits: string[] = []
    const minimum =
      r.focus === 'translate' || r.focus === 'compose'
        ? writingSeconds[r.focus]
        : rows.some(x => x.options.some(a => a.format === 'choice'))
          ? 25
          : 35
    // Two batches cover a typical lesson. Continue past removed or already
    // exposed cards if the first window cannot supply the requested practice.
    let count = 0
    let selection: Awaited<ReturnType<typeof select>>
    do {
      const memories: NonNullable<
        Awaited<ReturnType<TeacherJournal['memories']>>
      > = []
      const window = rows.slice(count, count + 50)
      const batches = await Promise.all(
        [window.slice(0, 25), window.slice(25)]
          .filter(group => group.length)
          .map(group =>
            journal.memories(
              group.map(x => x.q),
              r.day
            )
          )
      )
      for (const batch of batches) {
        if (!batch || !valid()) return unavailable
        memories.push(...batch)
      }
      count += window.length
      candidates.push(
        ...(await rankWindow(r, window, memories, pending, journal, grammar))
      )
      visits.push(
        ...memories.flatMap(m => [
          ...m.recognitionDays,
          ...m.rows.map(v => v.day),
        ])
      )
      selection = select(r, pool, candidates, visits, days, grammar)
    } while (
      count < rows.length &&
      selection.seconds + minimum <= selection.budget
    )
    if (!valid()) return unavailable
    const { picked, seconds, gentle } = selection
    if (!picked.length) return empty
    const steps = picked.map(
      ({ material: x, activity: a, reason, seconds }) => ({
        reason,
        seconds,
        skill: a.skill,
        format: a.format,
        reviewDue: !!x.due,
        writing: a.writing,
        fresh: x.created === r.day,
        async open(currentCards: readonly TeacherCard[]) {
          try {
            if (!valid()) return
            const edition = a.task.grammar?.edition
            const currentActive = edition
              ? await activeGrammar(edition, source.catalog)
              : []
            const row = material(
              r,
              currentCards,
              currentActive,
              x.q.wordId
            ).find(v => v.q.wordId === x.q.wordId)
            if (
              !row ||
              row.collection !== x.collection ||
              row.created !== x.created ||
              row.due !== x.due ||
              JSON.stringify(row.q) !== JSON.stringify(x.q) ||
              !row.options.some(
                o =>
                  o.format === a.format &&
                  o.writing === a.writing &&
                  JSON.stringify(o.task) === JSON.stringify(a.task)
              )
            )
              return
            const [confirmed, refreshed] = await Promise.all([
              journal.memories([row.q], r.day),
              source.history(),
            ])
            if (
              !valid() ||
              !confirmed?.[0] ||
              confirmed[0].seenToday ||
              !refreshed ||
              (refreshed.progress && refreshed.progress.day !== r.day)
            )
              return
            const latest =
              refreshed.progress && grammarProgress(refreshed.progress)
            if (!shortlist(r, [row], refreshed.days, latest).rows.length) return
            return {
              ...exercise(a, r.scope.language),
              target: () => row.q,
              sentence: () => (a.writing ? a.task : undefined),
              current(cards: readonly TeacherCard[]) {
                if (!valid()) return false
                const now = material(r, cards, currentActive, x.q.wordId).find(
                  c => c.q.wordId === x.q.wordId
                )
                return (
                  !!now &&
                  now.collection === row.collection &&
                  JSON.stringify(now.q) === JSON.stringify(row.q) &&
                  now.options.some(
                    o =>
                      o.writing === a.writing &&
                      JSON.stringify(o.task) === JSON.stringify(a.task)
                  )
                )
              },
            }
          } catch {
            return
          }
        },
      })
    )
    return { status: 'ready' as const, steps, seconds, gentle }
  } catch {
    return unavailable
  }
}

export type TeacherLesson = Awaited<ReturnType<typeof planTeacherLesson>>

type Client = {
  teacherJournal: (owner: string) => TeacherJournal | undefined
  spellingHistory: (owner: string) => PracticeDayHistory
  skillHistory: (owner: string) => PracticeDayHistory
  readGrammar: LessonSource['catalog']
  readProgression: (
    owner: string,
    revision: number,
    day: string,
    signal: AbortSignal
  ) => Promise<unknown>
}
export function teacherPlanner(client: Client) {
  return async (
    cards: readonly TeacherCard[],
    current: LessonSource['current']
  ): Promise<TeacherLesson> => {
    const live = () => {
      const r = current()
      return r?.day === toLocalDateKey(new Date()) ? r : undefined
    }
    const r = live()
    if (!r) return unavailable
    const { owner, revision } = r
    const journal = client.teacherJournal(owner)
    if (!journal) return unavailable
    return planTeacherLesson(r, cards, {
      journal,
      current: live,
      catalog: client.readGrammar,
      async history() {
        const spelling = client.spellingHistory(owner)
        const skills = client.skillHistory(owner)
        const [progress] = await Promise.all([
          readProgress({
            owner,
            revision,
            read: (day, signal) =>
              client.readProgression(owner, revision, day, signal),
          }),
          spelling.sync(),
          skills.sync(),
        ])
        if (
          !progress ||
          spelling.getSnapshot().error ||
          skills.getSnapshot().error
        )
          return
        return {
          days: [...spelling.planDays(), ...skills.planDays()],
          progress,
        }
      },
    })
  }
}
