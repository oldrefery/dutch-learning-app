import { fireEvent, render, screen } from '@testing-library/react-native'
import { createMockWord } from '@/__tests__/helpers/factories'
import { useApplicationStore } from '@/stores/useApplicationStore'
import VocabularyPracticeScreen from '../vocabulary-practice'

jest.mock('expo-router', () => ({
  Color: { android: { dynamic: {} }, ios: {} },
  Stack: { Screen: () => null },
}))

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
    await fireEvent.press(screen.getByRole('button', { name: 'See results' }))
    expect(screen.getByText('1 of 1 correct')).toBeVisible()
    expect(useApplicationStore.getState().words[0].repetition_count).toBe(2)
  } finally {
    useApplicationStore.setState(previous)
  }
})
