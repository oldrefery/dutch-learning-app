import { useEffect } from 'react'
import { Platform } from 'react-native'
import { fireEvent, render } from '@testing-library/react-native'

import { toLocalDateKey } from '@woordenaar/domain'
import { DailyGoal } from '@/components/DailyGoal'
import { localGoal, serverGoal } from '@/services/dailyGoal'
import { changeReminder, reminderTime } from '@/services/dailyReminder'

jest.mock('@/services/dailyGoal')
jest.mock('@/services/dailyReminder', () => ({
  changeReminder: jest.fn(),
  reminderTime: jest.fn(),
  goalsAvailable: () => true,
}))
const os = Platform.OS
Object.assign(jest.requireMock('expo-router'), {
  useFocusEffect: function useFocusEffect(cb: () => void) {
    useEffect(cb, [cb])
  },
})
afterEach(() => {
  Platform.OS = os
  jest.clearAllMocks()
})
test.each(['ios', 'android'] as const)(
  'goal and reminder settings flow on %s',
  async platform => {
    Platform.OS = platform
    const day = toLocalDateKey(new Date())
    jest
      .mocked(localGoal)
      .mockResolvedValue({ target: 5, days: { [day]: ['one', 'two'] } })
    jest
      .mocked(serverGoal)
      .mockImplementation(async (_owner, _day, target = 5) => ({
        days: { [day]: ['two', 'three'] },
        target,
      }))
    jest.mocked(reminderTime).mockResolvedValue(null)
    const screen = await render(<DailyGoal owner="owner" />)
    await screen.findByText('Daily goal · 3 / 5')
    expect(changeReminder).not.toHaveBeenCalled()
    await fireEvent.press(screen.getByTestId('daily-goal'))
    await screen.findByText('Last 7 days · 1 active')
    await fireEvent.press(screen.getByText('10 cards'))
    expect(serverGoal).toHaveBeenLastCalledWith('owner', day, 10)
    await fireEvent.press(screen.getByLabelText('Increase hour'))
    await fireEvent.press(screen.getByLabelText('Decrease minute'))
    await fireEvent.press(screen.getByText('Enable reminder · 20:59'))
    expect(changeReminder).toHaveBeenCalledWith('owner', '20:59')
    await screen.findByText('Daily reminder · 20:59')
    await fireEvent.press(screen.getByText('Turn off reminder'))
    expect(changeReminder).toHaveBeenLastCalledWith('owner', null)
    await screen.findByText('Daily reminder · Off')
    await fireEvent.press(screen.getByText('Done'))
    await screen.findByText('Daily goal · 3 / 10')
  }
)
