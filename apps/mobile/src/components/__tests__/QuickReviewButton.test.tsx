import { fireEvent, render } from '@testing-library/react-native'
import { useRouter } from 'expo-router'
import { createMockWord } from '@/__tests__/helpers/factories'
import { reviewCorrectionRecoveryRepository } from '@/db/reviewCorrectionRecoveryRepository'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { ROUTES } from '@/constants/Routes'
import { QuickReviewButton } from '../QuickReviewButton'

it.each([
  { count: 0, label: 'Practise articles, prepositions and spelling' },
  { count: 2, label: 'Review 2 words · about 1 min' },
  { count: 6, label: 'Review 5 words · about 2 min' },
])(
  'starts the advertised quick session with $count due words',
  async ({ count, label }) => {
    const push = jest.fn()
    jest.mocked(useRouter).mockReturnValue({ ...useRouter(), push })
    jest
      .spyOn(reviewCorrectionRecoveryRepository, 'pending')
      .mockResolvedValue([])
    await useSettingsStore.persist.rehydrate()
    useSettingsStore.setState({ lastSelectedReviewMode: 'meaning-recall' })
    const userId = 'quick-review-owner'
    const words = Array.from({ length: count }, (_, i) =>
      createMockWord({
        user_id: userId,
        word_id: String(i),
        next_review_date: '2020-01-01',
      })
    )
    useApplicationStore.setState({
      currentUserId: userId,
      words: [
        ...words,
        createMockWord({ user_id: userId, next_review_date: '2100-01-01' }),
      ],
      reviewSession: null,
      reviewLoading: false,
      wordsLoading: false,
    })
    const onReview = jest.fn()
    const screen = await render(<QuickReviewButton onReview={onReview} />)
    await fireEvent.press(screen.getByRole('button', { name: label }))
    const session = useApplicationStore.getState().reviewSession
    if (!count) {
      expect(push).toHaveBeenCalledWith(ROUTES.VOCABULARY_PRACTICE)
      expect(session).toBeNull()
    } else {
      expect(onReview).toHaveBeenCalledTimes(1)
      expect(session?.words.map(word => word.word_id)).toEqual(
        words.slice(0, 5).map(word => word.word_id)
      )
      expect(session?.config.mode).toBe('meaning-recall')
    }
  }
)
