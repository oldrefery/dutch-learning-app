import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  buildVocabularyPracticeQuestions,
  prepositionSessionKey,
  preparePrepositionMaterial,
  recallBreakdown,
  toLocalDateKey,
} from '@woordenaar/domain'
import { VocabularyPractice } from './VocabularyPractice'

const owner = 'practice-recovery'
const key = 'woordenaar:vocabulary-practice:' + owner
const article = {
  word_id: 'house',
  dutch_lemma: 'huis',
  part_of_speech: 'noun',
  article: 'het',
  preposition: null,
  examples: null,
}
const waiting = {
  ...article,
  word_id: 'wait',
  dutch_lemma: 'wachten',
  part_of_speech: 'verb',
  article: null,
  preposition: 'op',
}
const questions = {
  articles: buildVocabularyPracticeQuestions([article], 'articles'),
  prepositions: [],
}
const material = preparePrepositionMaterial([waiting])
const button = (name: string) => screen.getByRole('button', { name })
const practice = (
  <VocabularyPractice
    userId={owner}
    questions={questions}
    material={material}
  />
)

afterEach(() => {
  jest.restoreAllMocks()
  localStorage.removeItem(key)
  localStorage.removeItem(prepositionSessionKey(owner))
})

test('retries the same article by keyboard without losing another saved word or scoring twice', async () => {
  const user = userEvent.setup()
  localStorage.setItem(key, '{')
  render(practice)
  await user.keyboard('{Tab}{Enter}')
  expect(screen.getByRole('alert')).toHaveFocus()
  expect(localStorage.getItem(key)).toBe('{')
  localStorage.removeItem(key)
  await user.keyboard('{Tab}{Enter}')
  expect(screen.getByRole('heading')).toHaveFocus()
  jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('disk full')
  })
  await user.keyboard('{Tab}{Tab}{Enter}')
  expect(screen.getByRole('alert')).toHaveFocus()
  expect(screen.getByRole('alert')).toHaveTextContent(
    /answer hasn’t been saved/
  )
  const attempt = { correct: false, date: '2026-01-01' }
  const other = { first: attempt, latest: attempt }
  localStorage.setItem(key, JSON.stringify({ other }))
  await user.keyboard('{Tab}{Enter}')
  expect(screen.getByRole('status')).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('Correct. het huis')
  expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
    other,
    [questions.articles[0].id]: { first: { correct: true } },
  })
  await user.keyboard('{Tab}{Enter}')
  expect(screen.getByRole('heading', { name: '1 of 1 correct' })).toHaveFocus()
  await user.click(button('Choose another practice'))
  expect(button('Practise de and het')).toHaveFocus()
})

test('keeps a failed hinted answer, moves focus and reports only the attempted method', async () => {
  const user = userEvent.setup()
  const day = new Date()
  day.setDate(day.getDate() - 7)
  const first = { correct: true, date: toLocalDateKey(day) }
  localStorage.setItem(
    key,
    JSON.stringify({ 'prepositions:wait:op': { first, latest: first } })
  )
  render(practice)
  await user.click(button('Practise prepositions'))
  await user.click(
    await screen.findByRole('button', { name: 'Practise my expressions · 1' })
  )
  expect(await screen.findByRole('textbox')).toBeVisible()
  expect(button('Show options')).toHaveAccessibleDescription(
    /counts as using a hint/
  )
  await user.click(button('Show options'))
  await waitFor(() =>
    expect(screen.getByText(/Choose an option/)).toHaveFocus()
  )
  jest.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => {
    throw new Error('disk full')
  })
  await user.click(button('op'))
  expect(await screen.findByRole('alert')).toHaveFocus()
  expect(screen.queryByText(/Saved on this device\./)).toBeNull()
  await user.keyboard('{Tab}{Enter}')
  await waitFor(() => expect(screen.getByRole('status')).toHaveFocus())
  expect(screen.getByRole('status')).toHaveTextContent('Answered with a hint.')
  await user.click(button('See results'))
  expect(await screen.findByText('With hints · 1 of 1 correct')).toBeVisible()
  expect(screen.queryByText(/0 of 0/)).toBeNull()
  const stored = JSON.parse(localStorage.getItem(prepositionSessionKey(owner))!)
  expect(Object.keys(stored.progress.completed)).toHaveLength(1)
})

test('separates accuracy with and without help, excluding introductory choices', () => {
  expect(
    recallBreakdown({
      total: 5,
      correct: 3,
      typed: 1,
      typedTotal: 2,
      hinted: 2,
      hintedCorrect: 1,
    })
  ).toEqual(['Without hints · 1 of 2 correct', 'With hints · 1 of 2 correct'])
})

test('reloading a competing answer never overwrites it or counts a second attempt', async () => {
  const user = userEvent.setup()
  render(practice)
  await user.click(button('Practise prepositions'))
  await user.click(
    await screen.findByRole('button', { name: 'Practise my expressions · 1' })
  )
  const option = await screen.findByRole('button', { name: 'op' })
  const savedKey = prepositionSessionKey(owner)
  const saved = JSON.parse(localStorage.getItem(savedKey)!)
  // Another tab used the same storage key and finished this question first.
  const active = saved.progress.active
  const result = {
    day: toLocalDateKey(new Date()),
    correct: false,
    material: 'personal',
    method: 'choice',
  }
  active.result = result
  saved.progress.completed[active.id] = {
    goalId: active.question.goalId,
    mode: 'choice',
    result,
  }
  const otherTab = JSON.stringify(saved)
  localStorage.setItem(savedKey, otherTab)
  await user.click(option)
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Practice changed elsewhere'
  )
  await user.click(button('Reload practice'))
  const feedback = await screen.findByRole('status')
  expect(feedback).toHaveTextContent('Incorrect.')
  expect(feedback).not.toHaveTextContent('hint')
  expect(localStorage.getItem(savedKey)).toBe(otherTab)
  await user.click(button('See results'))
  expect(await screen.findByText('0 of 1 correct')).toHaveFocus()
})
