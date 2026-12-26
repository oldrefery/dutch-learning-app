import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  fireEvent,
  render,
  screen,
  waitFor,
  act,
} from '@testing-library/react-native'
import { Platform } from 'react-native'
import { supabase } from '@/lib/supabaseClient'
import { createMockWord } from '@/__tests__/helpers/factories'
import { useApplicationStore } from '@/stores/useApplicationStore'
import {
  starterScope,
  grammarCandidates,
  type TeacherFact,
  type TeacherReviewCommand,
  toLocalDateKey,
} from '@woordenaar/domain'
import Teacher from '../teacher'
import { randomUUID } from 'node:crypto'
jest.mock('@/utils/network', () => ({
  ...jest.requireActual('@/utils/network'),
  subscribeToNetworkChanges: () => () => {},
}))
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ bottom: 32, top: 44, left: 0, right: 0 }),
}))
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }),
  Color: { android: { dynamic: {} }, ios: {} },
  Stack: { Screen: () => null },
}))
jest.mock('@/contexts/AudioContext', () => ({
  useAudio: () => ({ playWord: jest.fn(), stopAudio: jest.fn() }),
}))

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
jest.mock('@/components/ReviewFlow/useStudyTime', () => ({
  useStudyTime: () => ({}),
}))

jest.mock('@/services/teacherReviewSync', () => ({
  refreshTeacherReviews: jest.fn(),
}))
test.each([
  ['ios', false],
  ['android', false],
  ['ios', true],
  ['android', true],
  ['ios', 'insights'],
  ['android', 'insights'],
  ['ios', 'writing'],
  ['android', 'writing'],
] as const)(
  'the %s Teacher route keeps one corrected answer, Review=%s',
  async (platform, review) => {
    const original = Platform.OS
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL
    const previous = useApplicationStore.getState()
    const owner = randomUUID(),
      day = toLocalDateKey(new Date()),
      id = randomUUID()
    const events: TeacherFact[] = []
    const sent: TeacherReviewCommand[] = []
    const lessons: Record<string, unknown>[] = []
    const memory = new Map<string, string>()
    jest
      .mocked(AsyncStorage.getItem)
      .mockImplementation(async key => memory.get(key) ?? null)
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
      memory.set(key, value)
    })
    const reviews =
      review === 'insights'
        ? [2, 3].map(n => {
            const at = Date.now() - n * 86400000
            return {
              id: randomUUID(),
              word: id,
              recognized: true,
              at,
              day: toLocalDateKey(new Date(at)),
            }
          })
        : []
    const rpc = jest.fn((name, args) => ({
      abortSignal: async () => {
        if (name === 'teacher_lesson_v1') {
          lessons.push(args.p_stats)
          return { data: true }
        }
        if (name === 'teacher_review_v1') {
          const c = args.p_command
          sent.push(c)
          return {
            data: {
              status: 'saved',
              word: c.word,
              event: c.event,
              assessment: c.assessment,
              revision: c.correction ? 1 : 0,
              next: c.correction ? '2099-01-01' : day,
              remaining: c.correction ? 3 : 4,
            },
          }
        }
        if (name === 'learning_scope_v1')
          return {
            data: {
              owner,
              profile: starterScope,
              revision: 0,
              conflict: false,
            },
          }
        if (name === 'grammar_progress_v1')
          return {
            data: {
              owner,
              day,
              revision: 0,
              version: 1,
              recent: {},
              events: [],
              opened: [],
            },
          }
        if (name === 'grammar_catalog_v1' && review === 'writing')
          return {
            data: grammarCandidates(
              useApplicationStore.getState().words[0]
            ).split(','),
          }
        if (name === 'teacher_memory_v1')
          return {
            data: {
              owner,
              day,
              words: [id],
              events: [...events],
              reviews,
            },
          }
        if (name === 'sync_teacher_memory_v1') {
          events.push(...args.p_events)
          return { data: true }
        }
        if (
          [
            'grammar_catalog_v1',
            'sync_spelling_practice_v1',
            'sync_skill_practice_v1',
          ].includes(name)
        )
          return { data: [] }
        throw Error(name)
      },
    }))
    jest
      .mocked(supabase.rpc)
      .mockImplementation(rpc as unknown as typeof supabase.rpc)
    Platform.OS = platform
    process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://localhost:54321'
    useApplicationStore.setState({
      currentUserId: owner,
      wordsLoading: false,
      collectionsLoading: false,
      words: [
        createMockWord({
          user_id: owner,
          word_id: id,
          collection_id: randomUUID(),
          dutch_lemma: 'wachten',
          part_of_speech: 'verb',
          preposition: 'op',
          article: null,
          is_reflexive: false,
          is_separable: false,
          created_at: '2026-01-01',
          last_reviewed_at: null,
          translations: { ru: ['ждать'], en: ['wait'] },
          ...(review && {
            dutch_lemma: 'kat',
            plural: 'katten',
            is_expression: false,
            part_of_speech: 'noun' as const,
            article: 'de' as const,
            preposition: null,
            translations: { ru: ['кошка'], en: ['cat'] },
            next_review_date: day,
          }),
        }),
      ],
    })
    try {
      await render(<Teacher />)
      const tap = async (s: string) =>
        fireEvent.press(await screen.findByText(s))
      if (review === 'insights') {
        await tap('Узнавание и самостоятельный ответ')
        expect(await screen.findByText('кошка')).toBeVisible()
        expect(screen.queryByText('de kat')).toBeNull()
        await tap('Проверить по памяти')
        await tap('Начать')
        expect(await screen.findByText('кошка')).toBeVisible()
        await fireEvent.changeText(
          await screen.findByLabelText('Ответ по-нидерландски'),
          'de kat'
        )
        await tap('Проверить')
        await tap('Итоги')
        expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
        await tap('Узнавание и самостоятельный ответ')
        expect(
          await screen.findByText(/Вспомнили самостоятельно/)
        ).toBeVisible()
        expect(sent).toHaveLength(0)
        return
      }
      if (review === 'writing') {
        await tap('Другое занятие')
        await tap('Перевод предложений')
        await tap('Начать')
        expect(await screen.findByText('Я вижу эту кошку.')).toBeVisible()
        expect(screen.queryByText('Ik zie de kat.')).toBeNull()
        await fireEvent.changeText(
          await screen.findByLabelText('Ваш ответ на нидерландском'),
          'Mijn kat mailt kat@example.com'
        )
        expect(await screen.findByText(/Ответ не отправлен/)).toBeVisible()
        expect(events).toHaveLength(0)
        await fireEvent.changeText(
          await screen.findByLabelText('Ваш ответ на нидерландском'),
          'Ik zie de kat.'
        )
        await tap('Проверить')
        await tap('Итоги')
        expect(await screen.findByText('Самостоятельно · 1')).toBeVisible()
        await waitFor(() =>
          expect(events[0]).toMatchObject({
            result: 'right',
            format: 'writing',
            platform,
            skill: 'usage',
          })
        )
        expect(sent).toHaveLength(0)
        return
      }
      await tap('Начать')
      if (review) {
        expect(await screen.findByText('кошка')).toBeVisible()
        expect(screen.queryByText('de kat')).toBeNull()
        await tap('Показать ответ')
        expect(await screen.findByText('de kat')).toBeVisible()
        await tap('Ещё раз')
        expect(
          await screen.findByText('Осталось в Review сегодня · 4')
        ).toBeVisible()
        await tap('Изменить оценку')
        await tap('Хорошо')
        await tap('Итоги')
        expect(await screen.findByText('Зачтено в Review · 1')).toBeVisible()
        expect(screen.getByText('Осталось в Review сегодня · 3')).toBeVisible()
        expect(lessons.map(m => [m.platform, m.started, m.finished])).toEqual([
          [platform, false, false],
          [platform, true, false],
          [platform, true, true],
        ])
        expect(new Set(lessons.map(m => m.lesson)).size).toBe(1)
        expect(sent).toHaveLength(2)
        expect(sent[1]).toMatchObject({
          event: sent[0].event,
          revision: 0,
          assessment: 'good',
        })
        expect(events.map(e => e.result)).toEqual(['seen'])
        return
      }
      expect(await screen.findByText('Ik wacht ___ de bus.')).toBeVisible()
      expect(screen.queryByText('op')).toBeNull()
      await tap('Подсказка')
      await tap('van')
      await tap('Попробовать ещё раз')
      await fireEvent.changeText(
        await screen.findByLabelText('Ответ по-нидерландски'),
        'op'
      )
      await tap('Проверить')
      await tap('Итоги')
      expect(await screen.findByText('Вернёмся позже · 1')).toBeVisible()
      expect(screen.getByText('Ik wacht op de bus.')).toBeVisible()
      await waitFor(() =>
        expect(events.map(e => e.result)).toEqual([
          'hint',
          'hinted_miss',
          'corrected',
        ])
      )
      expect(new Set(events.map(e => e.task)).size).toBe(1)
    } finally {
      Platform.OS = original
      if (url === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
      else process.env.EXPO_PUBLIC_SUPABASE_URL = url
      await act(async () => {
        useApplicationStore.setState(previous)
      })
    }
  }
)
