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
  imageUrl: string | null | undefined
  onPress: () => void
}

function ChangeImageButton({ imageUrl, onPress }: ChangeImageButtonProps) {
  return (
    <GlassCapsuleButton
      icon="images"
      text={imageUrl ? 'Change Image' : 'Add Image'}
      onPress={onPress}
      variant="tinted"
      size="medium"
      accessibilityLabel={imageUrl ? 'Change image' : 'Add image'}
      accessibilityHint="Opens image selector to choose a new image"
    />
  )
}

export function ImageSection({
  word,
  config,
  onChangeImage,
  illustration,
  title = 'Visual',
}: WordSectionProps & { illustration?: WordCardIllustration; title?: string }) {
  if (!config.showImage) return null

  const imageUrl = word.image_url
  const imageSource =
    illustration?.source ?? (imageUrl ? { uri: imageUrl } : null)
  const changeImage =
    !illustration &&
    config.enableImageChange &&
    !(isWordFromDB(word) && word.dictionary_content_state?.mode === 'follow') &&
    onChangeImage
  if (!imageSource && !changeImage) return null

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
        {title}
      </TextThemed>

      <ViewThemed style={styles.imageContainer}>
        {imageSource && (
          <Image
            source={imageSource}
            style={
              illustration
                ? styles.illustration
                : [styles.wordImage, config.compact && styles.compactWordImage]
            }
            resizeMode={illustration ? 'contain' : 'cover'}
            accessible={illustration ? true : undefined}
            accessibilityLabel={illustration?.description}
          />
        )}

        {changeImage && (
          <NonSwipeableArea>
            <ChangeImageButton imageUrl={imageUrl} onPress={changeImage} />
          </NonSwipeableArea>
        )}
      </ViewThemed>
    </ViewThemed>
  )
}
