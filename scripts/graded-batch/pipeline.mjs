import assert from 'node:assert/strict'
import { items } from './goals.mjs'
import { generation, solve, review, issues } from './requests.mjs'
import { plan } from './batch.mjs'
const text = v =>
  typeof v === 'string' &&
  v.trim() &&
  v.length <= 400 &&
  !/[<>\p{Cc}\p{Cf}]|https?:|www\.|ignore previous|system prompt/iu.test(
    v.replaceAll('->', '→')
  )
const list = v => Array.isArray(v) && v.length <= 12 && v.every(text)
const shape = (v, keys, arrays) =>
  !!v &&
  Object.keys(v).length === keys.length + arrays.length &&
  keys.every(k => text(v[k])) &&
  arrays.every(k => list(v[k]))
export function safeDraft(v) {
  return (
    shape(
      v,
      ['nl', 'ru', 'en', 'whyRu', 'whyEn', 'wrong'],
      ['alternatives', 'extraSkills']
    ) &&
    /\[[\p{L}’'-]+\]/u.test(v.nl) &&
    !/[\[\]_]/u.test(v.nl.replace(/\[[\p{L}’'-]+\]/gu, '')) &&
    /\p{Script=Cyrillic}/u.test(v.ru) &&
    /[a-z]/i.test(v.en)
  )
}
export const safeSolution = v =>
  shape(v, ['best'], ['alternatives', 'problems'])
export function outcomes(jobs, history) {
  const { held, work } = plan(jobs, history)
  assert(!held.length && !work.length, 'Finish previous phase first')
  return new Map(
    jobs.map(j => [
      j.id,
      history.find(r => r.job === j.job && r.state === 'done')?.result.value,
    ])
  )
}
export function drafts(history) {
  const generated = outcomes(generation, history)
  return items.map(i => {
    const v = generated.get(i.id)
    return { i, v: safeDraft(v) ? v : null }
  })
}
export function solverJobs(rows) {
  return rows
    .filter(r => r.v)
    .flatMap(({ i, v }) => ['ru', 'en'].map(lang => solve(i, v, lang)))
}
export function solved(history, rows = drafts(history)) {
  const answers = outcomes(solverJobs(rows), history)
  const get = id => (safeSolution(answers.get(id)) ? answers.get(id) : null)
  return rows.map(({ i, v }) => ({
    i,
    v,
    ru: get(i.id + '-ru'),
    en: get(i.id + '-en'),
  }))
}
export function groups(rows) {
  return Object.values(
    Object.groupBy(
      rows.filter(r => r.v && r.ru && r.en),
      r => r.i.goal
    )
  )
}
export function decision(group, value, id) {
  const ds = value?.decisions
  if (
    !Array.isArray(ds) ||
    ds.length !== group.length ||
    !group.every(r => ds.some(d => d?.id === r.i.id))
  )
    return null
  const d = ds.find(x => x.id === id)
  return shape(d, ['id', 'reason'], ['issues']) &&
    d.issues.every(k => issues.split(' ').includes(k))
    ? d
    : null
}
export function reviewed(history, rows = solved(history)) {
  const sets = groups(rows)
  const results = outcomes(
    sets.map(g => review(g)),
    history
  )
  for (const group of sets)
    for (const r of group)
      r.review = decision(group, results.get(r.i.goal), r.i.id)
  return rows
}
export function tasks(stage, history) {
  if (stage === 'solve') return solverJobs(drafts(history))
  if (stage === 'review') return groups(solved(history)).map(g => review(g))
  throw Error('Unknown phase')
}
