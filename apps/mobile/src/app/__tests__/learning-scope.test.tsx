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
  changeTopic,
  type LearningScope,
} from '@woordenaar/domain'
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

test.each(['ios', 'android'] as const)(
  'on %s restoring settings does not show the old sentence or copy another owner’s profile',
  async os => {
    const old = Platform.OS
    Platform.OS = os
    const previous = useApplicationStore.getState()
    const owner = 'profile-' + os
    const memory = new Map<string, string>()
    jest
      .mocked(AsyncStorage.getItem)
      .mockImplementation(async key => memory.get(key) ?? null)
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
      memory.set(key, value)
    })
    let profile: LearningScope | null = null
    let revision = 0
    const call = jest.fn((name, args) => {
      if (name !== 'learning_scope_v2') throw Error('Unexpected request')
      if (args.p_profile) {
        profile = args.p_profile
        revision++
      }
      return {
        abortSignal: async () => ({
          data: {
            owner: args.p_user_id,
            revision: args.p_user_id === owner ? revision : 0,
            profile: args.p_user_id === owner ? profile : null,
            conflict: false,
          },
          error: null,
        }),
      }
    })
    jest
      .mocked(supabase.rpc)
      .mockImplementation(call as unknown as typeof supabase.rpc)
    useApplicationStore.setState({
      currentUserId: owner,
      wordsLoading: false,
      words: [
        createMockWord({
          user_id: owner,
          dutch_lemma: 'wachten',
          part_of_speech: 'verb',
          preposition: 'op',
          examples: [
            {
              nl: 'We moesten even wachten op de kelner.',
              en: 'We had to wait.',
            },
          ],
        }),
      ],
    })
    try {
      await render(<VocabularyPracticeScreen />)
      await fireEvent.press(await screen.findByText('Настоящее время'))
      await fireEvent.press(await screen.findByText('op'))
      expect(await screen.findByText('Ik wacht op de bus.')).toBeVisible()
      await fireEvent.press(screen.getByText('Дальше'))
      await fireEvent.changeText(
        await screen.findByLabelText('Впишите форму глагола · hebben'),
        'heb'
      )
      await fireEvent.press(screen.getByText('Проверить'))
      expect(await screen.findByText('Ik heb een kat.')).toBeVisible()
      expect(await screen.findByText(/Верно!/)).toBeVisible()
      await fireEvent.press(screen.getByText('К выбору заданий'))
      const practice = 'Предлоги'
      await fireEvent.press(
        await screen.findByRole('button', { name: practice })
      )
      await fireEvent.press(
        await screen.findByText(/Тренировать свои выражения/)
      )
      expect(await screen.findByText(/Ik wacht … de bus/)).toBeVisible()
      expect(screen.queryByText(/moesten/)).toBeNull()
      await fireEvent.press(screen.getByText('К выбору заданий'))
      await fireEvent.press(await screen.findByText(/Что я уже проходил/))
      for (const [label, step] of [
        ['Последняя завершённая ступень', 'A1.1'],
        ['Сейчас изучаю', 'A1.2'],
      ]) {
        await fireEvent.press(screen.getByText(label + ' · Не указана'))
        await fireEvent.press(screen.getByLabelText(label + ', ' + step))
        await waitFor(() =>
          expect(screen.getByText(label + ' · ' + step)).toBeEnabled()
        )
      }
      const course = { completed: 'A1.1', current: 'A1.2', skills: {} } as const
      expect(profile).toEqual({ ...starterScope, course })
      await fireEvent.press(screen.getByLabelText('Предлоги, Не проходил(а)'))
      await waitFor(() =>
        expect(profile).toEqual(
          changeTopic({ ...starterScope, course }, 'prepositions', 0)
        )
      )
      expect(
        await screen.findByRole('button', { name: practice })
      ).toBeDisabled()
      await act(async () => {
        useApplicationStore.setState({ currentUserId: owner + '-other' })
      })
      expect(
        await screen.findByRole('button', { name: practice })
      ).toBeEnabled()
    } finally {
      Platform.OS = old
      await act(async () => {
        useApplicationStore.setState(previous)
      })
    }
  }
)
