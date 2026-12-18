import {
  buildPrepositionDeck,
  PrepositionSession,
  preparePrepositionMaterial,
  isLegacyPracticePilot,
  importPrepositionHistory,
  newPrepositionPractice,
  openPrepositionQuestion,
  prepositionCatalog,
  prepositionDelivery,
  showPrepositionHint,
  submitPrepositionAnswer,
  type PrepositionPracticeState,
  type VocabularyPracticeWord,
} from '@woordenaar/domain'
import pack from '@woordenaar/content'

const word = (
  word_id: string,
  dutch_lemma: string,
  example: string,
  preposition: string | null = null
): VocabularyPracticeWord => ({
  word_id,
  dutch_lemma,
  preposition,
  part_of_speech: preposition ? 'verb' : 'noun',
  article: null,
  examples: [{ nl: example }],
})
const mine = [
  word('1', 'trein', 'De trein komt om acht uur.'),
  word('2', 'wachten', 'Ik wacht op mijn vriend.', 'op'),
]
const firstDay = '2026-03-23'
const week = '2026-03-30'
const fresh = newPrepositionPractice
const recall = (state: PrepositionPracticeState, day = week) =>
  buildPrepositionDeck(mine, state, day).questions.find(
    q => q.goalId === 'wachten-op'
  )!
const choice = recall(fresh(), firstDay)
const started = () =>
  submitPrepositionAnswer(
    openPrepositionQuestion(fresh(), choice, 'a'),
    'a',
    'op',
    firstDay
  )

test('catalog masks one token, all alternatives are distinct, introductory A1 material comes from the source, reserves are new', () => {
  const ids = new Set<string>()
  for (const goal of prepositionCatalog) {
    expect(ids.has(goal.id)).toBe(false)
    ids.add(goal.id)
    expect(goal.options.filter(p => p === goal.answer)).toHaveLength(1)
    expect(new Set(goal.options).size).toBe(goal.options.length)
    const prompts = [...goal.examples.map(([, p]) => p), ...goal.reserve]
    expect(new Set(prompts).size).toBe(prompts.length)
    for (const p of prompts) expect(p.split('___')).toHaveLength(2)
    for (const [source, prompt] of goal.examples) {
      if (!source.startsWith('a1:')) continue
      const entry = pack.entries.find(e => e.dutch_lemma === source.slice(3))
      expect(entry?.examples.map(e => e.nl)).toContain(
        prompt.replace('___', goal.answer)
      )
    }
    expect(goal.reserve.length).toBeGreaterThanOrEqual(2)
  }
})

test('personal choices precede optional topic supplementation, including an exhausted or empty library', () => {
  const empty = fresh()
  expect(buildPrepositionDeck([], empty, firstDay)).toEqual({
    personalCount: 0,
    questions: [],
  })
  const demo = buildPrepositionDeck([], empty, firstDay, 'travel').questions
  expect(demo.length).toBeGreaterThan(0)
  expect(demo.every(q => q.source === 'theme')).toBe(true)
  const words = [...mine, word('3', 'bus', 'Ik wacht op mijn vriend.')]
  expect(buildPrepositionDeck(words, empty, firstDay).questions).toHaveLength(2)
  const mix = buildPrepositionDeck(words, empty, firstDay, 'work')
  expect(mix.questions).toHaveLength(5)
  expect(mix.personalCount).toBe(2)
  expect(
    mix.questions.slice(0, 2).every(q => q.source === 'personal-example')
  ).toBe(true)
  expect(mix.questions.slice(2).every(q => q.source === 'theme')).toBe(true)
  expect(new Set(mix.questions.map(q => q.goalId)).size).toBe(5)
  const all = prepositionCatalog.map(g =>
    word(g.id, 'ander woord', g.examples[0][1].replace('___', g.answer))
  )
  const big = buildPrepositionDeck([...all, ...all], empty, firstDay, 'work')
  expect(big.personalCount).toBe(prepositionCatalog.length)
  expect(big.questions).toHaveLength(5)
  expect(big.questions.every(q => q.source === 'personal-example')).toBe(true)
})

test('matches learner examples, senses and an internal preposition in another lemma; rejects ambiguity, particles and substrings', () => {
  const questions = (...words: VocabularyPracticeWord[]) =>
    buildPrepositionDeck(words, fresh(), firstDay).questions
  expect(questions(mine[1])[0]).toMatchObject({
    prompt: 'Ik wacht ___ mijn vriend.',
    wordId: '2',
  })
  expect(
    questions(
      word(
        'n',
        'inloggen',
        'Ik log elke ochtend om acht uur in op mijn computer.'
      )
    )[0]
  ).toMatchObject({
    goalId: 'clock-time',
    prompt: 'Ik log elke ochtend ___ acht uur in op mijn computer.',
  })
  expect(questions(word('v', 'wachten', '', 'op'))[0]).toMatchObject({
    source: 'personal-expression',
    goalId: 'wachten-op',
  })
  expect(questions(word('v', 'denken', '', 'over'))).toEqual([])
  for (const text of [
    'Ik praat met mijn collega.',
    'We gaan op pad.',
    'Ik wacht op het perron.',
    'Het uurwerk zoemt.',
    'Ik luister naar muziek op weg naar huis.',
    'Ik wachtte tot de bus stopte.',
  ]) {
    expect(questions(word('n', 'ander woord', text))).toEqual([])
  }
})

test.each([
  ['2026-03-29', 'choice'],
  [week, 'recall'],
  ['2026-03-31', 'recall'],
  ['2026-04-15', 'recall'],
])('a local date %s yields %s across the DST transition', (day, mode) => {
  expect(recall(started(), day).mode).toBe(mode)
})

test('a different situation has priority; committing the first answer and retries are idempotent', () => {
  let state = started()
  const deck = buildPrepositionDeck(mine, state, week)
  const q = deck.questions[0]
  expect(q).toMatchObject({
    goalId: 'wachten-op',
    mode: 'recall',
    contextSource: 'weekly-reserve',
  })
  expect(q.prompt).not.toBe(choice.prompt)
  state = openPrepositionQuestion(state, q, 'b')
  expect(submitPrepositionAnswer(state, 'b', ' ', week)).toBe(state)
  expect(submitPrepositionAnswer(state, 'a', 'op', week)).toBe(state)
  state = submitPrepositionAnswer(state, 'b', '  OP  ', week)
  expect(state.goals[q.goalId].transfer).toMatchObject({
    correct: true,
    method: 'typed',
  })
  expect(submitPrepositionAnswer(state, 'b', 'over', week)).toBe(state)
  const another = openPrepositionQuestion(state, deck.questions[1], 'c')
  expect(openPrepositionQuestion(another, q, 'b')).toBe(another)
  expect(recall(state, '2026-04-01').mode).toBe('choice')
})

test('hint survives restart, wrong first answer survives retry; demo results keep their origin', () => {
  const q = recall(started())
  let state = showPrepositionHint(
    openPrepositionQuestion(started(), q, 'b'),
    'b'
  )
  state = JSON.parse(JSON.stringify(state))
  expect(state.active?.hinted).toBe(true)
  state = submitPrepositionAnswer(state, 'b', 'naar', week)
  expect(state.goals['wachten-op'].transfer).toEqual({
    day: week,
    correct: false,
    method: 'hint',
    material: 'personal',
  })
  expect(submitPrepositionAnswer(state, 'b', 'op', week)).toBe(state)
  const demo = buildPrepositionDeck([], fresh(), firstDay, 'travel')
    .questions[0]
  const graded = submitPrepositionAnswer(
    openPrepositionQuestion(fresh(), demo, 'demo'),
    'demo',
    demo.answer,
    firstDay
  )
  expect(graded.active?.result?.material).toBe('theme')
})

test('already-owned and previously opened reserve sentences cannot be counted as new; fall back to ordinary review', () => {
  const initial = started()
  const [first, second] = prepositionCatalog.find(
    g => g.id === 'wachten-op'
  )!.reserve
  const words = [...mine, word('extra', 'antwoord', first.replace('___', 'op'))]
  const next = buildPrepositionDeck(words, initial, week).questions[0]
  expect(next.prompt).toBe(second)
  const abandoned = openPrepositionQuestion(initial, next, 'b')
  expect(
    buildPrepositionDeck(words, abandoned, week).questions.find(
      q => q.goalId === 'wachten-op'
    )?.mode
  ).toBe('choice')
  expect(abandoned.goals['wachten-op'].transfer).toBeUndefined()
})

test('legacy history restores original timing without credit for a same-sentence week result', () => {
  const old = {
    'prepositions:2:op': {
      first: { date: firstDay, correct: false },
      latest: { date: week, correct: true },
      afterWeek: { date: week, correct: true },
    },
  }
  const state = importPrepositionHistory(fresh(), old, mine)
  expect(state.goals['wachten-op'].first?.correct).toBe(false)
  expect(state.goals['wachten-op'].transfer).toBeUndefined()
  expect(recall(state).mode).toBe('recall')
  expect(importPrepositionHistory(state, old, mine)).toEqual(state)
  expect(old['prepositions:2:op'].afterWeek.correct).toBe(true)
})

test('every topic uses a reviewed sentence for its own subject', () => {
  for (const goal of prepositionCatalog) {
    for (const source of Object.values(goal.topics)) {
      expect(goal.examples.some(([id]) => id === source)).toBe(true)
    }
  }
  const clock = (theme: 'work' | 'travel') =>
    buildPrepositionDeck([], fresh(), firstDay, theme).questions.find(
      q => q.goalId === 'clock-time'
    )
  expect(clock('work')?.prompt).toContain('computer')
  expect(clock('travel')?.prompt).toContain('trein')
})

test('changing the lead-in, punctuation or a single noun does not make a familiar clause new', () => {
  const similar = word(
    'other',
    'pakket',
    'We moeten thuis, op de pakketbezorger wachten!'
  )
  const q = buildPrepositionDeck([...mine, similar], started(), week)
    .questions[0]
  expect(q.mode).toBe('recall')
  expect(q.prompt).not.toContain('postbode')
})

test('references to the legacy question retain the first answer when the old POS is absent', () => {
  const old = {
    'prepositions:2:op': {
      first: { date: firstDay, correct: true },
      latest: { date: firstDay, correct: true },
    },
  }
  const legacyWord: VocabularyPracticeWord = {
    ...mine[1],
    part_of_speech: null,
  }
  const state = importPrepositionHistory(fresh(), old, [legacyWord])
  expect(state.goals['wachten-op'].first?.day).toBe(firstDay)
})

test('keeps an authored weekly item out of introductory extraction and preserves actual learner wording', () => {
  const q = buildPrepositionDeck(
    [word('thanks', 'bedankje', 'Bedankt voor de mooie bloemen!')],
    fresh(),
    firstDay
  )
  expect(q.personalCount).toBe(0)
  const [sentence] = buildPrepositionDeck(
    [word('x', 'trein', 'De trein vertrekt om negen uur!')],
    fresh(),
    firstDay
  ).questions
  expect(sentence).toMatchObject({
    prompt: 'De trein vertrekt ___ negen uur!',
    sentence: 'De trein vertrekt om negen uur!',
    contextSource: 'saved-example',
    difficulty: 'unrated',
  })
})

test('a failed write is retried once and an outdated screen cannot replace a saved answer', async () => {
  const values = new Map<string, string>()
  const material = preparePrepositionMaterial(mine)
  const storage = {
    read: async (key: string) => values.get(key) ?? null,
    write: jest.fn(async (key: string, value: string) => {
      values.set(key, value)
    }),
  }
  const session = () =>
    new PrepositionSession('local', material, storage, 'legacy', () => 'lesson')
  const first = session()
  const other = session()
  await first.load()
  await first.start()
  await other.load()
  storage.write.mockRejectedValueOnce(new Error('Storage unavailable'))
  await first.answer('op')
  expect(first.getSnapshot().error).toBe('write')
  await first.retry()
  await other.answer('van')
  expect(other.getSnapshot().error).toBe('changed')
  await other.retry()
  const { progress } = other.getSnapshot().lesson!
  expect(Object.keys(progress.completed)).toEqual(['lesson/0'])
  expect(progress.active?.result).toMatchObject({
    correct: true,
    method: 'choice',
  })
  expect(values.has('legacy')).toBe(false)
})

test('only the dedicated pilot backend keeps its original practice', () => {
  expect(
    isLegacyPracticePilot('https://rvxykehwxjxfqckybtdg.supabase.co/')
  ).toBe(true)
  expect(isLegacyPracticePilot('https://example.supabase.co')).toBe(false)
})

test('pilot QA sync requires an explicit mode and the exact signed-in QA account', () => {
  const pilot = 'https://rvxykehwxjxfqckybtdg.supabase.co'
  const owners = 'qa-ios, qa-android '
  expect(prepositionDelivery(pilot, 'qa-sync', 'qa-android', owners)).toBe(
    'sync'
  )
  expect(prepositionDelivery(pilot, 'qa-sync', 'qa', owners)).toBe('legacy')
  expect(prepositionDelivery(pilot, 'qa-sync', 'qa-ios')).toBe('legacy')
  expect(prepositionDelivery(pilot, 'sync', 'qa-ios', owners)).toBe('legacy')
  expect(prepositionDelivery(pilot, 'legacy', 'qa-ios', owners)).toBe('legacy')
  expect(
    prepositionDelivery(
      'https://another.supabase.co',
      'qa-sync',
      'qa-ios',
      owners
    )
  ).toBe('local')
})

test('keeps unsynced progress visible through local saves, distinguishes a failed answer, and retries once', async () => {
  const values = new Map<string, string>()
  const storage = {
    read: async (key: string) => values.get(key) ?? null,
    write: jest.fn(async (key: string, value: string) => {
      values.set(key, value)
    }),
  }
  let online = false
  const session = new PrepositionSession(
    'local-recovery',
    preparePrepositionMaterial(mine),
    storage,
    'legacy',
    () => 'recovery',
    async (_owner, goals) => {
      if (!online) throw new Error('offline')
      return goals
    }
  )
  await session.load()
  expect(session.getSnapshot().offline).toBe(true)
  await session.start()
  expect(session.getSnapshot().offline).toBe(true)
  storage.write.mockRejectedValueOnce(new Error('disk full'))
  await session.answer('op')
  expect(session.getSnapshot()).toMatchObject({
    error: 'write',
    unsavedAnswer: true,
  })
  const writes = storage.write.mock.calls.length
  await Promise.all([session.retry(), session.retry()])
  expect(storage.write).toHaveBeenCalledTimes(writes + 1)
  expect(session.getSnapshot().offline).toBe(true)
  expect(session.getSnapshot().error).toBeUndefined()
  online = true
  await session.sync()
  expect(session.getSnapshot().offline).toBe(false)
  expect(Object.keys(session.getSnapshot().lesson!.progress.completed)).toEqual(
    ['recovery/0']
  )
})

test.each([
  [
    'zich ontfermen',
    'over',
    'Zij ontfermde zich over de hondjes.',
    'Zij ontfermde zich ___ de hondjes.',
  ],
  [
    'zich kenmerken',
    'door',
    'Deze regio kenmerkt zich door haar heuvels.',
    'Deze regio kenmerkt zich ___ haar heuvels.',
  ],
])(
  'offers %s in personal examples, expressions and a fresh weekly recall',
  (lemma, answer, example, masked) => {
    const words = [word('one', lemma, example, answer)]
    const first = buildPrepositionDeck(words, fresh(), firstDay).questions[0]
    expect(first).toMatchObject({
      source: 'personal-example',
      mode: 'choice',
      prompt: masked,
      answer,
    })
    expect(
      buildPrepositionDeck([word('two', lemma, '', answer)], fresh(), firstDay)
        .questions[0]
    ).toMatchObject({ source: 'personal-expression', answer })
    const state = submitPrepositionAnswer(
      openPrepositionQuestion(fresh(), first, 'intro'),
      'intro',
      answer,
      firstDay
    )
    const next = buildPrepositionDeck(words, state, week).questions[0]
    expect(next.mode).toBe('recall')
    expect(next.prompt).not.toBe(first.prompt)
    const result = submitPrepositionAnswer(
      openPrepositionQuestion(state, next, 'next'),
      'next',
      answer,
      week
    )
    expect(result.goals[first.goalId].transfer).toMatchObject({
      method: 'typed',
      correct: true,
    })
  }
)
