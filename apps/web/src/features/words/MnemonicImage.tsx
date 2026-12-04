import Image, { type StaticImageData } from 'next/image'
import type { MnemonicIllustration } from '@woordenaar/domain'
import blackSheep from '@woordenaar/content/mnemonics/het-zwarte-schaap.jpg'
import key from '@woordenaar/content/mnemonics/de-sleutel.jpg'
import house from '@woordenaar/content/mnemonics/het-huis.jpg'
import table from '@woordenaar/content/mnemonics/de-tafel.jpg'
import appointment from '@woordenaar/content/mnemonics/de-afspraak.jpg'
import waiting from '@woordenaar/content/mnemonics/wachten-op.jpg'
import listening from '@woordenaar/content/mnemonics/luisteren-naar.jpg'
import lostThread from '@woordenaar/content/mnemonics/de-draad-kwijt-zijn.jpg'
import catInTree from '@woordenaar/content/mnemonics/de-kat-uit-de-boom-kijken.jpg'
import heavyRain from '@woordenaar/content/mnemonics/het-regent-pijpenstelen.jpg'

const images: Record<MnemonicIllustration['id'], StaticImageData> = {
  'het-zwarte-schaap': blackSheep,
  'de-sleutel': key,
  'het-huis': house,
  'de-tafel': table,
  'de-afspraak': appointment,
  'wachten-op': waiting,
  'luisteren-naar': listening,
  'de-draad-kwijt-zijn': lostThread,
  'de-kat-uit-de-boom-kijken': catInTree,
  'het-regent-pijpenstelen': heavyRain,
}

export function MnemonicImage({
  illustration,
  size = 200,
  className = '',
}: {
  illustration: MnemonicIllustration
  size?: number
  className?: string
}) {
  return (
    <Image
      alt={illustration.description}
      className={`block h-auto max-w-full object-contain ${className}`}
      height={size}
      src={images[illustration.id]}
      width={size}
    />
  )
}
