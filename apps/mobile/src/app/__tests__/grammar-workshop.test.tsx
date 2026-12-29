import { LearningProfile, type CatalogExchange } from '@woordenaar/domain'
import {
  catalogReply,
  syncCatalog,
  weekReply,
  id,
  other,
} from '../../../../../packages/domain/test/graded-catalog'
import { PracticeGate } from '@/hooks/useLearningProfile'
import { GrammarWorkshop } from '@/components/ReviewFlow/GrammarWorkshop'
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
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native'
import { useApplicationStore } from '@/stores/useApplicationStore'
import VocabularyPracticeScreen from '../vocabulary-practice'
const testOrigin = 'http://127.0.0.1:54321'
const firstTry = 'Сразу без подсказки'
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
  process.env.EXPO_PUBLIC_SUPABASE_URL = testOrigin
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
    await tap('Грамматика')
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
    expect(
      await screen.findByRole('button', { name: 'Грамматика' })
    ).toBeVisible()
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
        expect(await screen.findByText(firstTry)).toBeVisible()
        expect(screen.queryByText('Разобрали ответ')).toBeNull()
        if (value === 'de kinderen spelen')
          await fireEvent.press(screen.getByText('Дальше'))
      }
    } finally {
      Platform.OS = old
    }
  }
)

test.each([
  ['ios', false],
  ['android', false],
  ['ios', true],
  ['android', true],
] as const)(
  'signed-in catalog exercise on %s, revoke before submission %s',
  async (platform, revoke) => {
    let withdrawn = false
    const old = Platform.OS
    Platform.OS = platform
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL
    process.env.EXPO_PUBLIC_SUPABASE_URL = testOrigin
    const gate = new LearningProfile(
      id,
      { read: async () => null, write: async () => {} },
      async () => ({
        owner: id,
        revision: 1,
        profile: starterScope,
        conflict: false,
      })
    )
    await gate.refresh()
    const sent: Parameters<CatalogExchange>[0][] = []
    const memory = new Map<string, string>()
    jest
      .mocked(AsyncStorage.getItem)
      .mockImplementation(async key => memory.get(key) ?? null)
    jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
      memory.set(key, value)
    })
    const rpc = jest.spyOn(supabase, 'rpc').mockImplementation(
      (name, args) =>
        ({
          abortSignal: async () => {
            if (
              name === 'grammar_catalog_v2' ||
              (name === 'graded_week_v1' && syncCatalog(args))
            ) {
              const a =
                syncCatalog(args) ?? (args as Parameters<CatalogExchange>[0])
              sent.push(a)
              return {
                data:
                  a.p_user_id === id
                    ? {
                        ...catalogReply(a),
                        ...(withdrawn && { active: [], changed: [] }),
                      }
                    : null,
                error: null,
              }
            }
            return {
              data: name === 'grammar_catalog_v1' ? [] : null,
              error: null,
            }
          },
        }) as unknown as ReturnType<typeof supabase.rpc>
    )
    const view = (owner: string) => (
      <PracticeGate.Provider value={gate}>
        <GrammarWorkshop
          scope={starterScope}
          owner={owner}
          back={() => {}}
          library={[]}
        />
      </PracticeGate.Provider>
    )
    try {
      const { rerender } = await render(view(id))
      await fireEvent.press(await screen.findByText('Тематические примеры · 1'))
      await fireEvent.changeText(
        await screen.findByLabelText('Пропуск 1'),
        'ik BEN thuis'
      )
      withdrawn = revoke
      await fireEvent.press(screen.getByText('Проверить'))
      if (revoke) {
        await waitFor(() =>
          expect(screen.queryByLabelText('Пропуск 1')).toBeNull()
        )
        expect(screen.queryByText(firstTry)).toBeNull()
        expect(sent.flatMap(a => a.p_events)).toEqual([
          expect.objectContaining({
            scene: 'home',
            result: 'seen',
            attempt: 0,
          }),
        ])
        return
      }
      expect(await screen.findByText(firstTry)).toBeVisible()
      expect(sent.flatMap(a => a.p_events)).toEqual([
        expect.objectContaining({ scene: 'home', result: 'seen', attempt: 0 }),
        expect.objectContaining({ platform, scene: 'home', result: 'right' }),
      ])
      await rerender(view(other))
      expect(screen.queryByText(firstTry)).toBeNull()
      expect(screen.queryByText('Ik ben thuis.')).toBeNull()
    } finally {
      Platform.OS = old
      rpc.mockRestore()
      jest.mocked(AsyncStorage.getItem).mockReset()
      jest.mocked(AsyncStorage.setItem).mockReset()
      if (url === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
      else process.env.EXPO_PUBLIC_SUPABASE_URL = url
    }
  }
)

test.each(['ios', 'android'] as const)(
  'weekly check by request only on %s',
  async platform => {
    const old = Platform.OS
    Platform.OS = platform
    const url = process.env.EXPO_PUBLIC_SUPABASE_URL
    process.env.EXPO_PUBLIC_SUPABASE_URL = testOrigin
    const gate = new LearningProfile(
      id,
      { read: async () => null, write: async () => {} },
      async () => ({
        owner: id,
        revision: 1,
        profile: starterScope,
        conflict: false,
      })
    )
    await gate.refresh()
    const sent: unknown[] = []
    const rpc = jest.spyOn(supabase, 'rpc').mockImplementation(
      (name, args) =>
        ({
          abortSignal: async () => {
            sent.push(args)
            return { data: weekReply(name, args), error: null }
          },
        }) as unknown as ReturnType<typeof supabase.rpc>
    )
    try {
      await render(
        <PracticeGate.Provider value={gate}>
          <GrammarWorkshop
            scope={starterScope}
            owner={id}
            back={() => {}}
            library={[]}
          />
        </PracticeGate.Provider>
      )
      const button = await screen.findByText(/Неделя спустя/)
      expect(screen.queryByText('Я на рынке.')).toBeNull()
      expect(JSON.stringify(sent)).not.toContain('"claim"')
      await fireEvent.press(button)
      expect(await screen.findByText('Я на рынке.')).toBeVisible()
      await fireEvent.changeText(
        await screen.findByLabelText('Пропуск 1'),
        'ben'
      )
      await fireEvent.press(screen.getByText('Проверить'))
      await waitFor(() =>
        expect(sent).toContainEqual(
          expect.objectContaining({
            p_request: expect.objectContaining({
              op: 'submit',
              result: 'right',
              attempt: 1,
              help: 0,
            }),
          })
        )
      )
      expect(JSON.stringify(sent)).not.toMatch(/markt|\bben\b/)
    } finally {
      rpc.mockRestore()
      Platform.OS = old
      if (url === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
      else process.env.EXPO_PUBLIC_SUPABASE_URL = url
    }
  }
)
