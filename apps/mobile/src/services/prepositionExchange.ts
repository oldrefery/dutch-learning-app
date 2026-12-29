import { Platform } from 'react-native'
import {
  randomUUID,
  digestStringAsync,
  CryptoDigestAlgorithm,
} from 'expo-crypto'
import AsyncStorage from '@react-native-async-storage/async-storage'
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
  prepositionDelivery,
  readPracticeGoals,
  type PrepositionExchange,
} from '@woordenaar/domain'
import { supabase } from '@/lib/supabaseClient'
export const exchangePractice: PrepositionExchange = async (
  owner,
  goals,
  events,
  signal
) => {
  const { data, error } = await supabase
    .rpc('sync_preposition_practice_v3', {
      p_user_id: owner,
      p_goals: goals,
      p_events: events,
    })
    .abortSignal(signal)
  if (error) throw new Error('Could not sync practice')
  return readPracticeGoals(data)
}

export const mobilePracticeDelivery = (owner: string) =>
  prepositionDelivery(
    process.env.EXPO_PUBLIC_SUPABASE_URL,
    process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE,
    owner,
    process.env.EXPO_PUBLIC_PREPOSITION_QA_ACCOUNTS
  )
const exchangeSpelling: SpellingExchange = async (owner, days, signal) => {
  const { data, error } = await supabase
    .rpc('sync_spelling_practice_v1', { p_user_id: owner, p_events: days })
    .abortSignal(signal)
  if (error) throw new Error('Could not sync spelling')
  return data
}
const enableSpelling = () =>
  spellingSyncEnabled(process.env.EXPO_PUBLIC_SUPABASE_URL)
export const teacherWriter: TeacherWriter = {
  uuid: randomUUID,
  platform: Platform.OS === 'ios' ? 'ios' : 'android',
  async invoke(body, signal) {
    const { data, error } = await supabase.functions.invoke<unknown>(
      'sentence-evaluation',
      { body, signal }
    )
    return error ? null : data
  },
}

export function teacherReviews(owner: string) {
  if (!enableSpelling()) return
  return new TeacherReviewOutbox(
    owner,
    randomUUID,
    practiceStorage,
    async (user, command, signal) => {
      const { data, error } = await supabase
        .rpc('teacher_review_v1', { p_user_id: user, p_command: command })
        .abortSignal(signal)
      return error ? undefined : data
    },
    () => {
      void import('./teacherReviewSync')
        .then(m => m.refreshTeacherReviews(owner))
        .catch(() => {})
    }
  )
}

export function teacherJournal(owner: string) {
  if (!enableSpelling()) return
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return
  const store = new TeacherStore(owner, practiceStorage, {
    async measure(user, stats, signal) {
      await supabase
        .rpc('teacher_lesson_v1', { p_user_id: user, p_stats: stats })
        .abortSignal(signal)
    },
    async save(user, events, signal) {
      const { data, error } = await supabase
        .rpc('sync_teacher_memory_v1', { p_user_id: user, p_events: events })
        .abortSignal(signal)
      return !error && data === true
    },
    async read(user, words, day, signal) {
      const { data, error } = await supabase
        .rpc('teacher_memory_v1', {
          p_user_id: user,
          p_words: words,
          p_day: day,
        })
        .abortSignal(signal)
      return error ? undefined : data
    },
  })
  return new TeacherJournal(store, Platform.OS, randomUUID, value =>
    digestStringAsync(CryptoDigestAlgorithm.SHA256, value)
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
  const { data, error } = await supabase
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
  if (Platform.OS !== 'ios' && Platform.OS !== 'android') return
  return new PersonalSessions(
    owner,
    Platform.OS,
    practiceStorage,
    randomUUID,
    async (user, events, signal) => {
      const { data, error } = await supabase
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
  const { data, error } = await supabase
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
  if (!enableSpelling() || process.env.EXPO_PUBLIC_GRAMMAR_BANK === 'off')
    return
  return new ExerciseCatalog(
    owner,
    language,
    practiceStorage,
    async (args, signal) => {
      const { data, error, status } = await supabase
        .rpc('grammar_catalog_v2', args)
        .abortSignal(signal)
      if (error && status === 0) throw Error('Offline')
      return error ? null : data
    },
    async (request, signal) => {
      const { data, error } = await supabase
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
  const { data, error } = await supabase
    .rpc('grammar_catalog_v1')
    .abortSignal(signal)
  return error ? [] : data
}

export function miniHistory(owner: string) {
  return new MiniHistory(
    owner,
    practiceStorage,
    async (user, events, signal) => {
      const { data, error } = await supabase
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
      const { data, error } = await supabase
        .rpc('sync_present_practice_v1', { p_user_id: user, p_events: events })
        .abortSignal(signal)
      if (error) throw error
      return data
    }
  )
}
export function flushPractice(owner: string) {
  void teacherReviews(owner)?.deliver()
  void teacherJournal(owner)?.store.flush()
  exerciseCatalog(owner, 'ru')?.flush()
  exerciseCatalog(owner, 'en')?.flush()
  if (enableSpelling()) miniHistory(owner).flush()
  if (enableSpelling()) presentHistory(owner).flush()
  void personalSessions(owner)?.flush()
  if (enableSpelling()) void skillHistory(owner).sync(false)
  if (enableSpelling()) void spellingHistory(owner).sync(false)
  if (mobilePracticeDelivery(owner) === 'sync')
    return flushSavedPrepositions(owner, practiceStorage, exchangePractice)
}

const practiceStorage = {
  read: (key: string) => AsyncStorage.getItem(key),
  write: (key: string, value: string) => AsyncStorage.setItem(key, value),
}

export const loadTeacherLesson = teacherPlanner({
  exerciseCatalog,
  teacherJournal,
  spellingHistory,
  skillHistory,
  readGrammar,
  readProgression,
})
