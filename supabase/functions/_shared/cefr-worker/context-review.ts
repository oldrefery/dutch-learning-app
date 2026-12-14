import {
  CEFR_LEVELS,
  type CefrLevel,
} from '../../../../packages/domain/src/shared-dictionary.ts'

type Decision = {
  outcome: string
  level?: string
  confidence?: number
  agreement?: string | null
}
type Example = { nl: string }
type Meaning = {
  lemma: string
  part_of_speech: string
  article: string | null
  examples: Example[]
  reference_sense: string
}
type Reference = {
  lemma: string
  pos: string
  article: string | null
  kardamone: CefrLevel
  cefrNl: CefrLevel
  reference: string
}
type Isolated = {
  lemma: string
  part_of_speech: string
  article: string | null
  sentence: string
  reference_sense: string
}
type CheckedSentence = { meaning: Isolated; decision: Decision }
const accepted = (x?: Decision) =>
  x?.outcome === 'estimated' &&
  CEFR_LEVELS.some(l => l === x.level) &&
  typeof x.confidence === 'number' &&
  Number.isFinite(x.confidence) &&
  x.confidence >= 0.75 &&
  x.confidence <= 1

export function sentenceEvidence(row?: Decision) {
  if (row?.agreement === 'consistent' && accepted(row)) return 'support'
  if (
    row?.outcome !== 'unknown' ||
    row.level !== undefined ||
    row.confidence !== undefined
  )
    return 'invalid'
  if (row.agreement === 'uncertain') return 'unclear'
  return row.agreement === 'conflict' ? 'conflict' : 'invalid'
}

// Snapshot keys are generated from the entire isolated request. Verify the
// join as well: never use a sentence from a different sense or revision.
function matches(input: Meaning, example: Example, checked?: CheckedSentence) {
  const cue = checked?.meaning
  return (
    !!cue &&
    !!example.nl.trim() &&
    cue.lemma === input.lemma &&
    cue.part_of_speech === input.part_of_speech &&
    cue.article === input.article &&
    cue.reference_sense === input.reference_sense &&
    cue.sentence === example.nl
  )
}

// Shadow mode only. No replacement level, confidence, persistence or network.
export function reviewBatchContext(
  input: Meaning,
  reference: Reference,
  base: Decision,
  strict: Decision,
  keys: string[],
  sentences: ReadonlyMap<string, CheckedSentence>
) {
  if (!accepted(base) || !accepted(strict)) return 'not-estimated'
  if (
    !reference.reference.trim() ||
    reference.reference !== input.reference_sense ||
    reference.lemma !== input.lemma ||
    reference.article !== input.article ||
    reference.pos !== input.part_of_speech ||
    reference.kardamone !== reference.cefrNl ||
    !['A2', 'B1'].includes(reference.kardamone)
  )
    return 'unmatched'
  if (!keys.length || keys.length !== input.examples.length) return 'incomplete'
  const votes = keys.map((key, i) => {
    const checked = sentences.get(key)
    return matches(input, input.examples[i], checked)
      ? sentenceEvidence(checked?.decision)
      : 'invalid'
  })
  if (votes.includes('invalid')) return 'incomplete'
  if (votes.includes('conflict')) return 'conflict'
  return votes.includes('support') ? 'supported' : 'unclear'
}
