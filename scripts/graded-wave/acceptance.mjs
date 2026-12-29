import assert from 'node:assert/strict'
import { languages, roles } from './source.mjs'
import { isBank } from '../graded-batch/batch.mjs'
import { hash } from '../graded-batch/goals.mjs'

const { gradeMini } = await import('../../packages/domain/src/mini-lesson.ts')
const accepted = (scene, input) => gradeMini(scene, input).every(Boolean)
export function exerciseKeys(scene) {
  let negative = 0
  for (const answer of scene.answers) {
    const complete = answer.reduce(
      (s, key) => s.replace('___', key),
      scene.prompt
    )
    assert(accepted(scene, answer), 'Key rejected')
    assert(
      accepted(scene, [complete, ...answer.slice(1).map(() => '')]),
      'Whole sentence rejected'
    )
    const loose = answer.map(w => '  ' + w.toUpperCase() + '! ')
    assert(accepted(scene, loose), 'Formatting changed score')
    for (const [i, k] of answer.entries()) {
      assert(
        !accepted(scene, answer.with(i, k + 'xyz')),
        'Corrupted answer accepted'
      )
      assert(!accepted(scene, answer.with(i, '')), 'Missing answer accepted')
      negative += 2
    }
  }
  return { positive: 3 * scene.answers.length, negative }
}

const groups = (rows, value) =>
  Object.fromEntries(
    Object.entries(Object.groupBy(rows, value)).map(([k, a]) => [k, a.length])
  )
export function acceptance(data, history) {
  const bank = history.filter(isBank)
  const done = bank.filter(r => r.state === 'done')
  assert.equal(
    new Set(done.map(r => r.job)).size,
    done.length,
    'Duplicate completed receipt'
  )
  assert(!bank.some(r => r.state === 'held'))
  const items = data.ready.flatMap(x => x.scenes)
  const counts = { positive: 0, negative: 0 }
  for (const s of items) {
    const c = exerciseKeys(s)
    counts.positive += c.positive
    counts.negative += c.negative
  }
  const changed = data.goals.filter(
    g => g.source === 'starter' && g.pack !== g.pin.revision_id
  )
  const bilingual = languages.map(
    lang =>
      items.filter(s => s[lang].cue && s[lang].why && s[lang].instruction)
        .length
  )
  return {
    goals: data.ready.length,
    uniquePins: new Set(data.ready.map(r => r.g.pin.entry_id)).size,
    changedStarterRevisions: changed.length,
    bySource: groups(data.ready, r => r.g.source),
    byStep: groups(data.ready, r => r.g.step),
    byRole: groups(items, s => s.role),
    byLanguage: Object.fromEntries(
      languages.map((lang, i) => [lang, bilingual[i]])
    ),
    byGapCount: groups(items, s => s.answers[0].length),
    byReason: groups(data.errors, r => r[2]),
    byRejectedRole: groups(
      data.errors.filter(r => roles.includes(r[1])),
      r => r[1]
    ),
    ...counts,
    receipts: groups(bank, r => r.state),
    uniqueBatches: new Set(bank.map(r => r.display)).size,
    nanoUSD: bank.reduce((a, r) => a + Number(r.charged), 0),
    sourceFingerprint: hash(data.goals.map(g => g.pin)),
  }
}

// Compare every admitted form, including alternatives. Only return counts.
export function dictionaryOverlap(data, encode) {
  const lines = data.ready.flatMap(x =>
    x.scenes.flatMap(s =>
      s.answers.map(a => a.reduce((p, k) => p.replace('___', k), s.prompt))
    )
  )
  return `WITH dictionary AS MATERIALIZED(
 SELECT DISTINCT lower(regexp_replace(ex->>'nl','[[:space:][:punct:]]','','g')) phrase
 FROM public.dictionary_entry_heads h JOIN public.dictionary_entries d USING(entry_id)
 JOIN public.dictionary_revisions r USING(entry_id,revision_id)
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.content->'examples')='array'
   THEN r.content->'examples' ELSE '[]' END) ex
 WHERE d.state='published' AND d.language_code='nl' AND r.review_status='published' AND ex->>'nl' IS NOT NULL
 ), inputs AS (
 SELECT lower(regexp_replace(line,'[[:space:][:punct:]]','','g')) phrase
 FROM jsonb_array_elements_text(${encode(lines)}) line
 )
 SELECT (SELECT count(*) FROM dictionary) compared, count(*) candidates,
 count(DISTINCT inputs.phrase) AS unique_forms,count(dictionary.phrase) AS collisions
 FROM inputs LEFT JOIN dictionary USING(phrase)`
}
