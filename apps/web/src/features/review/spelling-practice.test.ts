import {
  buildSpellingQuestions,
  checkSpelling,
  spellingHelp,
  spellingRound,
  updateSpelling,
  type SpellingWord,
} from '@woordenaar/domain'

const verb: SpellingWord = {
  word_id: '1',
  dutch_lemma: 'zich ontfermen',
  part_of_speech: 'verb',
  article: null,
  preposition: 'over',
  is_reflexive: true,
  translations: { ru: ['взять под опеку'] },
  examples: [
    { nl: 'Zij ontfermt zich over hem.' },
    { nl: 'Zij wil zich ontfermen over de hond.' },
  ],
}

test('asks for a whole expression and only blanks the exact form', () => {
  const questions = buildSpellingQuestions([
    verb,
    { ...verb, dutch_lemma: 'zich ontfermen over' },
    {
      ...verb,
      dutch_lemma: 'opstaan',
      preposition: null,
      is_separable: true,
      is_reflexive: false,
      translations: { en: ['get up'] },
      examples: [{ nl: 'Ik sta op.' }],
    },
  ])
  const hint = spellingHelp(questions[0], 'ru')
  expect(hint).toMatch(/с предлогом.*3/)
  expect(hint).not.toContain('over')
  expect(spellingHelp(questions[1], 'ru')).toBe('Впишите одно слово')
  expect(questions).toMatchObject([
    {
      answer: 'zich ontfermen over',
      context: 'Zij wil … de hond.',
      topics: ['all', 'phrases', 'reflexive'],
    },
    { answer: 'opstaan', context: null, topics: ['all', 'separable'] },
  ])
})

test('filters cues with conflicting answers or missing translations and never blanks parts of words', () => {
  const first = {
    ...verb,
    preposition: null,
    dutch_lemma: 'werken',
    examples: [{ nl: 'Wij verwerken de post.' }, { nl: 'Werken en werken.' }],
    translations: { en: ['to work'] },
  }
  expect(buildSpellingQuestions([first])[0].context).toBeNull()
  expect(
    buildSpellingQuestions([
      first,
      { ...first, dutch_lemma: 'functioneren' },
      { ...verb, translations: null },
    ])
  ).toEqual([])
})

test('does not give away a cognate when there is another translation', () => {
  expect(
    buildSpellingQuestions([
      {
        ...verb,
        dutch_lemma: 'bank',
        part_of_speech: 'noun',
        article: 'de',
        preposition: null,
        translations: { en: ['bank'], ru: ['банк'] },
      },
    ])[0]
  ).toMatchObject({ prompt: 'банк', answer: 'de bank' })
})

test.each([
  ['tauge', 'taugé', 'You wrote “e” instead of “é”.'],
  ['tauge\u0301', 'taugé', null],
  ['het zwarte schap', 'het zwarte schaap', 'Missing “a”.'],
  ['het  zwarte schaap ', 'het zwarte schaap', null],
  ['Amsterdam', 'amsterdam', null],
  ['op staan', 'opstaan', null],
  ['  «DAg»,   Amsterdam!!! ', 'dag Amsterdam', null],
  ['autos', 'auto’s', null],
  [
    'hetzwarteschaap',
    'het zwarte schaap',
    'You wrote “zwarte” instead of “ zwarte ”.',
  ],
  ['’s avonds', "'s avonds", null],
  ['het schaap', 'het zwarte schaap', 'Missing “zwarte”.'],
  ['zich ontfermen', 'zich ontfermen over', 'Missing “over”.'],
  ['het het huis', 'het huis', 'Extra “het”.'],
  ['huis', 'het huis', 'Missing “het”.'],
])('checks %s against the exact saved spelling', (input, answer, result) => {
  expect(checkSpelling(input, answer)).toBe(result)
})

test('uses five at a time, ignores duplicate submissions and retries only misses', () => {
  const [sample] = buildSpellingQuestions([verb])
  const pool = Array.from({ length: 6 }, (_, i) => ({
    ...sample,
    answer: 'word' + i,
  }))
  let round = spellingRound(pool)
  expect(round.deck).toHaveLength(5)
  expect(updateSpelling(round, { type: 'check', value: ' ' })).toBe(round)
  const missed = round.deck[0]
  round = updateSpelling(round, { type: 'reveal' })
  expect(updateSpelling(round, { type: 'check', value: missed.answer })).toBe(
    round
  )
  round = updateSpelling(round, { type: 'advance' })
  for (const q of round.deck.slice(1)) {
    round = updateSpelling(round, { type: 'check', value: q.answer })
    round = updateSpelling(round, { type: 'advance' })
  }
  expect(round.missed).toEqual([missed])
  expect(updateSpelling(round, { type: 'repeat' }).deck).toEqual([missed])
  expect(updateSpelling(round, { type: 'more' }).deck).toEqual(round.remaining)
})

test('recommends nearby levels without dropping unevaluated words', () => {
  const [q] = buildSpellingQuestions([verb])
  const deck = spellingRound(
    [q, { ...q, level: 'C1' }, { ...q, level: 'A2' }],
    'B1'
  )
  expect(deck.deck.map(x => x.level)).toEqual(['A2', 'C1', null])
})

test('keeps the difficult flag across identical collection copies without altering SRS', () => {
  const words = [
    { ...verb, word_id: '2', easiness_factor: 2.5 },
    { ...verb, easiness_factor: 2.1 },
  ]
  const questions = buildSpellingQuestions(words)
  expect(questions).toHaveLength(1)
  expect(questions[0].wordId).toBe('1')
  expect(buildSpellingQuestions([...words].reverse())[0].wordId).toBe('1')
  expect(questions[0].topics).toContain('difficult')
  expect(words[0].easiness_factor).toBe(2.5)
})

test('distinguishes an article, a required preposition and an ordinary expression without leaking the solution', () => {
  expect(spellingHelp({ answer: 'het zwarte schaap' }, 'ru')).toMatch(
    /выражение с артиклем.*3/
  )
  expect(spellingHelp({ answer: 'goede morgen' }, 'ru')).toMatch(
    /выражение целиком.*2/
  )
  expect(
    spellingHelp({ answer: 'de vraag naar', withPreposition: true }, 'ru')
  ).toMatch(/с артиклем и предлогом.*3/)
  expect(checkSpelling('wachten', 'wachten op', 'ru')).toBe('Пропущено «op».')
  expect(checkSpelling(' WACHTEN  OP?', 'wachten op', 'ru')).toBeNull()
})
