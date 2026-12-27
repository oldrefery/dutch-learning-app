import {
  published,
  prepositionCatalog,
  presentBank,
} from '../exercise-coverage/domain.mjs'
import { canonical, fill } from '../graded-eval/references.mjs'
import { admission, hidden, repeats } from '../graded-eval/checks.mjs'
import { signals, awkwardTaxi } from '../graded-eval/probe-review.mjs'
import { visible } from './requests.mjs'
const bank = [
  ...published.flatMap(e =>
    e.tasks.flatMap(t =>
      t.answers.map(tuple => ({ nl: fill(t.prompt, tuple), ...t.cue }))
    )
  ),
  ...presentBank.flatMap(p =>
    [p.learn, p.repeat, p.reserve].map(([q, ru, en]) => ({
      nl: fill(q, [p.answer]),
      ru,
      en,
    }))
  ),
  ...prepositionCatalog.flatMap(p =>
    [...p.examples.map(([s]) => s), ...p.reserve].map(nl => ({
      nl: fill(nl, [p.answer]),
    }))
  ),
]
const base = ['present', 'articles', 'spelling', 'prepositions']
const tuple = s => s.trim().split(/\s+/u)
const line = v => v.nl.replace(/[\[\]]/gu, '')
const same = (a, b) => canonical(a) === canonical(b)
export function previous(i, v) {
  if (!v) return false
  if (i.role !== 'challenge') return null
  const { form, repeat, scope } = signals(i.goal, { nl: line(v) })
  return form && !repeat && !scope && !awkwardTaxi(v.en)
}
export function local(i, v, others = []) {
  if (!v) return ['contract']
  const nl = line(v)
  const primary = Array.from(v.nl.matchAll(/\[([^\]]+)\]/gu), m => m[1])
  const answers = [primary, ...v.alternatives.map(tuple)]
  if (
    !same(primary.join(' '), i.key.join(' ')) ||
    answers.some(
      t => t.length !== i.key.length || !t.every(a => /^[\p{L}’'-]+$/u.test(a))
    )
  )
    return ['key']
  const flags = []
  const requires = i.skills
  const prompt = visible(i, v, 'ru').prompt
  const check = {
    id: i.id,
    requires,
    step: i.step,
    starter: requires.every(k => base.includes(k)),
    answers,
    prompt,
    ru: v.ru,
    en: v.en,
  }
  if (!same(v.wrong, i.bad.join(' '))) flags.push('distractor')
  if (
    !/\p{Script=Cyrillic}/u.test(v.whyRu) ||
    /\p{Script=Cyrillic}/u.test(v.en + v.whyEn + nl)
  )
    flags.push('language')
  for (const language of ['ru', 'en']) {
    const reason = language === 'ru' ? v.whyRu : v.whyEn
    if (!admission({ ...check, bad: i.bad, reason }, language).ok)
      flags.push('grading-' + language)
  }
  if (
    v.extraSkills.some(k => ![...requires, ...base].includes(k)) ||
    hidden(nl, requires) ||
    [v.whyRu, v.whyEn].some(s => hidden(s, requires))
  )
    flags.push('scope')
  if (i.step.startsWith('A1') && canonical(nl).split(' ').length > 9)
    flags.push('length')
  if (awkwardTaxi(v.en)) flags.push('english')
  const pool = [
    ...bank,
    ...others
      .filter(r => r.v && r.i.id !== i.id)
      .map(r => ({ ...r.v, nl: line(r.v) })),
  ]
  if (
    pool.some(
      p =>
        same(nl, p.nl) ||
        (p.ru && same(v.ru, p.ru)) ||
        (p.en && same(v.en, p.en))
    )
  )
    flags.push('duplicate')
  else if (pool.some(p => repeats(nl, p.nl))) flags.push('near')
  return flags
}
export function blind(i, v, s) {
  if (!s || !v) return ['unavailable']
  const keys = [i.key.join(' '), ...v.alternatives]
  const valid = a => keys.some(k => same(k, a))
  const flags = []
  if (!valid(s.best)) flags.push('disagree')
  if (s.alternatives.some(a => !valid(a))) flags.push('alternative')
  if (s.problems.length) flags.push('problem')
  return flags
}
export function diagnostics(rows) {
  return rows.map(r => {
    const old = previous(r.i, r.v)
    const checks = local(r.i, r.v, rows)
    const ruIssues = blind(r.i, r.v, r.ru)
    const enIssues = blind(r.i, r.v, r.en)
    const flags = [
      ...checks,
      ...ruIssues.map(x => 'ru-' + x),
      ...enIssues.map(x => 'en-' + x),
      ...(r.review?.issues ?? ['unreviewed']),
    ]
    return { ...r, old, checks, ruIssues, enIssues, flags }
  })
}
