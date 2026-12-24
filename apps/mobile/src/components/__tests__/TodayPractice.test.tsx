import { preparePrepositionMaterial } from '@woordenaar/domain'
import { useEffect } from 'react'
import { Platform } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { fireEvent, render } from '@testing-library/react-native'
import { useRouter } from 'expo-router'
import { createMockWord } from '@/__tests__/helpers/factories'
import { reviewCorrectionRecoveryRepository } from '@/db/reviewCorrectionRecoveryRepository'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { ROUTES } from '@/constants/Routes'
import { TodayPractice } from '../TodayPractice'
import { MyMistakes } from '../ReviewFlow/MyMistakes'
import { TextThemed } from '../Themed'
import { dailyAction } from '@/services/dailyAction'
jest.mock('@/utils/network', () => ({
  ...jest.requireActual('@/utils/network'),
  subscribeToNetworkChanges: () => () => {},
}))
jest.mock('@/services/dailyAction', () => ({ dailyAction: jest.fn() }))
const os = Platform.OS
const owner = 'today-owner'
const original = process.env.EXPO_PUBLIC_SUPABASE_URL
Object.assign(jest.requireMock('expo-router'), {
  useFocusEffect: function useFocusEffect(cb: () => void) {
    useEffect(cb, [cb])
  },
})
const props = {
  owner,
  target: 5 as const,
  day: '2026-02-02',
  count: 2,
  due: 6,
  position: 'home' as const,
}
const navigate = jest.fn()
const push = jest.fn()
beforeEach(async () => {
  process.env.EXPO_PUBLIC_SUPABASE_URL = 'https://example.invalid'
  jest.mocked(useRouter).mockReturnValue({ ...useRouter(), navigate, push })
  jest
    .spyOn(reviewCorrectionRecoveryRepository, 'pending')
    .mockResolvedValue([])
  await useSettingsStore.persist.rehydrate()
  useSettingsStore.setState({ lastSelectedReviewMode: 'meaning-recall' })
  const data = new Map<string, string>()
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => data.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    data.set(key, value)
  })
  useApplicationStore.setState({
    currentUserId: owner,
    words: Array.from({ length: 6 }, (_, i) =>
      createMockWord({
        user_id: owner,
        word_id: String(i),
        next_review_date: '2020-01-01',
      })
    ),
    reviewSession: null,
    reviewLoading: false,
    wordsLoading: false,
  })
})
afterEach(() => {
  Platform.OS = os
  if (original === undefined) delete process.env.EXPO_PUBLIC_SUPABASE_URL
  else process.env.EXPO_PUBLIC_SUPABASE_URL = original
  jest.clearAllMocks()
})
describe.each(['ios', 'android'] as const)('daily plan on %s', platform => {
  beforeEach(() => {
    Platform.OS = platform
  })
  test('opens the remaining three cards and never overwrites an open session', async () => {
    const view = await render(<TodayPractice {...props} />)
    await fireEvent.press(await view.findByText(/Continue today/))
    const session = useApplicationStore.getState().reviewSession
    expect(session?.words).toHaveLength(3)
    expect(session?.config).toMatchObject({ scope: 'all-due', todayLimit: 3 })
    expect(navigate).toHaveBeenCalledWith(ROUTES.TABS.REVIEW)
    await fireEvent.press(await view.findByText('Continue review'))
    expect(useApplicationStore.getState().reviewSession).toBe(session)
  })
  test('starts a due mistake with no due cards and suggests a next activity', async () => {
    const id = 'articles:house:het'
    await AsyncStorage.setItem(
      'woordenaar:skills:v1:' + owner,
      JSON.stringify({
        rows: [{ word_id: id, day: '2026-02-01', correct: false }],
        pending: [],
      })
    )
    const page = await render(<TodayPractice {...props} count={0} due={0} />)
    await fireEvent.press(await page.findByText(/Start today/))
    expect(push).toHaveBeenCalledWith({
      pathname: ROUTES.VOCABULARY_PRACTICE,
      params: { today: '1' },
    })
    await page.unmount()
    const task = await render(
      <MyMistakes
        userId={owner}
        storageKey="old"
        material={{
          articles: [
            {
              id,
              prompt: '___ huis',
              options: ['de', 'het'],
              answer: 'het',
              explanation: 'het huis',
            },
          ],
          spelling: [],
        }}
        todayNext={<TextThemed>Next exercise</TextThemed>}
        onBack={jest.fn()}
      />
    )
    await fireEvent.press(await task.findByText('het'))
    await fireEvent.press(await task.findByText('See results'))
    expect(await task.findByText('Next exercise')).toBeTruthy()
    expect(dailyAction).toHaveBeenCalledWith(owner, 'skills_finished')
  })
  test('opens a gentle block with both article buttons even after earlier success', async () => {
    const page = await render(
      <TodayPractice {...props} count={0} quietWeek target={20} />
    )
    expect(await page.findByText(/Ease back in/)).toBeTruthy()
    await fireEvent.press(await page.findByText('I have 5 minutes'))
    expect(push).toHaveBeenCalledWith({
      pathname: ROUTES.VOCABULARY_PRACTICE,
      params: { adaptive: '1' },
    })
    await page.unmount()
    const id = 'articles:book:het'
    const onBack = jest.fn()
    await AsyncStorage.setItem(
      'woordenaar:skills:v1:' + owner,
      JSON.stringify({
        rows: [{ word_id: id, day: '2020-02-01', correct: true }],
        pending: [],
      })
    )
    const task = await render(
      <MyMistakes
        adaptive
        userId={owner}
        storageKey="old"
        material={{
          articles: [
            {
              id,
              prompt: '___ boek',
              options: ['de', 'het'],
              answer: 'het',
              explanation: 'het boek',
            },
          ],
          spelling: [],
        }}
        onBack={onBack}
      />
    )
    expect(await task.findByText('de')).toBeTruthy()
    expect(task.queryByText('Show choices')).toBeNull()
    expect(task.queryByLabelText('Your Dutch answer')).toBeNull()
    await fireEvent.press(await task.findByText('het'))
    expect(await task.findByText('Correct')).toBeTruthy()
    await fireEvent.press(await task.findByText('See results'))
    expect(await task.findByText('1 of 1 correct without help')).toBeTruthy()
    await fireEvent.press(await task.findByText('Choose another practice'))
    expect(onBack).toHaveBeenCalled()
  })
  test('the short lesson gives preposition choices without using a hint', async () => {
    const prepositions = preparePrepositionMaterial([
      createMockWord({
        user_id: owner,
        dutch_lemma: 'wachten',
        article: null,
        part_of_speech: 'verb',
        preposition: 'op',
        examples: [
          { nl: 'Ik wacht op de bus.', en: 'I am waiting for the bus.' },
        ],
      }),
    ])
    const task = await render(
      <MyMistakes
        adaptive
        userId={owner}
        storageKey="old"
        material={{ articles: [], spelling: [], prepositions }}
        onBack={jest.fn()}
      />
    )
    expect(await task.findByText('naar')).toBeTruthy()
    expect(task.getByText('van')).toBeTruthy()
    expect(task.queryByText('Show choices')).toBeNull()
    await fireEvent.press(task.getByText('op'))
    expect(await task.findByText('Correct')).toBeTruthy()
  })
  test('offers optional practice when the goal is complete', async () => {
    const page = await render(<TodayPractice {...props} count={5} />)
    await fireEvent.press(await page.findByText('Choose an exercise'))
    expect(push).toHaveBeenCalledWith(ROUTES.VOCABULARY_PRACTICE)
  })
})

// The unfiltered plan fixture has no dictionary or profile service.
jest.mock('@/hooks/useAvailableExercises', () => ({
  useAvailableExercises: () => undefined,
}))
