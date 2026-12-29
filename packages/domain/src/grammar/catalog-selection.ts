import type { GrammarWord } from './word'
import type { Edition } from './catalog'

export type BankPin = { lemma: string; ru: string; en: string }
export type CardPin = BankPin & { entry_id: string; revision_id: string }
export type BankFilter = {
  cards?: readonly CardPin[]
  thematic?: boolean
  goals?: readonly string[]
  mistakes?: boolean
  prepositions?: boolean
  writing?: boolean
  limit?: number
  seconds?: number
}

const normalize = (s: string) =>
  s.normalize('NFC').trim().toLowerCase().replace(/\s+/gu, ' ')
export function cardPin(word: GrammarWord): CardPin | undefined {
  const ref =
    word.grammarReference ??
    word.dictionary_content_state?.reference ??
    word.dictionary?.reference
  if (
    word.dictionary_content_conflict ||
    !ref ||
    !('entry_id' in ref) ||
    typeof ref.entry_id !== 'string'
  )
    return
  const meanings = word.translations as Record<string, unknown> | null
  const gloss = (lang: string) => {
    const values = meanings?.[lang]
    if (values == null || (Array.isArray(values) && !values.length)) return ''
    if (Array.isArray(values) && typeof values[0] === 'string')
      return normalize(values[0])
  }
  const ru = gloss('ru'),
    en = gloss('en')
  if (ru === undefined || en === undefined || !(ru || en)) return
  return {
    entry_id: ref.entry_id,
    revision_id: ref.revision_id,
    lemma: normalize(word.dutch_lemma),
    ru,
    en,
  }
}

export function sameSense(
  card: CardPin,
  edition: Pick<Edition, 'entry_id' | 'revision_id' | 'pin'>
) {
  const pin = edition.pin
  return (
    !!pin &&
    card.entry_id === edition.entry_id &&
    card.revision_id === edition.revision_id &&
    card.lemma === normalize(pin.lemma) &&
    (!card.ru || card.ru === normalize(pin.ru)) &&
    (!card.en || card.en === normalize(pin.en))
  )
}
