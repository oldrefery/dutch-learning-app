import { digest } from '../external/select.mjs'
import { sentenceEvidence } from '../../../supabase/functions/_shared/cefr-worker/context-review.ts'

// Post-hoc diagnostic only. Never retry a rejected card or change stored data.
// Ask what the two full-card requests would have seen if an isolated pass
// preceded them. A translated sentence cannot be removed because its translation
// may contain a contradiction invisible to the Dutch-only check.
export function project(meaning, results) {
  if (!results.length || results.length !== meaning.examples.length) return null
  const votes = results.map(sentenceEvidence)
  if (
    !votes.includes('support') ||
    votes.some(v => v === 'invalid' || v === 'conflict')
  )
    return null
  const examples = meaning.examples.filter(
    (x, i) => votes[i] === 'support' || x.en != null || x.ru != null
  )
  const { reference_sense, ...base } = { ...meaning, examples }
  if (!reference_sense) return null
  return {
    base: digest(base).slice(0, 16),
    strict: digest({ ...base, reference_sense }).slice(0, 16),
  }
}

export function replayProjection(items, base, strict, isolated) {
  const requests = new Set()
  const missing = []
  const changed = []
  const offers = {}
  for (const { meaning, kind, sourceId, id, exampleIds } of items) {
    const input = exampleIds.map(key => isolated.get(key))
    const target = project(meaning, input)
    const rated = (map, key) => map.get(key)?.outcome === 'estimated'
    const before = !!target && rated(base, sourceId) && rated(strict, id)
    const summary = (offers[kind] ??= { n: 0, before: 0, after: 0 })
    summary.n++
    if (before) summary.before++
    if (!target) continue
    requests.add(target.strict)
    if (!base.has(target.base) || !strict.has(target.strict)) {
      missing.push({ lemma: meaning.lemma, kind })
      continue
    }
    const after = rated(base, target.base) && rated(strict, target.strict)
    if (after) summary.after++
    if (before !== after)
      changed.push({ lemma: meaning.lemma, kind, before, after })
  }
  return {
    exploratory: true,
    qualified: false,
    uniqueCardInputs: requests.size,
    missing,
    changed,
    offers,
  }
}
