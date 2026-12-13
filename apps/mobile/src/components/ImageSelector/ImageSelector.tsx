import React, { useState, useEffect, useCallback, useRef } from 'react'
import {
  TouchableOpacity,
  Modal,
  ScrollView,
  Image,
  ActivityIndicator,
  TextInput,
} from 'react-native'
import { Ionicons } from '@expo/vector-icons'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { IMAGE_CONFIG } from '@/constants/AppConfig'
import { supabase } from '@/lib/supabaseClient'
import { withSessionRetry } from '@/lib/supabase'
import { getImageSelectorStyles } from './styles'
import type { ImageOption, ImageSelectorProps } from './types'
import { Sentry } from '@/lib/sentry'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { WordIllustrationPicker } from './WordIllustrationPicker'

function selectorHint(
  sharedOnly: boolean | undefined,
  word: ImageSelectorProps['word']
) {
  return sharedOnly
    ? 'Shared illustration'
    : word
      ? 'Choosing a photo changes only your card.'
      : 'This image is personal. Save and link the word to a dictionary meaning to share an illustration.'
}
export default function ImageSelector({
  word,
  sharedOnly,
  visible,
  onClose,
  onSelect,
  currentImageUrl,
  dutchLemma,
  englishTranslation,
  partOfSpeech,
  examples,
}: ImageSelectorProps) {
  const searchVisible = visible && !sharedOnly
  const [images, setImages] = useState<ImageOption[]>([])
  const [loading, setLoading] = useState(visible)
  const [loadingMore, setLoadingMore] = useState(false)
  const [usingIllustration, setUsingIllustration] = useState(false)
  const [selectingImage, setSelectingImage] = useState(false)
  const selectionInProgress = useRef(false)
  const [error, setError] = useState<string | null>(null)
  const [offset, setOffset] = useState(0)
  const [searchQuery, setSearchQuery] = useState(englishTranslation)
  const [previousProps, setPreviousProps] = useState({
    visible,
    englishTranslation,
  })
  const [request, setRequest] = useState(
    searchVisible ? { query: englishTranslation, partOfSpeech, examples } : null
  )
  if (
    previousProps.visible !== visible ||
    previousProps.englishTranslation !== englishTranslation
  ) {
    const query =
      previousProps.englishTranslation !== englishTranslation
        ? englishTranslation
        : searchQuery
    setPreviousProps({ visible, englishTranslation })
    setSearchQuery(query)
    setImages([])
    setError(null)
    setOffset(0)
    setLoading(visible && Boolean(query.trim()))
    setLoadingMore(false)
    setRequest(
      searchVisible && query.trim() ? { query, partOfSpeech, examples } : null
    )
  }
  const colorScheme = useNormalizedColorScheme()
  const styles = getImageSelectorStyles(colorScheme)

  const loadImages = useCallback(() => {
    if (!searchQuery.trim()) {
      setError('Please enter a search query')
      return
    }
    setLoading(true)
    setError(null)
    setImages([])
    setOffset(0)
    setRequest({ query: searchQuery, partOfSpeech, examples })
  }, [searchQuery, partOfSpeech, examples])

  useEffect(() => {
    if (!request) return
    let active = true
    void withSessionRetry(async () => {
      const { data, error: responseError } = await supabase.functions.invoke(
        'get-multiple-images',
        {
          body: {
            englishTranslation: request.query,
            partOfSpeech: request.partOfSpeech,
            examples: request.examples,
            count: IMAGE_CONFIG.SELECTOR_OPTIONS_COUNT,
          },
        }
      )
      if (responseError) throw new Error(responseError.message)
      return data
    }, 'loadImages')
      .then(result => {
        if (active) setImages(result?.images || [])
      })
      .catch(err => {
        if (!active) return
        setError('Failed to load image options. Please try again.')
        Sentry.captureException(err, {
          tags: { operation: 'loadImages' },
          extra: {
            message: 'Failed to load images',
            searchQuery: request.query,
            partOfSpeech: request.partOfSpeech,
          },
        })
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [request])

  const loadMoreImages = useCallback(async () => {
    setLoadingMore(true)
    setError(null)

    try {
      const nextOffset = offset + IMAGE_CONFIG.SELECTOR_OPTIONS_COUNT

      const result = await withSessionRetry(async () => {
        const { data, error } = await supabase.functions.invoke(
          'get-multiple-images',
          {
            body: {
              englishTranslation: searchQuery,
              partOfSpeech,
              examples,
              count: IMAGE_CONFIG.SELECTOR_OPTIONS_COUNT,
              offset: nextOffset,
            },
          }
        )

        if (error) throw new Error(error.message)
        return data
      }, 'loadMoreImages')

      const newImages = result?.images || []

      if (newImages.length > 0) {
        setImages(prevImages => [...prevImages, ...newImages])
        setOffset(nextOffset)
      } else {
        setError('No more images available for this search.')
      }
    } catch (err) {
      setError('Failed to load more images. Please try again.')
      Sentry.captureException(err, {
        tags: { operation: 'loadMoreImages' },
        extra: {
          message: 'Failed to load more images',
          searchQuery,
          partOfSpeech,
          offset,
        },
      })
    } finally {
      setLoadingMore(false)
    }
  }, [searchQuery, partOfSpeech, examples, offset])

  const handleImageSelect = async (imageUrl: string) => {
    if (selectionInProgress.current) return false
    selectionInProgress.current = true
    setSelectingImage(true)
    try {
      if ((await onSelect(imageUrl)) === false) return false
      onClose()
      return true
    } finally {
      selectionInProgress.current = false
      setSelectingImage(false)
    }
  }

  const handleClose = () => {
    if (!selectionInProgress.current && !usingIllustration) onClose()
  }

  const renderLoadingState = () => (
    <ViewThemed style={styles.loadingContainer}>
      <ActivityIndicator size="large" color={Colors.primary.DEFAULT} />
      <TextThemed style={styles.loadingText}>
        Finding better images...
      </TextThemed>
    </ViewThemed>
  )

  const renderErrorState = () => (
    <ViewThemed style={styles.errorContainer}>
      <TextThemed style={styles.errorText}>{error}</TextThemed>
      <TouchableOpacity onPress={loadImages} style={styles.retryButton}>
        <TextThemed style={styles.retryButtonText}>Try Again</TextThemed>
      </TouchableOpacity>
    </ViewThemed>
  )

  const renderImageGrid = () => (
    <>
      <ViewThemed style={styles.gridContainer}>
        {images.map((image, index) => (
          <TouchableOpacity
            key={index}
            style={[
              styles.imageOption,
              currentImageUrl === image.url && styles.currentImage,
            ]}
            accessibilityRole="button"
            accessibilityLabel={image.alt}
            disabled={usingIllustration || selectingImage}
            onPress={() => void handleImageSelect(image.url)}
          >
            <Image source={{ uri: image.url }} style={styles.optionImage} />
            {currentImageUrl === image.url && (
              <ViewThemed style={styles.currentBadge}>
                <Ionicons
                  name="checkmark-circle"
                  size={20}
                  color={Colors.success.DEFAULT}
                />
                <TextThemed style={styles.currentText}>Current</TextThemed>
              </ViewThemed>
            )}
          </TouchableOpacity>
        ))}
      </ViewThemed>

      {/* Load More Button */}
      {images.length > 0 && (
        <ViewThemed style={styles.loadMoreContainer}>
          <TouchableOpacity
            style={[
              styles.loadMoreButton,
              loadingMore && styles.loadMoreButtonDisabled,
            ]}
            onPress={loadMoreImages}
            disabled={loadingMore}
          >
            {loadingMore ? (
              <ActivityIndicator size="small" color={Colors.primary.DEFAULT} />
            ) : (
              <TextThemed style={styles.loadMoreText}>
                Load More Images
              </TextThemed>
            )}
          </TouchableOpacity>
        </ViewThemed>
      )}
    </>
  )

  const renderContent = () => {
    if (loading) {
      return renderLoadingState()
    }

    if (error) {
      return renderErrorState()
    }

    return renderImageGrid()
  }

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleClose}
    >
      <ViewThemed style={styles.container}>
        <ViewThemed style={styles.header}>
          <TextThemed style={styles.title}>Choose Image</TextThemed>
          <TouchableOpacity
            disabled={selectingImage || usingIllustration}
            accessibilityLabel="Close image selector"
            accessibilityRole="button"
            onPress={handleClose}
            style={styles.closeButton}
          >
            <Ionicons
              name="close"
              size={24}
              color={
                colorScheme === 'dark'
                  ? Colors.dark.textSecondary
                  : Colors.light.textSecondary
              }
            />
          </TouchableOpacity>
        </ViewThemed>

        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <TextThemed style={styles.subtitle}>
            {selectorHint(sharedOnly, word)}
          </TextThemed>

          {visible && (
            <WordIllustrationPicker
              personalChoice={word?.dictionary_image_override}
              currentImageUrl={currentImageUrl}
              card={
                word
                  ? {
                      userId: word.user_id,
                      wordId: word.word_id,
                      entryId:
                        word.dictionary_content_state?.reference?.entry_id ??
                        word.dictionary_image_entry_id,
                    }
                  : undefined
              }
              sharedOnly={sharedOnly}
              key={JSON.stringify([
                word?.user_id,
                word?.word_id,
                dutchLemma,
                englishTranslation,
              ])}
              disabled={selectingImage}
              dutchLemma={dutchLemma}
              translation={englishTranslation}
              onUse={handleImageSelect}
              onUsingChange={setUsingIllustration}
            />
          )}

          {!sharedOnly && (
            <>
              <ViewThemed style={styles.searchContainer}>
                <TextInput
                  style={[
                    styles.searchInput,
                    {
                      color:
                        colorScheme === 'dark'
                          ? Colors.dark.text
                          : Colors.light.text,
                      backgroundColor:
                        colorScheme === 'dark'
                          ? Colors.dark.backgroundSecondary
                          : Colors.light.backgroundSecondary,
                      borderColor:
                        colorScheme === 'dark'
                          ? Colors.dark.border
                          : Colors.light.border,
                    },
                  ]}
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder="Change search query..."
                  placeholderTextColor={
                    colorScheme === 'dark'
                      ? Colors.dark.textSecondary
                      : Colors.light.textSecondary
                  }
                  returnKeyType="search"
                  onSubmitEditing={loadImages}
                />
                <TouchableOpacity
                  style={styles.searchButton}
                  onPress={loadImages}
                  disabled={loading}
                >
                  <Ionicons
                    name="search"
                    size={20}
                    color={Colors.background.primary}
                  />
                </TouchableOpacity>
              </ViewThemed>
              {renderContent()}
            </>
          )}
        </ScrollView>
      </ViewThemed>
    </Modal>
  )
}
