// Diagnostic only. A reference label is not a new Gemini prediction.
// Never copy model confidence onto a dictionary suggestion.
const accepted = x =>
  x?.outcome === 'estimated' &&
  ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'].includes(x.level) &&
  Number.isFinite(x.confidence) &&
  x.confidence >= 0.75 &&
  x.confidence <= 1

export function advise(meaning, entry, base, check) {
  if (!accepted(base) || !accepted(check)) return null
  if (
    !entry ||
    !['A2', 'B1'].includes(entry.kardamone) ||
    entry.kardamone !== entry.cefrNl ||
    entry.lemma !== meaning.lemma ||
    entry.pos !== meaning.part_of_speech ||
    entry.article !== meaning.article
  )
    return null
  const proposed = entry.kardamone
  if (proposed === base.level) return { proposed, reason: 'corroborated' }
  if (base.level === 'A1' || base.level === 'A2')
    return { proposed, reason: 'protected' }
  return { proposed, reason: 'different' }
}
