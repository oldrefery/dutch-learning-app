import React from 'react'
import { Image } from 'react-native'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { GlassCapsuleButton } from '@/components/glass/buttons'
import { NonSwipeableArea } from '@/components/NonSwipeableArea'
import { styles } from '../styles'
import type { WordCardIllustration, WordSectionProps } from '../types'
import { isWordFromDB } from '../types'

// Change the image button component following HIG guidelines
interface ChangeImageButtonProps {
  sharedOnly: boolean
  hasImage: boolean
  onPress: () => void
}

function ChangeImageButton({
  hasImage,
  onPress,
  sharedOnly,
}: ChangeImageButtonProps) {
  const label = sharedOnly
    ? 'Card illustration'
    : hasImage
      ? 'Change Image'
      : 'Add Image'
  return (
    <GlassCapsuleButton
      icon="images"
      text={label}
      onPress={onPress}
      variant="tinted"
      size="medium"
      accessibilityLabel={
        sharedOnly
          ? 'Card illustration'
          : hasImage
            ? 'Change image'
            : 'Add image'
      }
      accessibilityHint={
        sharedOnly
          ? 'Preview an illustration for your card or everyone learning this meaning'
          : 'Opens image selector to choose a new image'
      }
    />
  )
}

export function ImageSection({
  word,
  config,
  onChangeImage,
  illustration,
  generated = false,
  imageOnly = false,
}: WordSectionProps & {
  illustration?: WordCardIllustration
  generated?: boolean
  imageOnly?: boolean
}) {
  if (!config.showImage) return null

  const imageUrl = word.image_url
  const imageSource =
    illustration?.source ?? (imageUrl ? { uri: imageUrl } : null)
  const sharedOnly =
    isWordFromDB(word) && word.dictionary_content_state?.mode === 'follow'
  const changeImage = config.enableImageChange && onChangeImage
  if (!imageSource && !changeImage) return null
  const fitIllustration = Boolean(illustration || generated)
  const image = imageSource && (
    <Image
      source={imageSource}
      style={
        fitIllustration
          ? styles.illustration
          : [styles.wordImage, config.compact && styles.compactWordImage]
      }
      resizeMode={fitIllustration ? 'contain' : 'cover'}
      accessible={fitIllustration ? true : undefined}
      accessibilityLabel={
        illustration?.description ??
        (generated ? `Illustration for ${word.dutch_lemma}` : undefined)
      }
    />
  )
  if (imageOnly)
    return <ViewThemed style={styles.imageContainer}>{image}</ViewThemed>

  return (
    <ViewThemed
      style={[styles.section, config.compact && styles.compactSection]}
    >
      <TextThemed
        style={[
          styles.sectionTitle,
          config.compact && styles.compactSectionTitle,
        ]}
      >
        <TextThemed style={styles.sectionIcon}>🖼️</TextThemed>
        Visual
      </TextThemed>

      <ViewThemed style={styles.imageContainer}>
        {image}
        {changeImage && (
          <NonSwipeableArea>
            <ChangeImageButton
              sharedOnly={sharedOnly}
              hasImage={Boolean(imageSource)}
              onPress={changeImage}
            />
          </NonSwipeableArea>
        )}
      </ViewThemed>
    </ViewThemed>
  )
}
