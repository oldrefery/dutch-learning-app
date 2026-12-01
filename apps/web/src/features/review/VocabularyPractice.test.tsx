import { fireEvent, render, screen } from '@testing-library/react'
import { buildVocabularyPracticeQuestions } from '@woordenaar/domain'
import { VocabularyPractice } from './VocabularyPractice'

test('shows the gap, checks the saved article and records an attempt apart from review', () => {
  const userId = 'practice-owner'
  const key = `woordenaar:vocabulary-practice:${userId}`
  localStorage.removeItem(key)
  const articles = buildVocabularyPracticeQuestions(
    [
      {
        word_id: 'house',
        dutch_lemma: 'het huis',
        part_of_speech: 'noun',
        article: 'het',
        preposition: null,
        examples: null,
      },
    ],
    'articles'
  )
  try {
    render(
      <VocabularyPractice
        userId={userId}
        questions={{ articles, prepositions: [] }}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'Practise de and het' }))
    expect(screen.getByRole('heading', { name: '… huis' })).toBeVisible()
    expect(screen.queryByText('het huis')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'het' }))
    expect(screen.getByRole('status')).toHaveTextContent('Correct. het huis')
    fireEvent.click(screen.getByRole('button', { name: 'See results' }))
    expect(screen.getByRole('status')).toHaveTextContent('1 of 1 correct')
    expect(
      JSON.parse(localStorage.getItem(key) ?? '{}')[articles[0].id]
    ).toEqual(
      expect.objectContaining({
        first: expect.objectContaining({ correct: true }),
      })
    )
  } finally {
    localStorage.removeItem(key)
  }
})
