import { additionalPreposition, formatDutchHeadword } from './dutch-headword'

const illustrations = {
  'het zwarte schaap': {
    id: 'het-zwarte-schaap',
    description: 'A black sheep stands apart from a group of white sheep.',
  },
  'de sleutel': {
    id: 'de-sleutel',
    description: 'A house key with a round golden handle.',
  },
  'het huis': {
    id: 'het-huis',
    description: 'A brick house with a red roof and a blue front door.',
  },
  'de tafel': {
    id: 'de-tafel',
    description: 'A wooden table with an empty top.',
  },
  'de afspraak': {
    id: 'de-afspraak',
    description: 'Two people meet beneath a clock.',
  },
  'wachten op': {
    id: 'wachten-op',
    description: 'A person waits at a bus stop as a bus approaches.',
  },
  'luisteren naar': {
    id: 'luisteren-naar',
    description: 'A person cups an ear to listen to a radio.',
  },
  'de draad kwijt zijn': {
    id: 'de-draad-kwijt-zijn',
    description: 'A speaker loses their train of thought as a thread breaks.',
  },
  'de kat uit de boom kijken': {
    id: 'de-kat-uit-de-boom-kijken',
    description: 'A person sits quietly watching a cat in a tree.',
  },
  'het regent pijpenstelen': {
    id: 'het-regent-pijpenstelen',
    description: 'Heavy rain pours down on a person holding an umbrella.',
  },
} as const

export type MnemonicIllustration =
  (typeof illustrations)[keyof typeof illustrations]

const byHeadword = new Map<string, MnemonicIllustration>(
  Object.entries(illustrations)
)
const verbIllustrations = new Map<string, MnemonicIllustration>([
  ['luisteren', illustrations['luisteren naar']],
  ['wachten', illustrations['wachten op']],
])

const normalizeHeadword = (value: string) =>
  value
    .normalize('NFC')
    .trim()
    .toLocaleLowerCase('nl')
    .replace(/\s+/gu, ' ')
    .replace(/[.!?]+$/u, '')
    .trimEnd()

export function findMnemonicIllustration({
  dutchLemma,
  article,
  preposition,
}: {
  dutchLemma: string
  article?: string | null
  preposition?: string | null
}) {
  const headword = normalizeHeadword(formatDutchHeadword(dutchLemma, article))
  const fixedPreposition = additionalPreposition(headword, preposition)
  return (
    byHeadword.get(headword) ??
    (fixedPreposition
      ? byHeadword.get(`${headword} ${normalizeHeadword(fixedPreposition)}`)
      : verbIllustrations.get(headword))
  )
}
