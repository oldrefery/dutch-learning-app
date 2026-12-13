import {
  findMnemonicIllustration,
  isGeneratedWordIllustrationUrl,
  type MnemonicIllustration,
} from '@woordenaar/domain'
import type { ImageSourcePropType } from 'react-native'
import type { WordCardData, WordCardIllustration } from './types'

const images: Record<MnemonicIllustration['id'], ImageSourcePropType> = {
  'het-zwarte-schaap': require('@woordenaar/content/mnemonics/het-zwarte-schaap.jpg'),
  'de-sleutel': require('@woordenaar/content/mnemonics/de-sleutel.jpg'),
  'het-huis': require('@woordenaar/content/mnemonics/het-huis.jpg'),
  'de-tafel': require('@woordenaar/content/mnemonics/de-tafel.jpg'),
  'de-afspraak': require('@woordenaar/content/mnemonics/de-afspraak.jpg'),
  'wachten-op': require('@woordenaar/content/mnemonics/wachten-op.jpg'),
  'luisteren-naar': require('@woordenaar/content/mnemonics/luisteren-naar.jpg'),
  'de-draad-kwijt-zijn': require('@woordenaar/content/mnemonics/de-draad-kwijt-zijn.jpg'),
  'de-kat-uit-de-boom-kijken': require('@woordenaar/content/mnemonics/de-kat-uit-de-boom-kijken.jpg'),
  'het-regent-pijpenstelen': require('@woordenaar/content/mnemonics/het-regent-pijpenstelen.jpg'),
}

export function getMnemonicIllustration(
  word: Pick<WordCardData, 'dutch_lemma' | 'article' | 'preposition'>
): WordCardIllustration | undefined {
  const illustration = findMnemonicIllustration({
    dutchLemma: word.dutch_lemma,
    article: word.article,
    preposition: word.preposition,
  })
  if (illustration)
    return {
      source: images[illustration.id],
      description: illustration.description,
    }
}

export function getWordCardImage(word: WordCardData) {
  return {
    illustration: word.image_url ? undefined : getMnemonicIllustration(word),
    generated: isGeneratedWordIllustrationUrl(
      word.image_url,
      process.env.EXPO_PUBLIC_SUPABASE_URL
    ),
  }
}
