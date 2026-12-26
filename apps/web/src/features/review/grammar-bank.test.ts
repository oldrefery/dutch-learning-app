import { published } from '../../../../../packages/domain/src/grammar/release'
import {
  activeGrammar,
  grammarCandidates,
  grammarPractice,
  grammarTransfer,
  grammarLesson,
  miniDeck,
  MiniRound,
  miniView,
  openScope,
  starterScope,
  changeTopic,
  gradeMini,
  type GrammarWord,
  type MiniEvent,
} from '@woordenaar/domain'

const verb = (dutch_lemma: string, ru: string, en: string): GrammarWord => ({
  word_id: 'personal-id',
  dutch_lemma,
  part_of_speech: 'verb',
  translations: { ru: [ru], en: [en] },
  examples: null,
  article: null,
  preposition: null,
})
const write = verb('schrijven', 'писать', 'to write')
const catalog = jest.fn()
const all = async () => {
  return published.map(e => e.edition)
}
test('exact starter boundary for answers, distractors, hints and translations', async () => {
  const ids = await all()
  for (const language of ['ru', 'en'] as const) {
    const lessons = grammarPractice(
      { ...starterScope, language },
      ids,
      [],
      'lesson'
    )
    expect(lessons.map(l => l.goal)).toEqual([
      'be',
      'possession',
      'agreement',
      'cat-article',
      'article',
      'spelling',
      'listen',
      'familiar',
    ])
    expect(JSON.stringify(lessons)).not.toMatch(
      /gekookt|gelezen|zullen|omdat|lazen|werkte|gewacht|kunnen|miauwt|gezongen|bellen|vergist/
    )
    for (const { topic, task } of lessons) {
      const limited = changeTopic(starterScope, topic, 1)
      expect(
        grammarPractice(limited, ids, [], 'independent').some(
          x => x.topic === topic
        )
      ).toBe(false)
      expect(task.grammar?.phase).toBe('lesson')
    }
  }
  const guided = changeTopic(openScope, 'plural', 2)
  expect(grammarPractice(guided, ids, [], 'lesson')).toHaveLength(23)
  expect(grammarPractice(openScope, ids, [], 'lesson')).toHaveLength(24)
  expect(
    grammarPractice(changeTopic(guided, 'inversion', 0), ids, [], 'lesson').map(
      q => q.goal
    )
  ).not.toContain('ask')
  expect(
    grammarPractice(changeTopic(guided, 'perfect', 0), ids, [], 'lesson').map(
      q => q.goal
    )
  ).not.toContain('before')
})
test('published forms, coupled gaps and explicit exceptions', async () => {
  const ids = await all()
  const task = (goal: string) =>
    grammarPractice(openScope, ids, [], 'independent').find(
      g => g.goal === goal
    )!.task
  for (const form of ['kan', 'kunt'])
    expect(gradeMini(task('ability'), [form])).toEqual([true])
  expect(gradeMini(task('motion'), ['heb', 'gefietst'])).toEqual([false, true])
  expect(gradeMini(task('motion'), ['ben', 'gefietst'])).toEqual([true, true])
  expect(gradeMini(task('telephone'), ['belt', 'op'])).toEqual([true, true])
  expect(gradeMini(task('feeling'), ['me'])).toEqual([false])
  expect(gradeMini(task('read-past'), ['lazen'])).toEqual([true])
  expect(task('before').answers).toEqual([['hadden', 'geschreven']])
  const inv = grammarPractice(openScope, ids, [], 'lesson').find(
    g => g.goal === 'ask'
  )!.task
  expect(gradeMini(inv, ['Leest'])).toEqual([false])
  expect(gradeMini(inv, ['Lees'])).toEqual([true])
})
test('current sense outranks the bank, conflicts and stale pins are rejected', async () => {
  const ids = await all()
  const tasks = (w: GrammarWord) => grammarLesson(starterScope, w, ids)
  expect(tasks(write)).toHaveLength(2)
  expect(
    tasks({ ...write, translations: { ru: ['писать'], en: ['drink'] } })
  ).toEqual([])
  expect(
    tasks({
      ...write,
      grammarReference: { entry_id: 'other', revision_id: 'stale' },
    })
  ).toEqual([])
  expect(tasks({ ...write, is_reflexive: true })).toEqual([])
  expect(tasks({ ...write, dictionary_content_conflict: true })).toEqual([])
  expect(tasks({ ...write, translations: null })).toEqual([])
  const local = {
    ...write,
    examples: [{ nl: 'Ik schrijf een brief.' }, { nl: 'My private example' }],
  }
  const ranked = grammarPractice(starterScope, ids, [local], 'lesson')
  expect(ranked[0]).toMatchObject({ rank: 0, goal: 'spelling' })
  expect(JSON.stringify(ranked)).not.toContain('private')
  expect(grammarLesson(openScope, write, [])).toEqual([])

  for (const entry of published) {
    const { pin } = entry
    const w = {
      ...verb(pin.lemma, pin.gloss.ru, pin.gloss.en),
      article: pin.article,
      part_of_speech: pin.pos,
      is_reflexive: pin.reflexive,
      is_separable: pin.separable,
    }
    for (const revision_id of [pin.revision_id, ...pin.alsoReviewed]) {
      const card = {
        ...w,
        grammarReference: { entry_id: pin.entry_id, revision_id },
      }
      expect(grammarLesson(openScope, card, [entry.edition])).toHaveLength(2)
    }
    expect(
      grammarLesson(
        openScope,
        {
          ...w,
          dictionary_content_state: {
            reference: { entry_id: pin.entry_id, revision_id: 'old' },
          },
        },
        ids
      )
    ).toEqual([])
  }
})
test('one distinct transfer per edition after seven calendar days, never embedded in learning', async () => {
  const ids = await all()
  for (const edition of ids) {
    const h = {
      edition,
      online: true,
      firstDay: '2026-12-27',
      today: '2027-01-03',
      opened: false,
      seen: [],
    }
    const entry = published.find(e => e.edition === edition)!
    const seen = entry.tasks
      .slice(0, 2)
      .flatMap(t =>
        t.answers.map(tuple =>
          tuple.reduce((s, w) => s.replace('___', w), t.prompt)
        )
      )
    const reserve = grammarTransfer(openScope, ids, { ...h, seen })!
    expect(reserve.grammar?.phase).toBe('transfer')
    expect(reserve.choices).toBeUndefined()
    const lessons = grammarPractice(openScope, ids, [], 'lesson')
    expect(JSON.stringify(lessons)).not.toContain(reserve.cue)
    for (const patch of [
      { today: '2027-01-02' },
      { firstDay: 'invalid' },
      { online: false },
      { opened: true },
      { seen: [reserve.prompt] },
    ]) {
      expect(
        grammarTransfer(openScope, ids, { ...h, ...patch })
      ).toBeUndefined()
    }
    expect(grammarTransfer(openScope, [], h)).toBeUndefined()
  }
  const cat = grammarPractice(starterScope, ids, [], 'lesson').find(
    g => g.goal === 'cat-article'
  )!
  expect(
    grammarTransfer(starterScope, ids, {
      edition: cat.task.grammar!.edition,
      online: true,
      firstDay: '2026-12-01',
      today: '2026-12-12',
      opened: false,
      seen: ['De poes miauwt hard.'],
    })
  ).toBeUndefined()
})
test('only public edition and phase travel with attempts. Timeout and missing RPC keep local lessons', async () => {
  const ids = await all()
  const events: MiniEvent[] = []
  const round = new MiniRound(
    {
      record: async e => {
        events.push(e)
      },
    },
    starterScope,
    write,
    'web',
    () => 'uuid',
    ids
  )
  round.edit(0, 'schrijf')
  await round.submit()
  expect(events[0]).toMatchObject({ phase: 'lesson', result: 'right' })
  expect(ids).toContain(events[0].edition)
  expect(JSON.stringify(events)).not.toMatch(/personal|schrijf|schrijven/)
  round.next()
  await round.submit('revealed')
  expect(events[1]).toMatchObject({
    phase: 'independent',
    edition: events[0].edition,
  })
  expect(miniView(starterScope, round.snapshot()).explanation).toContain(
    'Ik schrijf een brief.'
  )
  expect(miniDeck(starterScope, write, []).every(t => !t.grammar)).toBe(true)
  const candidates = grammarCandidates(write)
  expect(await activeGrammar(candidates, async () => ['bad', ...ids])).toEqual(
    candidates.split(',')
  )
  expect(await activeGrammar(candidates, async () => [ids[0]])).toEqual([])
  expect(
    await activeGrammar(candidates, async () => {
      throw Error('offline')
    })
  ).toEqual([])
  expect(
    await activeGrammar(
      grammarCandidates({ ...write, dutch_lemma: 'other' }),
      catalog
    )
  ).toEqual([])
  expect(catalog).not.toHaveBeenCalled()
  jest.useFakeTimers()
  try {
    const request = activeGrammar(candidates, () => new Promise(() => {}))
    jest.advanceTimersByTime(2400)
    expect(await request).toEqual([])
  } finally {
    jest.useRealTimers()
  }
})

test.each(['web', 'ios', 'android'] as const)(
  'accepts a whole sentence in a grammar gap on %s',
  async platform => {
    const { task } = grammarPractice(openScope, await all(), [], 'lesson').find(
      g => g.goal === 'children'
    )!
    const record = jest.fn()
    const round = new MiniRound(
      { record },
      openScope,
      [task],
      platform,
      () => 'id'
    )
    for (const answer of [
      'kinderen',
      'de kinderen spelen',
      ' De   kinderen spelen. ',
    ])
      expect(gradeMini(task, [answer])).toEqual([true])
    for (const answer of [
      'het kinderen spelen',
      'de kinderen speelen',
      'de kinderen spelen niet',
      'de kinderen',
    ])
      expect(gradeMini(task, [answer])).toEqual([false])
    round.edit(0, 'de kinderen spelen')
    await round.submit()
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({ result: 'right', matched: 1, attempt: 1 })
    )
    expect(miniView(openScope, round.snapshot())).toMatchObject({
      sentence: 'De kinderen spelen.',
      tried: '',
      solved: true,
    })
    const adj = grammarPractice(openScope, await all(), [], 'independent').find(
      g => g.goal === 'ending'
    )!.task
    for (const value of [
      'kleine',
      'De kleine hond slaapt.',
      ' de KLEINE   hond, slaapt!! ',
    ])
      expect(gradeMini(adj, [value])).toEqual([true])
    expect(gradeMini(adj, ['De klein hond slaapt.'])).toEqual([false])
    const pair = grammarPractice(openScope, await all(), [], 'lesson').find(
      g => g.goal === 'telephone'
    )!.task
    expect(gradeMini(pair, ['ik bel mijn moeder op', ''])).toEqual([true, true])
    expect(gradeMini(pair, ['ik bel mijn moeder op', 'af'])).toEqual([
      false,
      false,
    ])
  }
)
