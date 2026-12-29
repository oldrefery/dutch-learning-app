import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { vocabularyPracticeStorageKey } from '@/services/vocabularyPracticeMetrics'
import { prepositionSessionKey, toLocalDateKey } from '@woordenaar/domain'
import { supabase } from '@/lib/supabaseClient'
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native'
import { createMockWord } from '@/__tests__/helpers/factories'
import { useApplicationStore } from '@/stores/useApplicationStore'
import VocabularyPracticeScreen from '../vocabulary-practice'

jest.mock('@/utils/network', () => ({
  ...jest.requireActual('@/utils/network'),
  subscribeToNetworkChanges: () => () => {},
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

const SPELLING_BUTTON = 'Practise spelling'
const SINGLE_WORD_BUTTON = 'All words · 1'
const CHECK_ANSWER_BUTTON = 'Check answer'
const RESULTS_BUTTON = 'See results'
const ARTICLES_BUTTON = 'Practise de and het'
const DUTCH_INPUT = 'Your Dutch answer'
const SKILL_KEY = 'woordenaar:skills:v1:'
const BACK_BUTTON = 'Choose another practice'
const PERFECT_SCORE = '1 of 1 correct'
const PERSONAL_BUTTON = 'Practise my expressions · 1'
const PREPOSITIONS_BUTTON = 'Practise prepositions'

test('practises the owned article without changing the saved word', async () => {
  jest.mocked(AsyncStorage.getItem).mockResolvedValue(null)
  const word = createMockWord({
    user_id: 'vocabulary-owner',
    dutch_lemma: 'het huis',
    article: 'het',
    part_of_speech: 'noun',
    repetition_count: 2,
  })
  const other = createMockWord({
    user_id: 'other-owner',
    dutch_lemma: 'bank',
    article: 'de',
    part_of_speech: 'noun',
  })
  const previous = useApplicationStore.getState()
  useApplicationStore.setState({
    currentUserId: word.user_id,
    words: [word, other],
    wordsLoading: false,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    await fireEvent.press(screen.getByRole('button', { name: ARTICLES_BUTTON }))
    expect(await screen.findByText('… huis')).toBeVisible()
    await fireEvent.press(screen.getByRole('button', { name: 'het' }))
    expect(await screen.findByText('Correct. het huis')).toBeVisible()
    await fireEvent.press(screen.getByRole('button', { name: RESULTS_BUTTON }))
    expect(screen.getByText(PERFECT_SCORE)).toBeVisible()
    expect(useApplicationStore.getState().words[0].repetition_count).toBe(2)
  } finally {
    await act(async () => {
      useApplicationStore.setState(previous)
    })
  }
})

test('offers personal prepositions and resumes the same answered question on reopening', async () => {
  const previous = useApplicationStore.getState()
  const word = createMockWord({
    user_id: 'p3-local-owner',
    dutch_lemma: 'wachten',
    part_of_speech: 'verb',
    preposition: 'op',
    examples: [
      {
        nl: 'Ik wacht op mijn vriend.',
        en: 'I am waiting for my friend.',
        ru: 'Я жду друга.',
      },
    ],
  })
  const data = new Map<string, string>()
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => data.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    data.set(key, value)
  })
  useApplicationStore.setState({
    currentUserId: word.user_id,
    words: [word],
    wordsLoading: false,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    const press = async (label: string) =>
      fireEvent.press(await screen.findByRole('button', { name: label }))
    await press(PREPOSITIONS_BUTTON)
    await press(PERSONAL_BUTTON)
    await press('op')
    expect(
      await screen.findByText('Correct. Ik wacht op mijn vriend.')
    ).toBeVisible()
    await press(BACK_BUTTON)
    await press(PREPOSITIONS_BUTTON)
    await press(RESULTS_BUTTON)
    expect(await screen.findByText(PERFECT_SCORE)).toBeVisible()
    expect([...data.keys()].sort()).toEqual([
      prepositionSessionKey(word.user_id),
      SKILL_KEY + word.user_id,
    ])
    expect(JSON.parse(data.get(SKILL_KEY + word.user_id)!).rows).toEqual([
      expect.objectContaining({
        word_id: 'prepositions:wachten-op',
        correct: true,
      }),
    ])
  } finally {
    await act(async () => {
      useApplicationStore.setState(previous)
    })
    jest.mocked(AsyncStorage.getItem).mockReset()
    jest.mocked(AsyncStorage.setItem).mockReset()
  }
})

test('accepts the native keyboard submit text when the last change has not rendered yet', async () => {
  const previous = useApplicationStore.getState()
  const owner = 'weekly-keyboard-owner'
  const word = createMockWord({
    word_id: 'waiting',
    user_id: owner,
    dutch_lemma: 'wachten',
    part_of_speech: 'verb',
    preposition: 'op',
  })
  const day = new Date()
  day.setDate(day.getDate() - 7)
  const first = { correct: true, date: toLocalDateKey(day) }
  const data = new Map([
    [
      vocabularyPracticeStorageKey(owner),
      JSON.stringify({ 'prepositions:waiting:op': { first, latest: first } }),
    ],
  ])
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => data.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    data.set(key, value)
  })
  useApplicationStore.setState({
    currentUserId: owner,
    words: [word],
    wordsLoading: false,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    await fireEvent.press(
      await screen.findByRole('button', { name: PREPOSITIONS_BUTTON })
    )
    await fireEvent.press(
      await screen.findByRole('button', { name: PERSONAL_BUTTON })
    )
    const field = await screen.findByLabelText('Your preposition')
    expect(screen.queryByRole('button', { name: 'op' })).toBeNull()
    await fireEvent(field, 'submitEditing', { nativeEvent: { text: ' OP ' } })
    expect(await screen.findByText('Answered without a hint.')).toBeVisible()
    expect(
      await screen.findByRole('header', {
        name: /Correct.*Answered without a hint/,
      })
    ).toBeVisible()
    await fireEvent.press(screen.getByRole('button', { name: RESULTS_BUTTON }))
    expect(
      await screen.findByText('Without hints · 1 of 1 correct')
    ).toBeVisible()
    expect(screen.queryByText(/With hints/)).toBeNull()
  } finally {
    await act(async () => {
      useApplicationStore.setState(previous)
    })
    jest.mocked(AsyncStorage.getItem).mockReset()
    jest.mocked(AsyncStorage.setItem).mockReset()
  }
})

test('keeps the existing preposition exercise and storage contract on the pilot backend', async () => {
  const priorMode = process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE
  process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE = 'sync'
  const priorUrl = process.env.EXPO_PUBLIC_SUPABASE_URL
  const previous = useApplicationStore.getState()
  const owner = 'offline-pilot-fixture'
  const word = createMockWord({
    word_id: 'waiting',
    user_id: owner,
    dutch_lemma: 'wachten',
    part_of_speech: 'verb',
    preposition: 'op',
    examples: [
      {
        nl: 'Ik wacht op de bus.',
        en: 'I am waiting for the bus.',
        ru: 'Я жду автобус.',
      },
    ],
  })
  process.env.EXPO_PUBLIC_SUPABASE_URL =
    'https://rvxykehwxjxfqckybtdg.supabase.co'
  jest.mocked(AsyncStorage.getItem).mockResolvedValue(null)
  jest.mocked(AsyncStorage.setItem).mockResolvedValue()
  useApplicationStore.setState({
    currentUserId: owner,
    words: [word],
    wordsLoading: false,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    await fireEvent.press(
      await screen.findByRole('button', { name: PREPOSITIONS_BUTTON })
    )
    await fireEvent.press(await screen.findByRole('button', { name: 'op' }))
    expect(
      await screen.findByRole('button', { name: RESULTS_BUTTON })
    ).toBeVisible()
    expect(AsyncStorage.setItem).toHaveBeenCalledWith(
      vocabularyPracticeStorageKey(owner),
      expect.stringContaining('prepositions:waiting:op')
    )
    expect(AsyncStorage.setItem).not.toHaveBeenCalledWith(
      prepositionSessionKey(owner),
      expect.anything()
    )
  } finally {
    if (priorMode === undefined)
      delete process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE
    else process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE = priorMode
    if (priorUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
    else process.env.EXPO_PUBLIC_SUPABASE_URL = priorUrl
    await act(async () => {
      useApplicationStore.setState(previous)
    })
    jest.mocked(AsyncStorage.getItem).mockReset()
    jest.mocked(AsyncStorage.setItem).mockReset()
  }
})

test('sync mode restores a weekly check to the native input and records a typed answer', async () => {
  const oldMode = process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE
  const oldUrl = process.env.EXPO_PUBLIC_SUPABASE_URL
  const previous = useApplicationStore.getState()
  process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE = 'sync'
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://ordinary-qa.example.invalid'
  const owner = 'mobile-connected-qa'
  const day = new Date()
  day.setDate(day.getDate() - 7)
  const data = new Map<string, string>()
  const word = createMockWord({
    user_id: owner,
    word_id: 'w',
    dutch_lemma: 'wachten',
    part_of_speech: 'verb',
    preposition: 'op',
  })
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => data.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    data.set(key, value)
  })
  const rpc = jest.spyOn(supabase, 'rpc').mockImplementation(
    () =>
      ({
        abortSignal: async () => ({
          error: null,
          data: {
            'wachten-op': {
              seen: [],
              first: {
                day: toLocalDateKey(day),
                method: 'choice',
                material: 'personal',
                correct: true,
              },
            },
          },
        }),
      }) as unknown as ReturnType<typeof supabase.rpc>
  )
  useApplicationStore.setState({
    currentUserId: owner,
    words: [word],
    wordsLoading: false,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    await fireEvent.press(
      await screen.findByRole('button', { name: PREPOSITIONS_BUTTON })
    )
    await fireEvent.press(
      await screen.findByRole('button', { name: PERSONAL_BUTTON })
    )
    await fireEvent(
      await screen.findByLabelText('Your preposition'),
      'submitEditing',
      { nativeEvent: { text: 'op' } }
    )
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        'sync_preposition_practice_v3',
        expect.objectContaining({
          p_user_id: owner,
          p_events: expect.arrayContaining([
            expect.objectContaining({
              kind: 'recall',
              hinted: false,
              correct: true,
            }),
          ]),
        })
      )
    )
  } finally {
    rpc.mockRestore()
    jest.mocked(AsyncStorage.getItem).mockReset()
    jest.mocked(AsyncStorage.setItem).mockReset()
    await act(async () => {
      useApplicationStore.setState(previous)
    })
    if (oldMode === undefined)
      delete process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE
    else process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE = oldMode
    if (oldUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
    else process.env.EXPO_PUBLIC_SUPABASE_URL = oldUrl
  }
})

test('retries saving an article after a read and a write failure without double scoring', async () => {
  const previous = useApplicationStore.getState()
  const word = createMockWord({
    user_id: 'practice-retry-owner',
    dutch_lemma: 'huis',
    part_of_speech: 'noun',
    article: 'het',
  })
  const read = jest.mocked(AsyncStorage.getItem)
  const write = jest.mocked(AsyncStorage.setItem)
  read.mockRejectedValueOnce(new Error('read failed')).mockResolvedValue(null)
  write.mockRejectedValueOnce(new Error('write failed')).mockResolvedValue()
  useApplicationStore.setState({
    currentUserId: word.user_id,
    words: [word],
    wordsLoading: false,
  })
  const press = async (name: string) =>
    fireEvent.press(await screen.findByRole('button', { name }))
  try {
    await render(<VocabularyPracticeScreen />)
    await press(ARTICLES_BUTTON)
    await press('Retry loading')
    await press('het')
    expect(await screen.findByText(/answer hasn’t been saved/)).toBeVisible()
    await press('Retry saving')
    expect(await screen.findByText('Correct. het huis')).toBeVisible()
    const attempts = write.mock.calls.filter(
      ([key]) => key === vocabularyPracticeStorageKey(word.user_id)
    )
    expect(attempts).toHaveLength(2)
    expect(attempts[1]).toEqual(attempts[0])
    expect(
      write.mock.calls.filter(([key]) => key === SKILL_KEY + word.user_id)
    ).toHaveLength(1)
    await press(RESULTS_BUTTON)
    expect(
      await screen.findByRole('header', { name: PERFECT_SCORE })
    ).toBeVisible()
  } finally {
    await act(async () => {
      useApplicationStore.setState(previous)
    })
    read.mockReset()
    write.mockReset()
  }
})

test('a matching meaning keeps mobile spelling open until the target is typed', async () => {
  const previous = useApplicationStore.getState()
  const word = createMockWord({
    user_id: 'sleep-owner',
    dutch_lemma: 'pitten',
    article: null,
    part_of_speech: 'verb',
    preposition: null,
    examples: null,
    translations: {
      ru: ['дрыхнуть', 'удалять косточки из'],
      en: ['to sleep', 'to remove seeds from'],
    },
  })
  useApplicationStore.setState({
    currentUserId: word.user_id,
    words: [word],
    wordsLoading: false,
    error: null,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    const press = async (name: string) =>
      fireEvent.press(screen.getByRole('button', { name }))
    await press(SPELLING_BUTTON)
    await press(SINGLE_WORD_BUTTON)
    expect(
      screen.getByText(/дрыхнуть, спать|to sleep, to snooze/)
    ).toBeVisible()
    const field = () => screen.getByLabelText(DUTCH_INPUT)
    await fireEvent.changeText(field(), 'slapen')
    await press(CHECK_ANSWER_BUTTON)
    expect(screen.getByText(/The meaning is right/)).toBeVisible()
    expect(screen.queryByText('pitten')).toBeNull()
    expect(field().props.value).toBe('')
    await fireEvent(field(), 'submitEditing', {
      nativeEvent: { text: 'pitten' },
    })
    expect(screen.getByText('Correct.')).toBeVisible()
    await press(RESULTS_BUTTON)
    expect(screen.getByText(PERFECT_SCORE)).toBeVisible()
    expect(useApplicationStore.getState().words[0]).toEqual(word)
  } finally {
    await act(async () => {
      useApplicationStore.setState(previous)
    })
  }
})

test('spells only the current learner’s words and keeps SRS unchanged after a mistake', async () => {
  const stored = new Map<string, string>()
  const read = jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => stored.get(key) ?? null)
  const write = jest
    .mocked(AsyncStorage.setItem)
    .mockImplementation(async (key, value) => {
      stored.set(key, value)
    })
  const word = createMockWord({
    user_id: 'spelling-owner',
    dutch_lemma: 'taugé',
    article: 'de',
    part_of_speech: 'noun',
    preposition: null,
    translations: { en: ['bean sprouts'] },
    examples: null,
    repetition_count: 4,
  })
  const previous = useApplicationStore.getState()
  useApplicationStore.setState({
    currentUserId: word.user_id,
    words: [
      word,
      {
        ...word,
        user_id: 'someone-else',
        dutch_lemma: 'huis',
        translations: { en: ['house'] },
      },
    ],
    wordsLoading: false,
    error: null,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    const press = async (name: string) =>
      fireEvent.press(screen.getByRole('button', { name }))
    await press(SPELLING_BUTTON)
    await press(SINGLE_WORD_BUTTON)
    expect(screen.queryByText('de taugé')).toBeNull()
    const field = () => screen.getByLabelText(DUTCH_INPUT)
    expect(field().props.autoCorrect).toBe(false)
    await fireEvent.changeText(field(), 'de tauge')
    await press(CHECK_ANSWER_BUTTON)
    expect(screen.getByText('You wrote “e” instead of “é”.')).toBeVisible()
    await press(RESULTS_BUTTON)
    await press('Practise mistakes · 1')
    expect(field().props.value).toBe('')
    await fireEvent(field(), 'submitEditing', {
      nativeEvent: { text: 'de taugé' },
    })
    expect(screen.getByText('Correct.')).toBeVisible()
    await press(RESULTS_BUTTON)
    expect(screen.getByText(PERFECT_SCORE)).toBeVisible()
    expect(useApplicationStore.getState().words[0]).toEqual(word)
    await press('Choose a topic')
    await press(BACK_BUTTON)
    await press(SPELLING_BUTTON)
    await screen.findByRole('button', { name: 'My mistakes · 1' })
    await press('My mistakes · 1')
    expect(screen.getByText('0 of 1 recovered · 0 due')).toBeVisible()
    expect(stored.get('woordenaar:spelling:v1:spelling-owner')).not.toContain(
      'tauge'
    )
    await press('Practise early · 1')
    expect(screen.queryByText('de taugé')).toBeNull()
  } finally {
    read.mockReset()
    write.mockReset()
    await act(async () => {
      useApplicationStore.setState(previous)
    })
  }
})

test('my mistakes mixes all three skills and keeps hints and exact spelling separate from card reviews', async () => {
  const owner = 'mixed-mobile-owner'
  const previous = useApplicationStore.getState()
  const data = new Map<string, string>()
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => data.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    data.set(key, value)
  })
  const word = createMockWord({
    user_id: owner,
    word_id: 'bean',
    dutch_lemma: 'taugé',
    article: 'de',
    part_of_speech: 'noun',
    preposition: null,
    translations: { en: ['bean sprouts'] },
    examples: null,
    repetition_count: 7,
  })
  useApplicationStore.setState({
    currentUserId: owner,
    words: [word],
    wordsLoading: false,
    error: null,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    const press = async (name: string | RegExp) =>
      fireEvent.press(await screen.findByRole('button', { name }))
    await press('My mistakes')
    expect(await screen.findByText(/No mistakes yet/)).toBeVisible()
    await press(BACK_BUTTON)
    await press(ARTICLES_BUTTON)
    await press('het')
    await press(BACK_BUTTON)
    const day = toLocalDateKey(new Date())
    const session = JSON.stringify({
      progress: {
        version: 2,
        goals: {},
        completed: {
          previous: {
            goalId: 'wachten-op',
            result: { day, method: 'typed', correct: false },
          },
        },
      },
    })
    data.set(prepositionSessionKey(owner), session)
    data.set(
      'woordenaar:spelling:v1:' + owner,
      JSON.stringify({
        rows: [{ word_id: 'bean', day, correct: false }],
        pending: [],
      })
    )
    await press('My mistakes')
    await press(/Practise my mistakes · 3/)
    expect(screen.queryByText('de taugé')).toBeNull()
    await press('de')
    await press('Next question')
    expect(screen.queryByRole('button', { name: 'op' })).toBeNull()
    await press('Show choices')
    await press('op')
    expect(screen.getByText('Correct with a hint')).toBeVisible()
    await press('Next question')
    const field = screen.getByLabelText(DUTCH_INPUT)
    expect(field.props.autoCorrect).toBe(false)
    await fireEvent(field, 'submitEditing', {
      nativeEvent: { text: 'de taugé' },
    })
    await press(RESULTS_BUTTON)
    expect(screen.getByText('2 of 3 correct without help')).toBeVisible()
    await press('Practise again · 1')
    expect(screen.getByLabelText(DUTCH_INPUT).props.value).toBe('')
    await press('Show answer')
    await press(RESULTS_BUTTON)
    expect(screen.getByText('0 of 1 correct without help')).toBeVisible()
    await press('Back to my mistakes')
    await press(/Show history/)
    expect(await screen.findByText(/Hints on 1 day/)).toBeVisible()
    expect(data.get(prepositionSessionKey(owner))).toBe(session)
    expect(useApplicationStore.getState().words[0].repetition_count).toBe(7)
  } finally {
    await act(async () => {
      useApplicationStore.setState(previous)
    })
    jest.mocked(AsyncStorage.getItem).mockReset()
    jest.mocked(AsyncStorage.setItem).mockReset()
  }
})

// These fixtures exercise pre-profile sessions and have no profile endpoint.
jest.mock('@/hooks/useLearningProfile', () => ({
  ...jest.requireActual('@/hooks/useLearningProfile'),
  profileEditable: false,
  useLearningProfile: () => ({
    loading: false,
    store: null,
    profile: jest.requireActual('@woordenaar/domain').openScope,
  }),
}))

test.each(['ios', 'android'] as const)(
  'marks only a missing fixed preposition on %s',
  async os => {
    const old = Platform.OS
    const previous = useApplicationStore.getState()
    Platform.OS = os
    const owner = 'fixed-prep-' + os
    const word = createMockWord({
      user_id: owner,
      dutch_lemma: 'zich ontfermen over',
      article: null,
      part_of_speech: 'verb',
      preposition: 'over',
      translations: { en: ['to take care of'] },
      examples: null,
    })
    useApplicationStore.setState({
      currentUserId: owner,
      words: [word],
      wordsLoading: false,
      error: null,
    })
    try {
      await render(<VocabularyPracticeScreen />)
      const press = async (name: string) =>
        fireEvent.press(await screen.findByRole('button', { name }))
      await press(SPELLING_BUTTON)
      await press(SINGLE_WORD_BUTTON)
      expect(screen.queryByText(/\bover\b/i)).toBeNull()
      await fireEvent.changeText(
        screen.getByLabelText(DUTCH_INPUT),
        'zich ontfermen'
      )
      await press(CHECK_ANSWER_BUTTON)
      expect(
        await screen.findByText('Missing preposition “over”.')
      ).toBeVisible()
      expect(screen.getByLabelText('zich ontfermen over')).toBeVisible()
      expect(screen.getByText('over')).toHaveStyle({
        textDecorationLine: 'underline',
      })
    } finally {
      Platform.OS = old
      await act(async () => {
        useApplicationStore.setState(previous)
      })
    }
  }
)
