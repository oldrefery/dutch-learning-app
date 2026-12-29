import assert from 'node:assert/strict'
import { build, flash, pro } from '../graded-batch/requests.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { languages, roles } from './source.mjs'

const str = { type: 'STRING' }
const list = items => ({ type: 'ARRAY', items })
const obj = properties => ({
  type: 'OBJECT',
  properties,
  required: Object.keys(properties),
})
const local = obj({ cue: str, why: str })
const both = obj({ ru: local, en: local })
const translation = obj({
  instructionRu: str,
  instructionEn: str,
  ...Object.fromEntries(roles.map(r => [r, both])),
})
const solution = obj({ best: str, alternatives: list(str), issues: list(str) })
export const criteria =
  'grammar translationRU translationEN natural meaning scope alternatives explanation distinct'.split(
    ' '
  )
const checks = obj({
  ...Object.fromEntries(criteria.map(k => [k, { type: 'BOOLEAN' }])),
  reason: str,
})
const verdict = obj(Object.fromEntries(roles.map(r => [r, checks])))
function job(g, stage, id, model, limit, schema, prompt, data) {
  return build(stage, id, model, limit, schema, prompt, data, {
    version: '7.6',
    identity: [g.pin, g.goal, g.step, g.target, g.requires, id],
  })
}
export function generate(g) {
  return job(
    g,
    'generate',
    g.goal,
    flash,
    1650,
    translation,
    'Localize these original Dutch cloze exercises. One shared short imperative instruction per language based on focus (include the infinitive when requested, not the answer key). Each role: idiomatic complete Russian and English sentence translations preserving tense, aspect, number, definite reference and register as appropriate, plus one concise specific explanation of the required Dutch form in each language, accessible at this level. Use natural Russian, never word for word. No alternative translations, slash forms, markdown or links. No brackets or answer key in cues. Never describe other roles.',
    {
      step: g.step,
      focus: g.focus,
      scenes: g.scenes.map(({ role, line, answer }) => ({
        role,
        line,
        answer,
      })),
    }
  )
}
export function localize(g, value, corrections = {}) {
  const safe = x => {
    assert(
      typeof x === 'string' &&
        x.trim() &&
        x.length <= 500 &&
        !/[<>\p{C}]|https?:|___|\[|\]/iu.test(x),
      g.goal + ' localization'
    )
    return x.trim()
  }
  return g.scenes.map(({ role, prompt, answer, line }) => {
    const locales = Object.fromEntries(
      languages.map(lang => {
        const key = lang === 'ru' ? 'instructionRu' : 'instructionEn'
        const { cue, why } = value[role][lang]
        const local = {
          cue,
          why,
          instruction: value[key],
          ...corrections[role]?.[lang],
        }
        const copy = Object.fromEntries(
          ['cue', 'why', 'instruction'].map(k => [k, safe(local[k])])
        )
        assert(
          lang === 'ru'
            ? Object.values(copy).every(x => /[а-яё]/iu.test(x))
            : Object.values(copy).every(x => !/[а-яё]/iu.test(x)),
          g.goal + ' language'
        )
        return [lang, copy]
      })
    )
    const answers = [answer, ...(corrections[role]?.extra ?? [])]
    assert(
      answers.every(
        a => a.length === answer.length && a.every(k => /^\p{L}+$/u.test(k))
      )
    )
    return { role, prompt, line, answers, ...locales }
  })
}
export function solve(g, s, lang) {
  const { cue, instruction } = s[lang]
  return job(
    g,
    'solve',
    [g.goal, s.role, lang].join(':'),
    flash,
    350,
    solution,
    'Solve exactly as a Dutch student. Return only missing Dutch words in order joined by one space, one word per gap. List any other correct gap tuples under this instruction (ignore case, no paraphrases). List short issue codes only for real flaws such as leaks, unnatural prompt, translation mismatch or ambiguity. Use empty arrays if none.',
    { prompt: s.prompt, cue, instruction }
  )
}
export function resolve(g, s, lang) {
  const { cue, instruction } = s[lang]
  return job(
    g,
    'resolve',
    [g.goal, s.role, lang].join(':'),
    pro,
    2048,
    solution,
    'You are a native Dutch NT2 examiner. Solve this exercise from scratch. Respect the exact word, agreement, tense, register and meaning specified in instruction and cue. Each ___ requires one word. Return best as missing words joined by one space, no punctuation. Only list genuine alternatives satisfying ALL constraints and producing a natural grammatical sentence, no paraphrases, emphatic forms if unstressed requested, different tenses or spelling mistakes. Use empty arrays for no alternatives or issues. Report a real leak, ambiguity or translation error in issues.',
    { prompt: s.prompt, cue, instruction }
  )
}
export function review(g, scenes, solves) {
  return job(
    g,
    'review',
    g.goal,
    pro,
    3800,
    verdict,
    'Act as an independent strict NT2 examiner and native translation reviewer. For each of three tasks check the reconstructed Dutch sentence and all accepted gap tuples, the intended dictionary sense, naturalness, faithful idiomatic RU and EN translations, both localized instructions and rule explanations, and appropriate grammar for step plus declared skills. Assess whether each context is pedagogically different from both siblings, including the withheld transfer. Compare both independent solutions. Reject for an omitted genuinely valid answer under the exact instruction, an invalid key, visible giveaway, hidden advanced grammar or a realistic unresolved issue. Ignore case and punctuation. Dutch noun plurals and plural subjects are different skills; plural here means noun morphology. For alternatives ignore suggestions that violate the cue, required word, number of gaps or register. Do not penalize legitimate grammatical differences between languages. Mark each criterion separately. For any failure give actionable reasons and proposed corrections, short, under 250 characters. For a pass use empty reason.',
    {
      lemma: g.lemma,
      sense: g.translations,
      target: g.target,
      step: g.step,
      skills: g.requires,
      scenes,
      solves,
    }
  )
}
const canonical = s =>
  s
    .trim()
    .toLowerCase()
    .normalize('NFC')
    .replace(/[.,!?]+$/u, '')
    .replace(/\s+/gu, ' ')
export function solved(a, s) {
  if (
    !a ||
    typeof a.best !== 'string' ||
    !Array.isArray(a.alternatives) ||
    !Array.isArray(a.issues) ||
    a.issues.length
  )
    return false
  const keys = s.answers.map(answer => canonical(answer.join(' ')))
  return [a.best, ...a.alternatives].every(
    x => typeof x === 'string' && keys.includes(canonical(x))
  )
}
export function audit(g, scenes, solves, report) {
  const errors = [],
    reviews = {}
  for (const s of scenes) {
    const role = s.role,
      r = report?.[role]
    const fail = reason => errors.push([g.goal, role, reason])
    criteria.filter(k => r?.[k] !== true).forEach(fail)
    if (typeof r?.reason !== 'string' || r.reason.trim()) fail('reason')
    for (const lang of languages) {
      const a = solves[role]?.[lang]
      if (!solved(a?.second ?? a, s)) fail('solve-' + lang)
    }
    if (!errors.length)
      reviews[role] = {
        grammar: r.grammar,
        translation: r.translationRU && r.translationEN,
        natural: r.natural,
        scope: r.scope,
        alternatives: r.alternatives,
        explanation: r.explanation,
        solveRU: true,
        solveEN: true,
        pro: true,
        evidence: hash([g.pin, g.goal, s, solves[role], r]),
      }
  }
  return errors.length ? { errors } : { errors, reviews }
}
