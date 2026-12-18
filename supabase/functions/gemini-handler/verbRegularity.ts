// Require the complete reviewed paradigm. A weak-looking past and participle
// alone are not enough: willen has wilde, wilden, gewild but also hij wil.
const regular = new Map([
  ['spelen', ['speel', 'speelde', 'speelden', 'gespeeld']],
  ['kennen', ['ken', 'kende', 'kenden', 'gekend']],
  ['wenen', ['ween', 'weende', 'weenden', 'geweend']],
  ['werken', ['werk', 'werkte', 'werkten', 'gewerkt']],
])

const normalize = (value: unknown) =>
  typeof value === 'string' ? value.trim().toLowerCase() : ''

export function hasReviewedRegularForms(entry: {
  dutch_lemma: unknown
  part_of_speech: unknown
  conjugation?: unknown
}) {
  if (entry.part_of_speech !== 'verb') return false
  const expected = regular.get(normalize(entry.dutch_lemma))
  const forms = entry.conjugation
  if (!expected || !forms || typeof forms !== 'object') return false
  const row = forms as Record<string, unknown>
  return (
    normalize(row.present) === expected[0] &&
    normalize(row.simple_past) === expected[1] &&
    normalize(row.simple_past_plural) === expected[2] &&
    normalize(row.past_participle) === expected[3]
  )
}
