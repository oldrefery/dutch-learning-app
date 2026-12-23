import { useEffect } from 'react'
import { Platform } from 'react-native'
import { render, fireEvent } from '@testing-library/react-native'
import { useRouter } from 'expo-router'
import {
  addLocalCalendarDays,
  toLocalDateKey,
  type LearningHistory,
} from '@woordenaar/domain'
import { ROUTES } from '@/constants/Routes'
import { readMobileInsights } from '@/services/learningInsights'
import { LearningReport } from '../ReviewInsights/LearningReport'

jest.mock('@/services/learningInsights', () => ({
  readMobileInsights: jest.fn(),
}))
Object.assign(jest.requireMock('expo-router'), {
  useFocusEffect: function useFocusEffect(cb: () => void) {
    useEffect(cb, [cb])
  },
})
const original = Platform.OS
const push = jest.fn(),
  navigate = jest.fn()
const cards = [
  {
    word_id: 'a',
    repetition_count: 1,
    cefr_level: 'B1',
    cefr_status: 'reviewed',
  },
]
const today = toLocalDateKey(new Date())
const yesterday = toLocalDateKey(addLocalCalendarDays(new Date(), -1))
const result: LearningHistory = {
  activity: [
    { day: today, reviews: 10, started: 4, checked: 3, remembered: 2 },
  ],
  target: 10,
  local: false,
  incomplete: false,
  spelling: [],
  skills: [],
}
const report = (
  <LearningReport owner="owner" cards={cards} due={1} refreshing={false} />
)
afterEach(() => {
  Platform.OS = original
  jest.clearAllMocks()
})
describe.each(['ios', 'android'] as const)('progress on %s', platform => {
  beforeEach(() => {
    Platform.OS = platform
    jest.mocked(useRouter).mockReturnValue({ ...useRouter(), push, navigate })
    jest.mocked(readMobileInsights).mockResolvedValue(result)
  })
  test('renders both periods and keeps review navigation independent of the current session', async () => {
    const view = await render(report)
    expect(await view.findByText('Your week in Dutch')).toBeTruthy()
    expect(view.getByText('2 / 3')).toBeTruthy()
    expect(view.getByText('1 / 7')).toBeTruthy()
    expect(view.getByText('Cards by CEFR · 1')).toBeTruthy()
    await fireEvent.press(view.getByText('30 days'))
    expect(view.getByText('1 / 30')).toBeTruthy()
    await fireEvent.press(view.getByText(/How progress/))
    expect(view.getByText(/Good or Easy/)).toBeTruthy()
    await fireEvent.press(view.getByText('Start review'))
    expect(navigate).toHaveBeenCalledWith(ROUTES.TABS.REVIEW)
    expect(readMobileInsights).toHaveBeenCalledTimes(1)
  })
  test('shows offline status, links to due mistakes and retries failed requests', async () => {
    jest
      .mocked(readMobileInsights)
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        ...result,
        local: true,
        incomplete: true,
        spelling: [{ word_id: 'a', day: yesterday, correct: false }],
      })
    const view = await render(report)
    await fireEvent.press(await view.findByText('Retry'))
    expect(await view.findByText(/saved on this device/)).toBeTruthy()
    await fireEvent.press(view.getByText('Practise mistakes'))
    expect(push).toHaveBeenCalledWith({
      pathname: ROUTES.VOCABULARY_PRACTICE,
      params: { today: '1' },
    })
    await fireEvent.press(view.getByText('Retry sync'))
    expect(await view.findByText('Start review')).toBeTruthy()
    expect(view.queryByText(/saved on this device/)).toBeNull()
  })
})

// The unfiltered plan fixture has no dictionary or profile service.
jest.mock('@/hooks/useAvailableExercises', () => ({
  useAvailableExercises: () => undefined,
}))
