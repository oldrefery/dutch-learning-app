import AsyncStorage from '@react-native-async-storage/async-storage'
import { Lesson } from '@/components/ReviewFlow/MiniLesson'
import { Platform } from 'react-native'
import {
  openScope,
  grammarPractice,
  starterScope,
  workshopKeys,
} from '@woordenaar/domain'
import { supabase } from '@/lib/supabaseClient'
import { fireEvent, render, screen } from '@testing-library/react-native'
import { useApplicationStore } from '@/stores/useApplicationStore'
import VocabularyPracticeScreen from '../vocabulary-practice'
jest.mock('@/utils/network', () => ({
  ...jest.requireActual('@/utils/network'),
  subscribeToNetworkChanges: () => () => {},
}))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 36, bottom: 22, left: 0, right: 0 }),
}))
jest.mock('expo-router', () => ({
  useLocalSearchParams: () => ({}),
  useRouter: () => ({}),
  Color: { android: { dynamic: {} }, ios: {} },
  Stack: { Screen: () => null },
}))
test('Grammar from Dutch practice with no cards, closed topics and first try in the shared history', async () => {
  const owner = 'grammar-mobile'
  const url = process.env.EXPO_PUBLIC_SUPABASE_URL
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
  const previous = useApplicationStore.getState()
  const memory = new Map<string, string>()
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => memory.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    memory.set(key, value)
  })
  const rpc = jest.spyOn(supabase, 'rpc').mockImplementation(
    name =>
      ({
        abortSignal: async () => ({
          data:
            name === 'grammar_catalog_v1'
              ? workshopKeys.split(',')
              : name === 'learning_scope_v2'
                ? {
                    owner,
                    profile: starterScope,
                    revision: 1,
                    conflict: false,
                  }
                : false,
          error: null,
        }),
      }) as unknown as ReturnType<typeof supabase.rpc>
  )
  useApplicationStore.setState({
    currentUserId: owner,
    words: [],
    collections: [],
    wordsLoading: false,
  })
  try {
    await render(<VocabularyPracticeScreen />)
    const tap = async (name: string | RegExp) =>
      fireEvent.press(await screen.findByRole('button', { name }))
    await tap('Grammar')
    await tap(/Время и аспект/)
    expect(
      screen.getByRole('button', { name: /Перфект и движение/ })
    ).toBeDisabled()
    await tap(/Формат ·/)
    await tap(/Различить по смыслу/)
    await tap(/Начать · 2/)
    await tap('weet')
    await tap('ken')
    expect(await screen.findByText('Ik ken mijn buurman.')).toBeVisible()
    expect(
      JSON.parse(memory.get('woordenaar:mini:v1:' + owner) ?? '[]').map(
        (v: { result: string }) => v.result
      )
    ).toEqual(['wrong', 'corrected'])
    await tap('К темам')
    await tap(/Формат ·/)
    await tap(/Своё предложение ·/)
    await tap(/Начать · 4/)
    const box = await screen.findByLabelText('Ваш ответ на нидерландском')
    const privateDraft = 'Mijn eigen zin.'
    await fireEvent.changeText(box, privateDraft)
    await tap('Проверить позже')
    for (let i = 0; i < 3; i++) {
      await tap('Пропустить')
      await tap('Дальше')
    }
    await tap('Вернуться к ответу · 1')
    expect(await screen.findByDisplayValue(privateDraft)).toBeVisible()
    await tap('Показать образец')
    await tap('Дальше')
    expect(await screen.findByText(/Разобрали ответ/)).toBeVisible()
    expect(JSON.stringify([...memory.values()])).not.toContain(privateDraft)
    await tap('К темам')
    await tap('К выбору заданий')
    expect(await screen.findByRole('button', { name: 'Grammar' })).toBeVisible()
  } finally {
    rpc.mockRestore()
    useApplicationStore.setState(previous)
    jest.mocked(AsyncStorage.getItem).mockReset()
    jest.mocked(AsyncStorage.setItem).mockReset()
    if (url === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
    else process.env.EXPO_PUBLIC_SUPABASE_URL = url
  }
})

test.each(['ios', 'android'] as const)(
  'full sentences earn first-try credit on %s',
  async platform => {
    const old = Platform.OS
    Platform.OS = platform
    try {
      const id = workshopKeys.split(',')
      const tasks = [
        grammarPractice(openScope, id, [], 'lesson').find(
          g => g.goal === 'children'
        )!.task,
        grammarPractice(openScope, id, [], 'independent').find(
          g => g.goal === 'ending'
        )!.task,
      ]

      await render(
        <Lesson
          owner={'gaps-' + platform}
          word={tasks}
          scope={openScope}
          catalog={id}
          before={async run => run()}
          back={() => {}}
        />
      )
      for (const value of ['de kinderen spelen', 'De kleine hond slaapt.']) {
        await fireEvent.changeText(
          await screen.findByLabelText('Пропуск 1'),
          value
        )
        await fireEvent.press(screen.getByText('Проверить'))
        expect(await screen.findByText('Сразу без подсказки')).toBeVisible()
        expect(screen.queryByText('Разобрали ответ')).toBeNull()
        if (value === 'de kinderen spelen')
          await fireEvent.press(screen.getByText('Дальше'))
      }
    } finally {
      Platform.OS = old
    }
  }
)
