import {
  recallCue,
  openScope,
  starterScope,
  prepareSpellingMaterial,
  selectSpellingMaterial,
  spellingRound,
  updateSpelling,
  type SpellingWord,
  miniDeck,
  MiniRound,
  miniView,
} from '@woordenaar/domain'

const mixed = {
  word_id: 'sleep',
  dutch_lemma: 'pitten',
  part_of_speech: 'verb',
  article: null,
  preposition: null,
  translations: {
    ru: ['дрыхнуть', 'удалять косточки из'],
    en: ['to sleep', 'to remove seeds from'],
  },
  examples: [{ nl: 'Wij pitten de kersen.' }],
  synonyms: ['slapen', 'maffen', 'ontpitten'],
} satisfies SpellingWord
const [q] = selectSpellingMaterial(prepareSpellingMaterial([mixed]), openScope)

test('shows useful glosses without duplicates, placeholders or the Dutch answer', () => {
  expect(
    recallCue('lopen', {
      ru: [' идти ', 'Идти!', 'ходить', '___', 'lopen', 'шагать', 'extra'],
      en: ['to walk', 'to go'],
    }).cues
  ).toEqual({ ru: 'идти, ходить, шагать', en: 'to walk, to go' })
  expect(recallCue('pitten', { ru: ['спать'] }).cues.ru).toBe(
    'дрыхнуть, спать (разг.)'
  )
  expect(q.prompt).toBe('дрыхнуть, спать (разг.)')
  expect(q.context).toBeNull()
  expect(q.cues?.en).toMatch(/sleep.*informal/)
  const fruit = prepareSpellingMaterial([
    { ...mixed, translations: { ru: ['удалять косточки из'] } },
  ])[0]
  expect(fruit.equivalents).toBeUndefined()
  expect(fruit.prompt).toBe('удалять косточки из')
})

test('semantic matches leave spelling open without revealing or grading the target', () => {
  let s = spellingRound([q])
  for (const value of ['  SLAPEN! ', 'maffen']) {
    s = updateSpelling(s, { type: 'check', value }, 'ru')
    expect(s).toMatchObject({ input: '', index: 0, feedback: null, missed: [] })
    expect(s.retryMessage).toContain('По смыслу верно')
    expect(s.retryMessage).not.toContain('pitten')
  }
  expect(
    updateSpelling(s, { type: 'check', value: 'pitten' }, 'ru')
  ).toMatchObject({
    feedback: { correct: true, result: 'right' },
    missed: [],
    retryMessage: '',
  })
  for (const value of ['ontpitten', 'slapenn', 'pitten! x']) {
    expect(
      updateSpelling(s, { type: 'check', value }, 'ru').feedback?.correct
    ).toBe(false)
  }
})

test('only mutually linked single senses with matching glosses get a second try', () => {
  const a = {
    ...mixed,
    word_id: 'a',
    dutch_lemma: 'auto',
    part_of_speech: 'noun',
    article: 'de' as const,
    translations: { ru: ['автомобиль'], en: ['car'] },
    synonyms: ['wagen'],
  }
  const b = { ...a, word_id: 'b', dutch_lemma: 'wagen', synonyms: ['auto'] }
  const cards = selectSpellingMaterial(
    prepareSpellingMaterial([a, b]),
    starterScope
  )
  expect(cards).toHaveLength(2)
  expect(cards[0].prompt).not.toBe(cards[1].prompt)
  expect(cards[0].equivalents).toEqual(['de wagen'])
  expect(
    updateSpelling(spellingRound([cards[0]]), {
      type: 'check',
      value: 'de wagen',
    }).feedback
  ).toBeNull()
  for (const other of [
    { ...b, synonyms: [] },
    { ...b, translations: { ru: ['автомобиль'], en: ['cart'] } },
    { ...b, preposition: 'op' },
  ]) {
    expect(prepareSpellingMaterial([a, other])[0].equivalents).toBeUndefined()
  }
})

test('mini lesson records only the final target and keeps the first attempt available', async () => {
  const record = jest.fn()
  const deck = miniDeck(openScope, mixed).filter(t => t.prompt === '___')
  expect(deck[0].cue).toBe(q.prompt)
  const round = new MiniRound({ record }, openScope, deck, 'ios', () => 'uuid')
  round.edit(0, 'slapen')
  await round.submit()
  expect(record).not.toHaveBeenCalled()
  expect(round.snapshot()).toMatchObject({
    inputs: [''],
    attempt: 0,
    marks: [],
  })
  expect(miniView(openScope, round.snapshot())).toMatchObject({
    positive: true,
    feedback: expect.stringMatching(/По смыслу верно/),
  })
  round.edit(0, 'pitten')
  await round.submit()
  expect(record).toHaveBeenCalledTimes(1)
  expect(record).toHaveBeenCalledWith(
    expect.objectContaining({ result: 'right' })
  )
})
