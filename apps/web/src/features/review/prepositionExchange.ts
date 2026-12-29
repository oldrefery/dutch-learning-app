import {
  teacherPlanner,
  ExerciseCatalog,
  type TeacherWriter,
  TeacherReviewOutbox,
  TeacherJournal,
  TeacherStore,
  MiniHistory,
  PresentHistory,
  PersonalPractice,
  PersonalSessions,
  savedSkillDays,
  prepositionDay,
  type PersonalMaterial,
  PracticeDayHistory,
  SpellingHistory,
  spellingSyncEnabled,
  type SpellingExchange,
  flushSavedPrepositions,
  readPracticeGoals,
  type PrepositionExchange,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
import { webPracticeDelivery } from './prepositionDelivery'
export const exchangePractice: PrepositionExchange = async (
  owner,
  goals,
  events,
  signal
) => {
  const { data, error } = await createClient()
    .rpc('sync_preposition_practice_v3', {
      p_user_id: owner,
      p_goals: goals,
      p_events: events,
    })
    .abortSignal(signal)
  if (error) throw new Error('Could not sync practice')
  return readPracticeGoals(data)
}

const exchangeSpelling: SpellingExchange = async (owner, days, signal) => {
  const { data, error } = await createClient()
    .rpc('sync_spelling_practice_v1', { p_user_id: owner, p_events: days })
    .abortSignal(signal)
  if (error) throw new Error('Could not sync spelling')
  return data
}
const enableSpelling = () =>
  spellingSyncEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)
export const teacherWriter: TeacherWriter = {
  uuid: () => crypto.randomUUID(),
  platform: 'web',
  async invoke(body, signal) {
    const { data, error } = await createClient().functions.invoke<unknown>(
      'sentence-evaluation',
      { body, signal }
    )
    return error ? null : data
  },
}

export function teacherReviews(owner: string, refresh: () => void) {
  if (!enableSpelling()) return
  return new TeacherReviewOutbox(
    owner,
    () => crypto.randomUUID(),
    practiceStorage,
    async (user, command, signal) => {
      const { data, error } = await createClient()
        .rpc('teacher_review_v1', { p_user_id: user, p_command: command })
        .abortSignal(signal)
      return error ? undefined : data
    },
    refresh
  )
}

export function teacherJournal(owner: string) {
  if (!enableSpelling()) return

  const store = new TeacherStore(owner, practiceStorage, {
    async measure(user, stats, signal) {
      await createClient()
        .rpc('teacher_lesson_v1', { p_user_id: user, p_stats: stats })
        .abortSignal(signal)
    },
    async save(user, events, signal) {
      const { data, error } = await createClient()
        .rpc('sync_teacher_memory_v1', { p_user_id: user, p_events: events })
        .abortSignal(signal)
      return !error && data === true
    },
    async read(user, words, day, signal) {
      const { data, error } = await createClient()
        .rpc('teacher_memory_v1', {
          p_user_id: user,
          p_words: words,
          p_day: day,
        })
        .abortSignal(signal)
      return error ? undefined : data
    },
  })
  return new TeacherJournal(
    store,
    'web',
    () => crypto.randomUUID(),
    async value => {
      const bytes = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(value)
      )
      return Array.from(new Uint8Array(bytes), b =>
        b.toString(16).padStart(2, '0')
      ).join('')
    }
  )
}
export function spellingHistory(owner: string) {
  return new SpellingHistory(
    owner,
    practiceStorage,
    enableSpelling() ? exchangeSpelling : undefined,
    'spelling',
    teacherJournal(owner)
  )
}

const exchangeSkills: SpellingExchange = async (owner, days, signal) => {
  const { data, error } = await createClient()
    .rpc('sync_skill_practice_v1', { p_user_id: owner, p_events: days })
    .abortSignal(signal)
  if (error) throw new Error('Could not sync skills')
  return data
}
export function skillHistory(owner: string) {
  return new PracticeDayHistory(
    owner,
    practiceStorage,
    enableSpelling() ? exchangeSkills : undefined,
    'skills'
  )
}

export function recordPreposition(owner: string) {
  const history = skillHistory(owner)
  return (...args: Parameters<typeof prepositionDay>) => {
    void history.recordDays([prepositionDay(...args)])
  }
}

function personalSessions(owner: string) {
  if (!enableSpelling()) return

  return new PersonalSessions(
    owner,
    'web',
    practiceStorage,
    () => crypto.randomUUID(),
    async (user, events, signal) => {
      const { data, error } = await createClient()
        .rpc('sync_personal_practice_v1', { p_user_id: user, p_events: events })
        .abortSignal(signal)
      return !error && data === true
    }
  )
}

export function personalPractice(
  owner: string,
  legacyKey: string,
  material: PersonalMaterial
) {
  return new PersonalPractice(
    material,
    spellingHistory(owner),
    skillHistory(owner),
    () => savedSkillDays(practiceStorage, owner, legacyKey, material),
    personalSessions(owner)
  )
}

export async function readProgression(
  owner: string,
  revision: number,
  day: string,
  signal: AbortSignal,
  claim?: string
) {
  if (!enableSpelling() || !(await miniHistory(owner).sync()) || signal.aborted)
    return null
  const { data, error } = await createClient()
    .rpc('grammar_progress_v1', {
      p_user_id: owner,
      p_day: day,
      p_revision: revision,
      ...(claim ? { p_claim: claim } : {}),
    })
    .abortSignal(signal)
  return error ? null : data
}
export function exerciseCatalog(owner: string, language: 'ru' | 'en') {
  if (!enableSpelling() || process.env.NEXT_PUBLIC_GRAMMAR_BANK === 'off')
    return
  return new ExerciseCatalog(
    owner,
    language,
    practiceStorage,
    async (args, signal) => {
      const { data, error, status } = await createClient()
        .rpc('grammar_catalog_v2', args)
        .abortSignal(signal)
      if (error && status === 0) throw Error('Offline')
      return error ? null : data
    },
    async (request, signal) => {
      const { data, error } = await createClient()
        .rpc('graded_week_v1', {
          p_user_id: owner,
          p_request: JSON.parse(JSON.stringify(request)),
        })
        .abortSignal(signal)
      if (error) throw Error('Weekly practice unavailable')
      return data
    }
  )
}
export async function readGrammar(signal: AbortSignal) {
  if (!enableSpelling()) return []
  const { data, error } = await createClient()
    .rpc('grammar_catalog_v1')
    .abortSignal(signal)
  return error ? [] : data
}

export function miniHistory(owner: string) {
  return new MiniHistory(
    owner,
    practiceStorage,
    async (user, events, signal) => {
      const { data, error } = await createClient()
        .rpc('sync_mini_lessons_v1', { p_user_id: user, p_events: events })
        .abortSignal(signal)
      return !error && data === true
    }
  )
}
export function presentHistory(owner: string) {
  return new PresentHistory(
    owner,
    practiceStorage,
    async (user, events, signal) => {
      const { data, error } = await createClient()
        .rpc('sync_present_practice_v1', { p_user_id: user, p_events: events })
        .abortSignal(signal)
      if (error) throw error
      return data
    }
  )
}
export function flushPractice(owner: string, refresh: () => void = () => {}) {
  void teacherReviews(owner, refresh)?.deliver()
  void teacherJournal(owner)?.store.flush()
  exerciseCatalog(owner, 'ru')?.flush()
  exerciseCatalog(owner, 'en')?.flush()
  if (enableSpelling()) miniHistory(owner).flush()
  if (enableSpelling()) presentHistory(owner).flush()
  void personalSessions(owner)?.flush()
  if (enableSpelling()) void skillHistory(owner).sync(false)
  if (enableSpelling()) void spellingHistory(owner).sync(false)
  if (webPracticeDelivery(owner) === 'sync')
    return flushSavedPrepositions(owner, practiceStorage, exchangePractice)
}

export const practiceStorage = {
  async exclusive(key: string, commit: () => Promise<void>) {
    if (navigator.locks) await navigator.locks.request(key, commit)
    else await commit()
  },
  read: async (key: string) => localStorage.getItem(key),
  write: async (key: string, value: string) => localStorage.setItem(key, value),
}

export const loadTeacherLesson = teacherPlanner({
  exerciseCatalog,
  teacherJournal,
  spellingHistory,
  skillHistory,
  readGrammar,
  readProgression,
})
