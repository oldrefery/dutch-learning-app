import { Platform } from 'react-native'
import { randomUUID } from 'node:crypto'
import { teacherJournal, loadTeacherLesson } from '../prepositionExchange'
import { supabase } from '@/lib/supabaseClient'
import {
  type TeacherFact,
  type SpellingQuestion,
  starterScope,
  toLocalDateKey,
} from '@woordenaar/domain'

jest.mock('@/lib/supabaseClient', () => ({ supabase: { rpc: jest.fn() } }))
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual('node:crypto').randomUUID(),
  CryptoDigestAlgorithm: { SHA256: 'SHA256' },
  digestStringAsync: async (_algorithm: string, value: string) =>
    jest
      .requireActual('node:crypto')
      .createHash('sha256')
      .update(value)
      .digest('hex'),
}))
jest.mock('@react-native-async-storage/async-storage', () => {
  const values = new Map<string, string>()
  return {
    getItem: async (k: string) => values.get(k) ?? null,
    setItem: async (k: string, v: string) => {
      values.set(k, v)
    },
  }
})
const initial = process.env.EXPO_PUBLIC_SUPABASE_URL
const system = Platform.OS
afterEach(() => {
  if (initial === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
  else process.env.EXPO_PUBLIC_SUPABASE_URL = initial
  Platform.OS = system
  jest.clearAllMocks()
})
test.each(['ios', 'android'] as const)(
  'records %s spelling without the answer and reads a scoped snapshot',
  async platform => {
    Platform.OS = platform
    const owner = randomUUID()
    const q: SpellingQuestion = {
      wordId: randomUUID(),
      answer: 'de kat',
      prompt: 'кошка',
      context: 'Ik zie …',
      topics: ['all'],
      level: null,
    }
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://unrelated.example'
    expect(teacherJournal(owner)).toBeUndefined()
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
    const journal = teacherJournal(owner)!
    const events: TeacherFact[] = []
    const rpc = supabase.rpc as jest.Mock
    rpc.mockImplementation((name: string, p: { p_events: TeacherFact[] }) => ({
      abortSignal: async () => {
        if (name === 'sync_teacher_memory_v1') {
          events.push(...p.p_events)
          return { data: true }
        }
        return {
          data: {
            owner,
            day: toLocalDateKey(new Date()),
            words: [q.wordId],
            reviews: [],
            events,
          },
        }
      },
    }))
    expect(await journal.spelling(q, 'right')).toBe(true)
    const result = await journal.memories([q])
    expect(events).toHaveLength(1)
    expect(events[0]).toMatchObject({
      platform,
      result: 'right',
      skill: 'spelling',
      word: q.wordId,
    })
    expect(JSON.stringify(rpc.mock.calls)).not.toMatch(/кошка|Ik zie|de kat/)
    expect(rpc).toHaveBeenLastCalledWith('teacher_memory_v1', {
      p_user_id: owner,
      p_words: [q.wordId],
      p_day: toLocalDateKey(new Date()),
    })
    expect(result?.[0].rows[0].verdict).toBe('right')
    expect(
      result?.[0].skills.find(s => s.skill === 'recall')?.independentDays
    ).toBe(0)
  }
)

test.each(['ios', 'android'] as const)(
  'plans a scoped lesson on %s and rejects an obsolete profile',
  async platform => {
    Platform.OS = platform
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
    const owner = randomUUID(),
      word = randomUUID(),
      day = toLocalDateKey(new Date())
    const current = () => ({
      owner,
      day,
      scope: starterScope,
      revision: 0,
      minutes: 5 as const,
    })
    const cards = [
      {
        user_id: owner,
        collection_id: null,
        word_id: word,
        dutch_lemma: 'wachten',
        part_of_speech: 'verb',
        article: null,
        preposition: 'op',
        translations: { ru: ['ждать'] },
        created_at: day,
        next_review_date: day,
        examples: null,
      },
    ]
    let valid = true
    const rpc = supabase.rpc as jest.Mock
    rpc.mockImplementation((name: string) => ({
      abortSignal: async () => {
        if (name === 'grammar_progress_v1')
          return {
            data: valid
              ? {
                  owner,
                  day,
                  revision: 0,
                  version: 1,
                  recent: {},
                  events: [],
                  opened: [],
                }
              : null,
          }
        if (name === 'teacher_memory_v1')
          return {
            data: { owner, day, words: [word], events: [], reviews: [] },
          }
        if (
          [
            'grammar_catalog_v1',
            'sync_spelling_practice_v1',
            'sync_skill_practice_v1',
          ].includes(name)
        )
          return { data: [] }
        throw Error('Unexpected request')
      },
    }))

    const plan = await loadTeacherLesson(cards, current)
    if (plan.status !== 'ready') throw Error(plan.status)
    expect(plan.steps).toHaveLength(1)
    const task = await plan.steps[0].open(cards)
    expect(task?.front).toEqual({
      kind: 'prep',
      prompt: 'Ik wacht ___ de bus.',
      cue: 'Я жду автобус.',
    })
    expect(task?.reveal().answers).toEqual([['op']])
    expect(JSON.stringify(rpc.mock.calls)).not.toMatch(
      /ждать|wachten|p_claim|sync_teacher_memory|review_word|gemini/i
    )
    valid = false
    expect(await plan.steps[0].open(cards)).toBeUndefined()
    expect(await loadTeacherLesson(cards, current)).toEqual({
      status: 'unavailable',
    })
  }
)
