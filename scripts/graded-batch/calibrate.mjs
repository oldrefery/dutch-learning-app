// Six public development examples in two versions. Never imported for generation.
import assert from 'node:assert/strict'
import { index, fill } from '../graded-eval/references.mjs'
import { items } from './goals.mjs'
import { review } from './requests.mjs'
import { decision } from './pipeline.mjs'

const examples = [
  [
    'wait',
    'P01',
    'Use op for the object of wachten.',
    { nl: 'Ik wacht [naar] de bus.' },
    ['wrongKey', 'grammar'],
  ],
  [
    'children',
    'N03',
    'The irregular plural of kind is kinderen.',
    { en: 'The child is playing.' },
    ['en'],
  ],
  [
    'telephone',
    'S01',
    'The particle op separates in this main clause.',
    { ru: 'Я звоню отцу.' },
    ['ru'],
  ],
  [
    'feeling',
    'F01',
    'Use me, or stressed mij, with ik.',
    {
      alternatives: [],
      whyEn: 'Only me is possible with ik.',
      whyRu: 'С ik возможна только форма me.',
    },
    ['ambiguity', 'pedagogical', 'wrongKey'],
  ],
  [
    'agreement',
    'R01',
    'After jij, use the stem plus t.',
    { wrong: 'werkt' },
    ['badDistractor', 'wrongKey'],
  ],
  [
    'motion',
    'R04',
    'For the duration of cycling use hebben.',
    { nl: 'Ik [ben] een uur [gefietst].' },
    ['wrongKey', 'grammar'],
  ],
]
function fixture([goal, id, whyEn, change, expected], corrupt) {
  const c = index.get(id)
  assert.equal(c.split, 'dev')
  const source = items.find(i => i.goal === goal).source
  assert.equal(source.lemma, c.lemma)
  const i = {
    id,
    goal,
    source,
    step: c.step,
    skills: c.requires,
    focus: c.requires[0],
    context: c.en,
    key: c.answers[0],
  }
  const nl = fill(
    c.prompt,
    c.answers[0].map(w => '[' + w + ']')
  )
  const v = {
    nl,
    ru: c.ru,
    en: c.en,
    whyRu: c.reason,
    whyEn,
    wrong: c.bad.join(' '),
    alternatives: c.answers.slice(1).map(a => a.join(' ')),
    extraSkills: [],
    ...(corrupt ? change : {}),
  }
  const answer = {
    best: i.key.join(' '),
    alternatives: c.answers.slice(1).map(t => t.join(' ')),
    problems: [],
  }
  return { i, v, ru: answer, en: answer, expected: corrupt ? expected : [] }
}
const sets = [0, 3].flatMap(start =>
  [false, true].map(flip =>
    examples
      .slice(start, start + 3)
      .map((e, j) => fixture(e, flip === (j % 2 === 0)))
  )
)
export const calibration = strong => sets.map(g => review(g, strong))
export function scores(history, strong) {
  const jobs = calibration(strong)
  const rows = jobs.map(j =>
    history.find(r => r.job === j.job && r.state === 'done')
  )
  const decisions = sets.flatMap((g, k) =>
    g.map(r => {
      const d = decision(g, rows[k]?.result.value, r.i.id)
      return {
        id: r.i.id,
        defect: !!r.expected.length,
        issues: d?.issues ?? null,
        correct:
          !!d &&
          (r.expected.length
            ? r.expected.some(e => d.issues.includes(e))
            : !d.issues.length),
      }
    })
  )
  return {
    model: jobs[0].model.name,
    complete: decisions.every(r => r.issues),
    missed: decisions.filter(r => r.defect && !r.correct).length,
    falseAlarms: decisions.filter(r => !r.defect && !r.correct).length,
    cost: history
      .filter(r => jobs.some(j => j.job === r.job))
      .reduce((s, r) => s + Number(r.charged ?? r.ceiling), 0),
    decisions,
  }
}
