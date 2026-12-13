export interface ImageOption {
  url: string
  alt: string
}

export interface ImageSelectorProps {
  word?: import('@/types/database').Word
  sharedOnly?: boolean
  visible: boolean
  onClose: () => void
  onSelect: (imageUrl: string) => void | boolean | Promise<void | boolean>
  currentImageUrl?: string
  dutchLemma: string
  englishTranslation: string
  partOfSpeech: string
  examples?: {
    nl: string
    en: string
    ru?: string
  }[]
}
