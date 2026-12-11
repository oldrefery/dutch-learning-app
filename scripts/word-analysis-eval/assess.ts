export type Case = {
  id: string
  split: string
  kind: string
  input: string
  targets: string[]
  action: string
  meaning: string
  fields: Partial<Record<string, string | boolean | null>>
  alternatives?: { lemma: string; partOfSpeech: string; article?: string }[]
  forbidden?: string[]
}

type Obj = Record<string, unknown>
export const obj = (value: unknown): Obj =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Obj)
    : {}
const norm = (v: unknown) =>
  typeof v === 'string'
    ? v
        .normalize('NFC')
        .trim()
        .toLowerCase()
        .replace(/\s+/gu, ' ')
        .replace(/[.!?]+$/u, '')
    : v

export function target(
  c: Case,
  lemma: unknown,
  pos: unknown,
  article: unknown
) {
  return (
    c.targets.some(t => norm(t) === norm(lemma)) &&
    (!c.fields.part_of_speech || pos === c.fields.part_of_speech) &&
    (!c.fields.article || article === c.fields.article)
  )
}

export function inspectCard(c: Case, card: Obj) {
  const failures: string[] = []
  if (!target(c, card.dutch_lemma, card.part_of_speech, card.article))
    failures.push('target')
  for (const [path, expected] of Object.entries(c.fields)) {
    const actual = path.split('.').reduce<unknown>((a, k) => obj(a)[k], card)
    if (norm(actual) !== norm(expected)) failures.push(path)
  }
  if (c.forbidden?.some(s => norm(s) === norm(card.dutch_lemma)))
    failures.push('forbidden-headword')
  if (card.part_of_speech === 'noun' && card.conjugation !== null)
    failures.push('noun-conjugation')
  if (
    card.part_of_speech === 'verb' &&
    (card.article !== null || card.plural !== null)
  )
    failures.push('verb-noun-fields')
  if (!Array.isArray(card.synonyms) || !Array.isArray(card.antonyms))
    failures.push('related-word-arrays')
  const { en, ru } = obj(card.translations)
  const nonempty = (s: unknown) => typeof s === 'string' && s.trim().length > 0
  if (
    !Array.isArray(en) ||
    !Array.isArray(ru) ||
    !en.length ||
    en.length !== ru.length ||
    !en.every(nonempty) ||
    !ru.every(s => nonempty(s) && /\p{Script=Cyrillic}/u.test(s))
  )
    failures.push('paired-translations')
  const ex = card.examples
  if (
    !Array.isArray(ex) ||
    ex.length < 4 ||
    ex.length > 6 ||
    !ex.every(item => ['nl', 'en', 'ru'].every(k => nonempty(obj(item)[k])))
  )
    failures.push('examples')
  return failures
}
