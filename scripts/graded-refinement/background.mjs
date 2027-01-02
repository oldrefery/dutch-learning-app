// Reviewed, interchangeable present-tense context lines. Reuse an existing
// draft only after exact source, structural and blind-solve checks. Never
// alter its keys. Both solvers and both reviewers see the complete new task.
const settings = [
  ['mother', 'Mijn moeder is ziek.', 'Моя мама болеет.', 'My mother is ill.'],
  [
    'party',
    'Het is zijn verjaardag.',
    'У него день рождения.',
    'It is his birthday.',
  ],
  ['food', 'De koelkast is leeg.', 'Холодильник пуст.', 'The fridge is empty.'],
  [
    'trip',
    'Ik ga naar het buitenland.',
    'Я уезжаю за границу.',
    'I am going abroad.',
  ],
  [
    'school',
    'Het schooljaar is voorbij.',
    'Учебный год закончился.',
    'The school year is over.',
  ],
  [
    'colleague',
    'Onze collega verhuist naar Spanje.',
    'Наш коллега переезжает в Испанию.',
    'Our colleague is moving to Spain.',
  ],
  [
    'bill',
    'Ik heb extra geld bij me.',
    'У меня с собой есть лишние деньги.',
    'I have extra money with me.',
  ],
  [
    'card',
    'Zijn bankpas is kapot.',
    'Его банковская карта сломана.',
    'His bank card is broken.',
  ],
  [
    'market',
    'De bakker heeft geen betaalautomaat.',
    'У пекаря нет платёжного терминала.',
    'The baker has no card machine.',
  ],
  ['coffee', 'Ik ben moe.', 'Я устал.', 'I am tired.'],
  [
    'movie',
    'Het regent buiten.',
    'На улице идёт дождь.',
    'It is raining outside.',
  ],
  ['breakfast', 'De tafel is leeg.', 'Стол пуст.', 'The table is empty.'],
  ['money', 'De huur is hoog.', 'Квартплата высокая.', 'The rent is high.'],
  [
    'health',
    'Zijn vader ligt in het ziekenhuis.',
    'Его отец лежит в больнице.',
    'His father is in hospital.',
  ],
  ['exam', 'De toets is moeilijk.', 'Тест сложный.', 'The test is difficult.'],
]
const sets = {
  'boodschappen doen': ['mother', 'party', 'food'],
  'afscheid nemen': ['trip', 'school', 'colleague'],
  'contant betalen': ['bill', 'card', 'market'],
  'zin hebben in': ['coffee', 'movie', 'breakfast'],
  'zich zorgen maken': ['money', 'health', 'exam'],
}
const roots = {
  gaat: 'gaan',
  vertrekt: 'vertrekken',
  ga: 'gaan',
  verhuist: 'verhuizen',
  regent: 'regenen',
  ligt: 'liggen',
}
export function augment(rows, lines = settings) {
  return rows
    .filter(r => Object.hasOwn(sets, r.w.lemma))
    .map(r => {
      if (
        !r.draft ||
        r.failures.includes(1) ||
        r.notes[0].join() !== 'distinct'
      )
        throw Error('Unverified base')
      const forLanguage = lang =>
        r.draft[lang].map((s, i) => {
          const [, line, ru, en] = lines.find(([k]) => k === sets[r.w.lemma][i])
          const words = line.slice(0, -1).toLowerCase().split(' ')
          if (s.answers.some(tuple => tuple.some(k => words.includes(k))))
            throw Error('Background leaks answer')
          return {
            ...s,
            prompt: line + ' ' + s.prompt,
            cue: (lang === 'ru' ? ru : en) + ' ' + s.cue,
            helpers: [
              ...new Set([...s.helpers, ...words.map(t => roots[t] ?? t)]),
            ],
            requires: [
              ...new Set([
                ...s.requires,
                ...(words.includes('geen') ? ['negative'] : []),
                ...(words.some(t => ['in', 'naar', 'bij'].includes(t))
                  ? ['prepositions']
                  : []),
              ]),
            ],
          }
        })
      return {
        w: { ...r.w, background: true },
        draft: { ru: forLanguage('ru'), en: forLanguage('en') },
      }
    })
}

// The blind solver sees exactly the same prompt and hints. Keep its receipts,
// but render sentence-initial verbs as sentence-initial in the answer key.
export function sentenceCase(scene) {
  const gaps = Array.from(scene.prompt.matchAll(/___/gu), m => m.index)
  const answers = scene.answers.map(tuple =>
    tuple.map((v, i) =>
      /(?:^|[.?!])\s*$/u.test(scene.prompt.slice(0, gaps[i]))
        ? v[0].toUpperCase() + v.slice(1)
        : v
    )
  )
  return { ...scene, answers }
}
export function correctCase(rows) {
  return rows
    .filter(r => r.notes[0].includes('grammar'))
    .map(r => {
      if (
        r.failures.includes(1) ||
        r.notes[0].some(k => !['grammar', 'unique'].includes(k))
      )
        throw Error('Different dispute')
      const ru = r.draft.ru.map(sentenceCase),
        en = r.draft.en.map(sentenceCase)
      if (JSON.stringify(ru) === JSON.stringify(r.draft.ru))
        throw Error('No capitalization change')
      return { w: { ...r.w, caseFix: true }, draft: { ru, en } }
    })
}

// A small, controlled revision with the operational helper vocabulary checked
// before sending any paid job. Re-solve every language after a change of cue.
const supported = [
  [
    'mother',
    'Mijn moeder heeft het druk.',
    'Моя мама занята.',
    'My mother is busy.',
  ],
  [
    'party',
    'Zijn dochter is jarig.',
    'У его дочери день рождения.',
    'It is his daughter’s birthday.',
  ],
  [
    'food',
    'Wij koken voor onze familie.',
    'Мы готовим для своей семьи.',
    'We cook for our family.',
  ],
  [
    'trip',
    'Mijn trein vertrekt.',
    'Мой поезд отправляется.',
    'My train is leaving.',
  ],
  [
    'school',
    'De docent verhuist.',
    'Учитель переезжает.',
    'The teacher is moving.',
  ],
  [
    'colleague',
    'Onze collega gaat op vakantie.',
    'Наш коллега уезжает в отпуск.',
    'Our colleague is going on holiday.',
  ],
]
export function constrained(rows) {
  const selected = rows.filter(r =>
    ['boodschappen doen', 'afscheid nemen'].includes(r.w.lemma)
  )
  if (selected.length !== 2) throw Error('Missing candidates')
  const revised = structuredClone(selected)
  const departure = revised.find(r => r.w.lemma === 'afscheid nemen')
  for (const lang of ['ru', 'en']) {
    const s = departure.draft[lang][0]
    if (s.prompt !== 'Ik ___ voor de reis afscheid ___ mijn familie.')
      throw Error('Different source')
    s.prompt = 'Ik ___ afscheid ___ mijn familie.'
    s.helpers = s.helpers.filter(t => !['voor', 'de', 'reis'].includes(t))
    s.cue =
      lang === 'ru'
        ? 'Я прощаюсь со своей семьёй.'
        : 'I say goodbye to my family.'
  }
  return augment(revised, supported).map(({ w, draft }) => ({
    w: { ...w, caseFix: true, constrained: true },
    draft: { ru: draft.ru.map(sentenceCase), en: draft.en.map(sentenceCase) },
  }))
}
