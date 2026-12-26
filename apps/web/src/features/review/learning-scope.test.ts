import {
  adaptiveDeck,
  dailyReviews,
  buildVocabularyPracticeQuestions,
  materialVersion,
  availableExercises,
  changeTopic,
  changeKnowledge,
  scopeArticles,
  openScope,
  starterScope,
  prepositionSessionKey,
  newPrepositionPractice,
  scopePrepositions,
  preparePrepositionMaterial,
  selectPrepositionDeck,
  personalProgress,
  PrepositionSession,
  selectSpellingMaterial,
  prepareSpellingMaterial,
  reviewExample,
  LearningProfile,
  scopeStorageKey,
  type LearningScope,
  type ScopeExchange,
  admits,
  learningInsights,
  todaySkills,
  practiceThemes,
  type SpellingWord,
} from '@woordenaar/domain'

const cat = {
  word_id: 'cat',
  dutch_lemma: 'kat',
  part_of_speech: 'noun',
  article: 'de',
  preposition: null,
  translations: { ru: ['кошка'], en: ['cat'] },
  examples: [{ nl: 'Ik heb een kat gezien.' }, { nl: 'De kat slaapt.' }],
} satisfies SpellingWord
const verb = {
  ...cat,
  word_id: 'wait',
  article: null,
  dutch_lemma: 'wachten',
  part_of_speech: 'verb',
  preposition: 'op',
  examples: [
    { nl: 'Ik wachtte op de bus.' },
    { nl: 'We moesten even wachten op de kelner.' },
  ],
}
const words = [cat, verb]
const all = preparePrepositionMaterial(words)
const scope = starterScope
const today = '2026-03-08'
const day = '2026-03-01'
const missed = { day, correct: false, word_id: 'prepositions:wachten-op' }
const state = () => newPrepositionPractice()
function memory() {
  const map = new Map<string, string>()
  return {
    map,
    read: async (k: string) => map.get(k) ?? null,
    write: async (k: string, v: string) => {
      map.set(k, v)
    },
  }
}
test('checks the complete unmasked form, sense, role and prerequisites', () => {
  const example = { nl: 'Ik heb een kat.' }
  expect(reviewExample(scope, 'kat', [example])?.nl).toBe(example.nl)
  expect(reviewExample(scope, 'bos', [example])).toBeUndefined()
  expect(
    reviewExample(changeTopic(scope, 'articles', 0), 'kat', [example])
  ).toBeUndefined()
  const forest = [{ nl: 'Ik zie het bos.' }]
  expect(reviewExample(scope, 'bos', forest, 'букет')).toBeUndefined()
  expect(reviewExample(scope, 'bos', forest, 'лес')?.nl).toBe(forest[0].nl)
  const seen = { nl: 'Ik heb een kat gezien.' }
  const perfect = changeTopic(scope, 'perfect', 2)
  expect(reviewExample(scope, 'kat', [seen])).toBeUndefined()
  expect(reviewExample(perfect, 'kat', [seen])?.nl).toBe(seen.nl)
  expect(perfect.topics.past).toBe(0)
  expect(
    reviewExample(scope, 'kat', [{ nl: 'Ik heb een kat. Wij gingen weg.' }])
  ).toBeUndefined()
  const task = {
    target: 'prepositions',
    requires: ['present'],
    role: 'lesson',
    format: 'word',
    language: 'ru',
    version: materialVersion,
    support: 'hint',
    reviewed: true,
  } as const
  const study = changeTopic(scope, 'prepositions', 1)
  expect(admits(study, task)).toBe(true)
  expect(admits(study, { ...task, role: 'transfer' })).toBe(false)
  expect(admits(scope, { ...task, requires: ['modal'] })).toBe(false)
  expect(admits(scope, { ...task, reviewed: false })).toBe(false)
  expect(admits(scope, { ...task, language: 'en' })).toBe(false)
  expect(admits(scope, { ...task, version: 'old' })).toBe(false)
  expect(admits(scope, { ...task, format: 'sentence' })).toBe(false)
})
test('no English substitute, no unsafe variants or new ambiguity after removing contexts', () => {
  const spelling = prepareSpellingMaterial([
    cat,
    {
      ...cat,
      word_id: 'a',
      dutch_lemma: 'appel',
      translations: { en: ['apple'] },
    },
  ])
  expect(selectSpellingMaterial(spelling, scope)).toMatchObject([
    { prompt: 'кошка', context: '… slaapt.' },
  ])
  const other = { ...cat, word_id: 'other', dutch_lemma: 'poes', examples: [] }
  expect(
    selectSpellingMaterial(
      prepareSpellingMaterial([{ ...cat, examples: [] }, other]),
      scope
    )
  ).toEqual([])
  expect(
    scopeArticles(
      [
        {
          id: 'x',
          answer: 'het',
          prompt: '___ huis was groot',
          options: ['de', 'het'],
          explanation: 'het huis was groot',
        },
      ],
      scope
    )
  ).toEqual([])
})
test('personal, thematic, D+1 and D+7 stay within the same profile', () => {
  const material = scopePrepositions(all, scope)
  const history = state()
  history.goals['wachten-op'] = {
    seen: ['ik wacht ___ de bus'],
    first: { ...missed, method: 'choice', material: 'personal' },
  }
  const [q] = selectPrepositionDeck(material, history, today).questions
  expect(q).toMatchObject({ mode: 'choice', sentence: 'Ik wacht op de bus.' })
  expect(material.reserves['wachten-op']).toEqual([])
  expect(practiceThemes(material)).not.toContain('work')
  const personal = { prepositions: material, articles: [], spelling: [] }
  expect(
    adaptiveDeck(personal, [], [missed], '2026-03-02').deck[0].prompt
  ).toEqual('Ik wacht ___ de bus.')
  expect(
    personalProgress(personal, [], [missed], today).items[0].question.cue
  ).toContain('ждать')
  const broad = changeTopic(
    changeTopic(changeTopic(scope, 'past', 2), 'modal', 2),
    'plural',
    2
  )
  expect(
    scopePrepositions(all, broad).personal['wachten-op'].map(r => r.prompt)
  ).not.toContain('We moesten even wachten ___ de kelner.')
  const advanced = changeKnowledge(broad, 'necessity', 2)
  expect(
    scopePrepositions(all, advanced).personal['wachten-op'].map(r => r.prompt)
  ).toContain('We moesten even wachten ___ de kelner.')
  expect(
    scopePrepositions(all, changeTopic(advanced, 'modal', 1)).personal[
      'wachten-op'
    ].map(r => r.prompt)
  ).not.toContain('We moesten even wachten ___ de kelner.')
})
test('the weekly reserve requires independent mastery and a distinct, unseen prompt', () => {
  const history = state()
  history.goals['rekenen-op'] = {
    seen: ['je kunt ___ mijn hulp rekenen'],
    first: { ...missed, method: 'choice', material: 'theme' },
  }
  const enabled = changeTopic(scope, 'modal', 2)
  const known = [
    {
      ...cat,
      dutch_lemma: 'team',
      translations: { ru: ['команда'] },
      repetition_count: 1,
    },
    {
      ...cat,
      dutch_lemma: 'steun',
      translations: { ru: ['поддержка'] },
      repetition_count: 1,
    },
  ]
  const get = (profile: LearningScope, pool = known) =>
    selectPrepositionDeck(
      scopePrepositions(preparePrepositionMaterial(pool), profile),
      history,
      today,
      'work'
    ).questions.find(q => q.goalId === 'rekenen-op')
  expect(get(scope)).toBeUndefined()
  expect(get(changeTopic(enabled, 'prepositions', 1))?.mode).toBe('choice')
  expect(get(enabled, [])?.mode).toBe('choice')
  expect(get(enabled, known.slice(0, 1))?.mode).toBe('choice')
  expect(get(enabled)).toMatchObject({
    mode: 'recall',
    prompt: 'Mijn team rekent ___ mijn steun.',
  })
  history.goals['rekenen-op'].seen.push('mijn team rekent ___ mijn steun')
  expect(get(enabled)?.mode).toBe('choice')
})
test('recommendations and due totals hide restricted goals but retain history', () => {
  const ids = new Set(
    availableExercises(words, changeTopic(scope, 'prepositions', 0))
  )
  expect(ids.has('spelling:cat')).toBe(true)
  expect(ids.has(missed.word_id)).toBe(false)
  expect(todaySkills([], [missed], today, ids).remaining).toEqual([])
  const history = {
    spelling: [],
    skills: [
      missed,
      { ...missed, day: '2026-03-03' },
      { ...missed, day: '2026-03-04' },
    ],
    target: 5 as const,
    activity: [],
    local: false,
    incomplete: false,
  }
  const report = learningInsights(history, [], today, 30, 0, ids)
  expect(
    report.trends.find(r => r.skill === 'prepositions')?.current.total
  ).toBe(3)
  expect(report.next.route).not.toBe('today')
  expect(
    learningInsights(
      history,
      [],
      today,
      30,
      0,
      new Set(availableExercises(words, scope))
    ).next.route
  ).toBe('today')
})
test('old sessions cannot reopen a closed prompt, even on a different revision with the same person', async () => {
  const storage = memory()
  const lesson = (profile?: LearningScope) =>
    new PrepositionSession(
      'owner',
      scopePrepositions(all, profile, 3),
      storage,
      'legacy',
      () => 'id'
    )
  const legacy = lesson()
  await legacy.load()
  await legacy.start()
  const raw = JSON.parse(storage.map.get(prepositionSessionKey('owner'))!)
  expect(raw.run.questions[0].prompt).toMatch(/wachtte|moesten/)
  const newer = lesson(scope)
  await newer.load()
  expect(newer.getSnapshot().lesson?.run).toBeUndefined()
  expect(newer.getSnapshot().lesson?.progress.goals).toEqual(raw.progress.goals)
  await newer.start()
  expect(newer.getSnapshot().lesson?.progress.active?.question.prompt).toBe(
    'Ik wacht ___ de bus.'
  )
})
function server() {
  let revision = 0
  let profile: LearningScope | null = null
  const request: ScopeExchange = async (owner, _, write) => {
    const conflict = !!write && write.revision !== revision
    if (write && !conflict) {
      revision++
      profile = write.profile
    }
    return { owner, profile, revision, conflict }
  }
  return request
}
test('stale device cannot enable another topic over a tighter profile', async () => {
  const request = server()
  const a = new LearningProfile('a', memory(), request)
  const b = new LearningProfile('a', memory(), request)
  await Promise.all([a.refresh(), b.refresh()])
  const strict = changeTopic(scope, 'articles', 0)
  await a.save(strict, 0)
  await b.save(openScope, 0)
  expect(b.snapshot()).toMatchObject({ status: 'conflict', profile: strict })
  await a.refresh()
  expect(a.snapshot().profile).toEqual(strict)
})
test('offline narrowing survives restart, rejects widening, then syncs before the next task', async () => {
  const request = server()
  const store = memory()
  let online = true
  const connect = () =>
    new LearningProfile('a', store, (...args) => {
      if (!online) throw Error('offline')
      return request(...args)
    })
  const first = connect()
  await first.save(openScope, 0)
  expect(first.snapshot().profile.mode).toBe('open')
  online = false
  const strict = changeTopic(scope, 'articles', 0)
  await first.save(strict, 1)
  expect(first.snapshot().status).toBe('pending')
  const second = connect()
  await second.refresh()
  expect(second.snapshot().profile).toEqual(strict)
  await second.save(openScope, 1)
  expect(second.snapshot().profile).toEqual(strict)
  online = true
  await second.refresh()
  expect(second.snapshot().profile).toEqual(strict)
  const other = connect()
  await other.refresh()
  await other.save(changeTopic(strict, 'present', 0), other.snapshot().revision)
  const next = jest.fn()
  await second.before(next)
  expect(next).not.toHaveBeenCalled()
  expect(second.snapshot().profile.topics.present).toBe(0)
  expect(store.map.has(scopeStorageKey('b'))).toBe(false)
})
test('broken storage cannot re-enable a topic this device has disabled', async () => {
  const store = memory()
  const profile = new LearningProfile('a', store, server())
  await profile.save(changeTopic(scope, 'articles', 0), 0)
  store.map.set(scopeStorageKey('a'), '{corrupt')
  await profile.refresh()
  expect(profile.snapshot().status).toBe('error')
  expect(profile.snapshot().profile.topics.articles).toBe(0)
})
test('bad owner, missing server and unknown device stay restricted', async () => {
  const store = memory()
  const bad = new LearningProfile('a', store, async () => ({
    owner: 'b',
    revision: 4,
    profile: openScope,
    conflict: false,
  }))
  await bad.save(openScope, 0)
  expect(bad.snapshot().profile).toEqual(scope)
  expect(store.map.size).toBe(0)
})

test.each([0, 1, 2, 6, 300])(
  'selecting 5 from %i due cards leaves the source and personal schedule untouched',
  n => {
    const due = Array.from({ length: n }, (_, i) => ({
      ...cat,
      word_id: String(i),
      nextReviewDate: '2026-03-01',
      repetitionCount: i,
      easinessFactor: 2.5,
      lastReviewedAt: null,
    }))
    const before = JSON.stringify(due)
    const selected = dailyReviews(due, 5, w => w)
    expect(new Set(selected).size).toBe(Math.min(n, 5))
    expect(selected[0]).toBe(due[0])
    for (const w of selected)
      expect(reviewExample(scope, w.dutch_lemma, w.examples)?.nl).toBe(
        'De kat slaapt.'
      )
    expect(JSON.stringify(due)).toBe(before)
  }
)

test('short lesson reports no permitted material separately from caught up', () => {
  const articles = scopeArticles(
    buildVocabularyPracticeQuestions([cat], 'articles'),
    scope
  )
  const material = {
    articles,
    spelling: [],
    prepositions: scopePrepositions(preparePrepositionMaterial([]), scope),
  }
  const empty = adaptiveDeck({ ...material, articles: [] }, [], [], today)
  expect(empty.available).toBe(false)
  const task = adaptiveDeck(material, [], [], today)
  expect(task.deck).toHaveLength(1)
  const done = adaptiveDeck(
    material,
    [],
    [{ day: today, word_id: task.deck[0].wordId, correct: true }],
    today
  )
  expect(done.available).toBe(true)
  expect(done.deck).toHaveLength(0)
  const excluded = changeTopic(scope, 'articles', 0)
  expect(
    adaptiveDeck(
      { ...material, prepositions: scopePrepositions(all, excluded) },
      [],
      [],
      today
    ).available
  ).toBe(false)
})
