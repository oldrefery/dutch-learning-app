import {
  gradeMini,
  MiniRound,
  miniDeck,
  MiniHistory,
  starterScope as scope,
  changeTopic,
  openScope,
  miniView,
  type MiniEvent,
} from '@woordenaar/domain'
const w = {
  word_id: 'w',
  dutch_lemma: 'wachten op',
  part_of_speech: 'verb',
  preposition: 'op',
  article: null,
  examples: [{ nl: 'Mijn moeder wacht op mij.' }],
  translations: { ru: ['ждать'], en: ['to wait for'] },
}
test('card-specific, sense-bound, single gaps before combinations and no transfer leaks', () => {
  const deck = miniDeck(scope, w)
  expect(deck.map(q => q.kind)).toEqual(['prep', 'verb', 'pair', 'phrase'])
  expect(deck.map(q => q.prompt)).toEqual([
    'Ik wacht ___ de bus.',
    'Ik ___ op de bus.',
    'Ik ___ ___ de bus.',
    'Ik ___ de bus.',
  ])
  expect(JSON.stringify(deck)).not.toContain('moeder')
  expect(miniDeck(changeTopic(scope, 'prepositions', 1), w)).toHaveLength(1)
  for (const key of ['present', 'articles', 'prepositions'] as const)
    expect(miniDeck(changeTopic(scope, key, 0), w)).toEqual([])
  expect(
    miniDeck(scope, { ...w, translations: { ru: ['ждать'], en: ['sleep'] } })
  ).toEqual([])
  expect(miniDeck(scope, { ...w, preposition: 'aan' })).toEqual([])
  expect(gradeMini(deck[2], ['wacht', 'van'])).toEqual([true, false])
  expect(
    gradeMini(
      {
        ...deck[2],
        answers: [
          ['a', 'b'],
          ['c', 'd'],
        ],
      },
      ['a', 'd']
    )
  ).not.toEqual([true, true])
  expect(gradeMini(deck[3], [' WACHT  op '])).toEqual([true])
  const love = miniDeck(scope, {
    ...w,
    dutch_lemma: 'houden',
    preposition: 'van',
    translations: { ru: ['любить'] },
  })
  for (const v of ['hou', 'houd'])
    expect(gradeMini(love[2], [v, 'van'])).toEqual([true, true])
})
test('unreviewed phrases stay out of the starter profile, exact card recall is available in open mode', () => {
  const card = {
    ...w,
    part_of_speech: 'expression',
    preposition: null,
    dutch_lemma: 'het zwarte schaap',
    translations: { ru: ['белая ворона'] },
  }
  expect(miniDeck(scope, card)).toEqual([])
  const approved = miniDeck(changeTopic(scope, 'adjective', 2), card)
  expect(approved.map(q => q.kind)).toEqual(['word', 'pair', 'phrase'])
  expect(approved[1].prompt).toBe('___ zwarte ___')
  expect(approved[2].answers).toEqual([['het zwarte schaap']])
  const past = {
    ...card,
    dutch_lemma: 'ik was er',
    translations: { ru: ['я там был'] },
  }
  expect(miniDeck(scope, past)).toEqual([])
  expect(miniDeck(openScope, past)).toHaveLength(3)
  expect(miniDeck({ ...openScope, language: 'en' }, past)).toEqual([])
  const noun = {
    ...w,
    part_of_speech: 'noun',
    dutch_lemma: 'kat',
    article: 'de',
    preposition: null,
    translations: { ru: ['кошка'] },
  }
  expect(miniDeck(scope, noun).map(q => q.kind)).toEqual([
    'article',
    'word',
    'phrase',
  ])
  expect(miniDeck(changeTopic(scope, 'articles', 0), noun)).toEqual([])
})
test('partial retry, help, double tap protection, separate summary, no personal data', async () => {
  const events: MiniEvent[] = []
  const round = new MiniRound(
    {
      record: async e => {
        events.push(e)
      },
    },
    scope,
    w,
    'android',
    () => String(events.length)
  )
  const view = () => miniView(scope, round.snapshot())
  await Promise.all([round.submit('check', 'op'), round.submit('check', 'op')])
  round.next()
  round.hint()
  round.edit(0, 'wacht')
  await round.submit()
  round.next()
  round.edit(0, 'wacht')
  round.edit(1, 'private')
  await round.submit()
  expect(view().fields.map(f => f.mark)).toEqual(['верно', 'проверьте'])
  expect(view().sentence).not.toContain('op')
  expect(view().explanation).toEqual([])
  round.edit(1, 'op')
  expect(round.snapshot().inputs[0]).toBe('wacht')
  await round.submit()
  round.explain()
  expect(view().explanation).toContain('Ik wacht op de trein.')
  round.next()
  round.edit(0, 'no')
  for (let i = 0; i < 4; i++) await round.submit()
  expect(view().maxed).toBe(true)
  await round.submit('revealed')
  await round.submit('disputed')
  round.next()
  expect(view().summary).toEqual([
    'Сразу без подсказки · 1',
    'Исправлено самостоятельно · 1',
    'С подсказкой · 1',
    'Проверка отложена · 1',
  ])
  expect(events.map(e => e.result)).toEqual([
    'right',
    'helped',
    'wrong',
    'corrected',
    'wrong',
    'wrong',
    'wrong',
    'revealed',
    'disputed',
  ])
  expect(events[2]).toMatchObject({ attempt: 1, step: 3, matched: 1 })
  expect(JSON.stringify(events)).not.toMatch(/wacht|private|moeder/)
})
test('reconnect sends only the same owner queue and leaves card state unchanged', async () => {
  const memory = new Map<string, string>()
  const storage = {
    read: async (k: string) => memory.get(k) ?? null,
    write: async (k: string, v: string) => {
      memory.set(k, v)
    },
  }
  const offline = new MiniHistory('one', storage, async () => false)
  const card = Object.freeze({ ...w, repetition_count: 7 })
  const round = new MiniRound(offline, scope, card, 'ios', () => 'uuid')
  await round.submit('skipped')
  const send = jest.fn().mockResolvedValue(true)
  await new MiniHistory('two', storage, send).sync()
  expect(send).not.toHaveBeenCalled()
  await Promise.all(
    [1, 2].map(() => new MiniHistory('one', storage, send).sync())
  )
  expect(send).toHaveBeenCalledTimes(1)
  expect(send).toHaveBeenCalledWith(
    'one',
    [expect.objectContaining({ result: 'skipped', platform: 'ios' })],
    expect.anything()
  )
  expect(card.repetition_count).toBe(7)
})

test('only the missed preposition is marked when a two-gap answer is revealed', async () => {
  const round = new MiniRound(
    { record: async () => {} },
    scope,
    [miniDeck(scope, w)[2]],
    'ios',
    () => 'attempt'
  )
  const view = () => miniView(scope, round.snapshot())
  round.edit(0, 'wacht')
  round.edit(1, 'in')
  await round.submit()
  expect(view().marks).toEqual([])
  expect(view().sentence).not.toContain('op')
  await round.submit('revealed')
  const { sentence, marks } = view()
  expect(marks.map(m => sentence.slice(m.start, m.end))).toEqual(['op'])
})
