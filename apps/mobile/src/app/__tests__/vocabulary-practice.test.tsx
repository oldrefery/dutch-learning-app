import AsyncStorage from '@react-native-async-storage/async-storage'
import { vocabularyPracticeStorageKey } from '@/services/vocabularyPracticeMetrics'
import { prepositionSessionKey, toLocalDateKey } from '@woordenaar/domain'
import { supabase } from '@/lib/supabaseClient'
import {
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
  useRouter: () => ({ push: jest.fn(), navigate: jest.fn() }),
  Color: { android: { dynamic: {} }, ios: {} },
  Stack: { Screen: () => null },
}))

jest.mock('@/contexts/AudioContext', () => ({
  useAudio: () => ({ playWord: jest.fn(), stopAudio: jest.fn() }),
}))

const PERSONAL_BUTTON = 'Practise my expressions · 1'
const RESULTS_BUTTON = 'See results'
const PREPOSITIONS_BUTTON = 'Practise prepositions'

test('practises the owned article without changing the saved word', async () => {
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
    await fireEvent.press(
      screen.getByRole('button', { name: 'Practise de and het' })
    )
    expect(await screen.findByText('… huis')).toBeVisible()
    await fireEvent.press(screen.getByRole('button', { name: 'het' }))
    expect(screen.getByText('Correct. het huis')).toBeVisible()
    await fireEvent.press(screen.getByRole('button', { name: RESULTS_BUTTON }))
    expect(screen.getByText('1 of 1 correct')).toBeVisible()
    expect(useApplicationStore.getState().words[0].repetition_count).toBe(2)
  } finally {
    useApplicationStore.setState(previous)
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
    await press('Choose another practice')
    await press(PREPOSITIONS_BUTTON)
    await press(RESULTS_BUTTON)
    expect(await screen.findByText('1 of 1 correct')).toBeVisible()
    expect([...data.keys()]).toEqual([prepositionSessionKey(word.user_id)])
  } finally {
    useApplicationStore.setState(previous)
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
    expect(await screen.findByText(/^Correct\./)).toBeVisible()
  } finally {
    useApplicationStore.setState(previous)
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
    useApplicationStore.setState(previous)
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
        'sync_preposition_practice_v2',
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
    useApplicationStore.setState(previous)
    if (oldMode === undefined)
      delete process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE
    else process.env.EXPO_PUBLIC_PREPOSITION_PRACTICE_MODE = oldMode
    if (oldUrl === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
    else process.env.EXPO_PUBLIC_SUPABASE_URL = oldUrl
  }
})
