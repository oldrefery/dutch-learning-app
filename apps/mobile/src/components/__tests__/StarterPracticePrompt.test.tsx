import { useEffect } from 'react'
import { fireEvent, render } from '@testing-library/react-native'
import { useRouter } from 'expo-router'
import { createMockWord } from '@/__tests__/helpers/factories'
import { reviewCorrectionRecoveryRepository } from '@/db/reviewCorrectionRecoveryRepository'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { recordLessonStep } from '@/services/firstLesson'
import { runStarterPractice } from '@/services/starterPractice'
import { ROUTES } from '@/constants/Routes'
import { StarterPracticePrompt } from '../StarterPracticePrompt'

jest.mock('@/services/firstLesson', () => ({ recordLessonStep: jest.fn() }))
jest.mock('@/services/starterPractice', () => ({
  readStarterPractice: jest.fn(async () => null),
  runStarterPractice: jest.fn(),
  STARTER_PRACTICE_SIZE: 3,
}))
Object.assign(jest.requireMock('expo-router'), {
  useFocusEffect: (effect: () => void | (() => void)) =>
    useEffect(effect, [effect]),
})

test('starts meaning recall from empty read-only collections without selecting a pack or collection', async () => {
  const userId = 'new-user'
  const push = jest.fn()
  jest.mocked(useRouter).mockReturnValue({ ...useRouter(), push })
  jest
    .spyOn(reviewCorrectionRecoveryRepository, 'pending')
    .mockResolvedValue([])
  useApplicationStore.setState({
    currentUserId: userId,
    words: [],
    collections: [],
    reviewSession: null,
    reviewLoading: false,
    wordsLoading: false,
  })
  const trialWordIds = ['kat', 'bos', 'klok']
  jest.mocked(runStarterPractice).mockImplementation(async () => {
    useApplicationStore.setState({
      words: trialWordIds.map(word_id =>
        createMockWord({ word_id, user_id: userId, last_reviewed_at: null })
      ),
    })
    return {
      trialWordIds,
      trialEntryIds: trialWordIds,
      packId: 'dutch-a1-01',
      version: '1.0.0',
      collectionId: 'collection',
      following: false,
      trialSessionId: 'trial',
      remainingSessionIds: [],
      copyIds: {},
      complete: false,
    }
  })
  const screen = await render(
    <StarterPracticePrompt
      userId={userId}
      ready
      empty
      firstLesson
      canStart
      canAddWord={false}
    />
  )
  expect(recordLessonStep).toHaveBeenCalledWith(userId, 'shown')
  expect(runStarterPractice).not.toHaveBeenCalled()
  await fireEvent.press(
    screen.getByRole('button', { name: 'Start first lesson' })
  )
  expect(recordLessonStep).toHaveBeenCalledWith(userId, 'started')
  expect(runStarterPractice).toHaveBeenCalledWith(userId, true, true)
  expect(useApplicationStore.getState().reviewSession?.config).toEqual({
    mode: 'meaning-recall',
    scope: 'starter-practice',
    wordIds: trialWordIds,
  })
  expect(push).toHaveBeenCalledWith(ROUTES.TABS.REVIEW)
})
