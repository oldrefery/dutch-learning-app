import { additionalPreposition, formatDutchHeadword } from '@woordenaar/domain'
import type { WordCardIllustration } from '@/components/UniversalWordCard/types'
import type { Word } from '@/types/database'

const illustrations = new Map<string, WordCardIllustration>([
  [
    'het zwarte schaap',
    {
      source: require('@/assets/mnemonics/het-zwarte-schaap.jpg'),
      description: 'A black sheep stands apart from a group of white sheep.',
    },
  ],
  [
    'de sleutel',
    {
      source: require('@/assets/mnemonics/de-sleutel.jpg'),
      description: 'A house key with a round golden handle.',
    },
  ],
  [
    'het huis',
    {
      source: require('@/assets/mnemonics/het-huis.jpg'),
      description: 'A brick house with a red roof and a blue front door.',
    },
  ],
  [
    'de tafel',
    {
      source: require('@/assets/mnemonics/de-tafel.jpg'),
      description: 'A wooden table with an empty top.',
    },
  ],
  [
    'de afspraak',
    {
      source: require('@/assets/mnemonics/de-afspraak.jpg'),
      description: 'Two people meet beneath a clock.',
    },
  ],
  [
    'wachten op',
    {
      source: require('@/assets/mnemonics/wachten-op.jpg'),
      description: 'A person waits at a bus stop as a bus approaches.',
    },
  ],
  [
    'luisteren naar',
    {
      source: require('@/assets/mnemonics/luisteren-naar.jpg'),
      description: 'A person cups an ear to listen to a radio.',
    },
  ],
  [
    'de draad kwijt zijn',
    {
      source: require('@/assets/mnemonics/de-draad-kwijt-zijn.jpg'),
      description: 'A speaker loses their train of thought as a thread breaks.',
    },
  ],
  [
    'de kat uit de boom kijken',
    {
      source: require('@/assets/mnemonics/de-kat-uit-de-boom-kijken.jpg'),
      description: 'A person sits quietly watching a cat in a tree.',
    },
  ],
  [
    'het regent pijpenstelen',
    {
      source: require('@/assets/mnemonics/het-regent-pijpenstelen.jpg'),
      description: 'Heavy rain pours down on a person holding an umbrella.',
    },
  ],
])

const normalizeHeadword = (value: string) =>
  value
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('nl')
    .replace(/\s+/gu, ' ')
    .replace(/[.!?]+$/u, '')
    .trimEnd()

export function getMnemonicIllustration(
  word: Pick<Word, 'dutch_lemma' | 'article' | 'preposition'>
) {
  const headword = normalizeHeadword(
    formatDutchHeadword(word.dutch_lemma, word.article)
  )
  const preposition = additionalPreposition(headword, word.preposition)
  return (
    illustrations.get(headword) ??
    (preposition
      ? illustrations.get(`${headword} ${normalizeHeadword(preposition)}`)
      : undefined)
  )
}
