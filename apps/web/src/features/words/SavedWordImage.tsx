import Image from 'next/image'
import { isStoredWordIllustration } from './word-detail'

export function SavedWordImage({
  url,
  alt,
  size = 200,
  className = '',
}: {
  url: string
  alt: string
  size?: number
  className?: string
}) {
  const isIllustration = isStoredWordIllustration(url)
  return (
    <Image
      alt={alt}
      className={`block aspect-square h-auto max-w-full ${isIllustration ? 'object-contain' : 'object-cover'} ${className}`}
      height={size}
      src={url}
      unoptimized={isIllustration}
      width={size}
    />
  )
}
