import { additionalPreposition } from '../../../packages/domain/src/dutch-headword.ts'

// Only unambiguous, reviewed reflexive headwords. Never infer a complement
// from examples, a bare transitive homograph, or a learner's saved overrides.
const fixed = new Map([
  ['zich ontfermen', 'over'],
  ['zich kenmerken', 'door'],
  ['zich bekommeren', 'om'],
  ['zich baseren', 'op'],
])

export function analysisPreposition(
  lemma: string,
  pos?: string | null,
  supplied?: string | null
) {
  const key = lemma.trim().toLowerCase().replace(/\s+/gu, ' ')
  const reviewed = pos === 'verb' ? fixed.get(key) : undefined
  return additionalPreposition(lemma, reviewed ?? supplied)
}
