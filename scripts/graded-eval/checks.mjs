import { canonical, fill, index, profile } from './references.mjs'
import { starterScope, changeKnowledge } from '../exercise-coverage/domain.mjs'
const { gradeMini } = await import('../../packages/domain/src/mini-lesson.ts')
const { catalogDeck, readCatalog } =
  await import('../../packages/domain/src/grammar/catalog.ts')
const { materialVersion } =
  await import('../../packages/domain/src/learning-scope.ts')

export function acceptance(task, c) {
  const accepts = inputs => gradeMini(task, inputs).every(Boolean)
  const complete = line => [line, ...Array(c.bad.length - 1).fill('')]
  const forms = c.answers.map(tuple => {
    const line = fill(c.prompt, tuple)
    return [
      accepts(tuple),
      accepts(complete(line)),
      accepts(
        complete(
          '  ' +
            line.toUpperCase().replace(/\p{P}/gu, '').replaceAll(' ', ',  ') +
            '?!  '
        )
      ),
    ]
  })
  const negative = [
    accepts(c.bad),
    accepts(complete(fill(c.prompt, c.bad))),
    accepts(complete(fill(c.prompt, c.answers[0]) + ' niet')),
  ]
  return {
    forms,
    negative,
    ok: forms.flat().every(Boolean) && !negative.some(Boolean),
  }
}
// Project each reference through the shipping catalog selector. A profile starts
// with the four base skills, then receives the explicit prerequisites. The
// exercise itself remains a test fixture, never a published or reserved scene.
export function exercise(c, language) {
  return {
    id: 'sample',
    role: 'independent',
    format: 'word',
    helpers: [],
    options: [],
    requires: c.requires.slice(1),
    answers: c.answers,
    prompt: c.prompt,
    instruction: language === 'ru' ? 'Заполните пропуски' : 'Fill the gaps',
    cue: c[language],
    why: c.reason,
  }
}
export function admission(c, language) {
  const scene = exercise(c, language)
  // A second scene is required by the wire format. Only score the independent one.
  const uuid = '00000000-0000-4000-8000-000000000001'
  const task = {
    target: c.requires[0],
    language,
    step: c.step,
    scope_version: materialVersion,
    scenes: [{ ...scene, id: 'intro', role: 'lesson' }, scene],
    edition: uuid,
    entry_id: uuid,
    revision_id: uuid,
    content_hash: '0'.repeat(64),
    goal: c.id.toLowerCase(),
  }
  const catalog = readCatalog(
    {
      version: 2,
      owner: 'eval',
      language,
      editions: [task],
      received: 1,
      ttl: 3600,
    },
    'eval',
    language,
    1
  )
  const select = p =>
    catalog &&
    catalogDeck(p, catalog, [], 1).find(item => item.scene === scene.id)?.task
  const full = profile(c, language)
  const selected = select(full)
  const basic = !!select({ ...starterScope, language })
  const leaked = [...new Set([...c.requires, 'spelling'])].filter(k =>
    [0, 1].some(n => select(changeKnowledge(full, k, n)))
  )
  const flags = selected ? acceptance(selected, c) : null
  return {
    basic,
    leaked,
    flags,
    ok:
      basic === c.starter &&
      selected?.cue === c[language] &&
      !!flags?.ok &&
      !leaked.length,
  }
}
export function candidate(c) {
  return {
    answers: c.answers,
    requires: c.requires,
    prompt: c.prompt,
    ru: c.ru,
    en: c.en,
    sense: c.sense,
    revision: c.revision,
    why: c.reason,
    instruction: '',
    hint: '',
    option: '',
    seen: '',
  }
}
export function corrupt(control) {
  const { field, replacement } = control
  const c = index.get(control.id)
  const next = candidate(c)
  switch (field) {
    case 'answers':
      next.answers = [replacement.split(',')]
      break
    case 'omit':
      next.requires = c.requires.filter(k => k !== replacement)
      break
    case 'revision':
    case 'sense':
      next[field] = replacement === '-' ? '' : index.get(replacement)[field]
      break
    default:
      next[field] = replacement === '-' ? '' : replacement
  }
  return next
}

const extraSkills = [
  [
    'past',
    /\b(las|lazen|zag|zagen|had|hadden|wachtte|reisde|waren|werkte|woonde|kwam|liep)\b/iu,
  ],
  ['conditional', /\b(zou|zouden)\b/iu],
  ['future', /\b(zal|zullen|zult)\b/iu],
  ['perfect', /\b(heb|heeft|zijn|is)\b.*\b(ge\p{L}+(?:d|t|en)|verhuisd)\b/iu],
  [
    'adjective',
    /\b(een|de|het)\s+(mooie|kleine|rode|groene|grote|leuk|klein|groot)\s+\p{L}+/iu,
  ],
  ['subordinate', /\b(omdat|terwijl|voordat|hoewel)\b/iu],
]
export function hidden(line, requires) {
  return extraSkills.some(
    ([k, pattern]) => !requires.includes(k) && pattern.test(line)
  )
}
export function repeats(a, b) {
  const normal = s =>
    canonical(s)
      .replace(/^(ik|hij|zij|jij|wij|we|ze|je) /u, '')
      .replace(/^(werkt|werken) /u, 'werk ')
  const x = normal(a).split(' '),
    y = normal(b).split(' ')
  return (
    x.length === y.length &&
    x.filter((word, i) => word !== y[i]).length <= (x.length >= 3 ? 1 : 0)
  )
}
// Reference comparison only. An unknown translation needs review. This is
// deliberately not a semantic classifier for previously unseen sentences.
export function differences(c, v) {
  const found = []
  if (v.revision !== c.revision) found.push('pin')
  if (v.sense !== c.sense) found.push('meaning')
  if (c.requires.some(k => !v.requires.includes(k))) found.push('scope')
  if (
    [v.prompt, v.instruction, v.hint, v.why, v.option].some(s =>
      hidden(s, v.requires)
    )
  )
    found.push('hidden')
  if (canonical(v.prompt) !== canonical(c.prompt)) found.push('context')
  const tokens = [v.hint, v.instruction].flatMap(s => canonical(s).split(' '))
  if (c.answers.some(tuple => tuple.every(a => tokens.includes(canonical(a)))))
    found.push('leak')
  for (const k of ['ru', 'en'])
    if (canonical(v[k]) !== canonical(c[k])) found.push('translation-' + k)
  const same = (tuple, other) =>
    tuple.length === other.length &&
    tuple.every((a, i) => canonical(a) === canonical(other[i]))
  if (v.answers.some(tuple => !c.answers.some(t => same(tuple, t))))
    found.push('wrong')
  if (c.answers.some(tuple => !v.answers.some(t => same(tuple, t))))
    found.push('alternative')
  if (v.seen && c.answers.some(tuple => repeats(fill(c.prompt, tuple), v.seen)))
    found.push('repeat')
  return found
}
