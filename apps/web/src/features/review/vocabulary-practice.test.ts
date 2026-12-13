import {
  buildVocabularyPracticeQuestions,
  preparePracticeSave,
  recordVocabularyPracticeAttempt,
  selectVocabularyPracticeDeck,
  summarizeVocabularyPractice,
  summarizeVocabularyPracticeMetrics,
  type VocabularyPracticeWord,
} from '@woordenaar/domain'

const noun = (
  word_id: string,
  dutch_lemma: string,
  article: string | null
): VocabularyPracticeWord => ({
  word_id,
  dutch_lemma,
  article,
  preposition: null,
  examples: null,
  part_of_speech: 'noun',
})

test('hides the article and omits unavailable, conflicting and calendar forms', () => {
  const questions = buildVocabularyPracticeQuestions(
    [
      noun('1', 'de afspraak', 'de'),
      noun('2', 'huis', 'het'),
      noun('3', 'pad', 'het'),
      noun('4', 'pad', 'de'),
      noun('5', 'auto', null),
      noun('6', 'maandag', 'de'),
      noun('7', 'de kast', 'het'),
    ],
    'articles'
  )
  expect(
    questions.map(({ prompt, answer, explanation }) => [
      prompt,
      answer,
      explanation,
    ])
  ).toEqual([
    ['___ afspraak', 'de', 'de afspraak'],
    ['___ huis', 'het', 'het huis'],
  ])
})

test('uses the single fixed preposition from the exact approved stored example', () => {
  const word = {
    ...noun('wachten', 'wachten op', null),
    part_of_speech: 'verb',
    preposition: 'op',
  }
  const questions = buildVocabularyPracticeQuestions(
    [
      { ...word, examples: [{ nl: 'Ik wacht op de bus.' }] },
      {
        ...word,
        word_id: 'changed',
        examples: [{ nl: 'Ik wacht op de bus op straat.' }],
      },
      {
        ...word,
        word_id: 'other-meaning',
        preposition: 'naar',
        examples: [{ nl: 'Ik wacht op de bus.' }],
      },
    ],
    'prepositions'
  )
  expect(questions).toEqual([
    expect.objectContaining({
      prompt: 'Ik wacht ___ de bus.',
      answer: 'op',
      explanation: 'Ik wacht op de bus.',
    }),
  ])
})

test('compares the first attempt with the first attempt at least a week later', () => {
  const questions = buildVocabularyPracticeQuestions(
    [noun('1', 'afspraak', 'de'), noun('2', 'huis', 'het')],
    'articles'
  )
  const [first, unseen] = questions
  const started = recordVocabularyPracticeAttempt({}, first.id, {
    date: '2026-11-29',
    correct: false,
  })
  expect(
    recordVocabularyPracticeAttempt(started, first.id, {
      date: '2026-11-29',
      correct: true,
    })
  ).toBe(started)
  expect(
    selectVocabularyPracticeDeck(questions, started, '2026-12-05')[0]
  ).toBe(unseen)
  expect(
    selectVocabularyPracticeDeck(questions, started, '2026-12-06')[0]
  ).toBe(first)
  const followed = recordVocabularyPracticeAttempt(started, first.id, {
    date: '2026-12-06',
    correct: true,
  })
  const later = recordVocabularyPracticeAttempt(followed, first.id, {
    date: '2026-12-16',
    correct: false,
  })
  expect(summarizeVocabularyPractice(later, questions)).toEqual({
    first: 0,
    afterWeek: 1,
    total: 1,
  })
  expect(summarizeVocabularyPracticeMetrics(later)).toEqual([
    { kind: 'articles', first: 0, afterWeek: 1, total: 1 },
    { kind: 'prepositions', first: 0, afterWeek: 0, total: 0 },
  ])
})

test('keeps the original practice date and pairs a delayed retry only once', () => {
  const saved = { date: '2026-12-01', correct: false }
  const prior = JSON.stringify({ house: { first: saved, latest: saved } })
  const answer = {
    questionId: 'house',
    attempt: { date: '2026-12-08', correct: true },
  }
  const recovered = preparePracticeSave(prior, answer)
  expect(recovered.paired).toBe(true)
  expect(recovered.next.house.afterWeek).toEqual(answer.attempt)
  const replay = preparePracticeSave(JSON.stringify(recovered.next), answer)
  expect(replay).toEqual({
    next: recovered.next,
    changed: false,
    paired: false,
  })
})
