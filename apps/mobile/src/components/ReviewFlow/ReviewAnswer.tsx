import { useIllustratedWord } from '@/hooks/useSharedIllustration'
import { useLearningProfile } from '@/hooks/useLearningProfile'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'
import {
  reviewExample,
  formatDutchHeadword,
  phraseAudioUrl,
} from '@woordenaar/domain'
import { CefrBadge } from '@/components/CefrBadge'
import { PronunciationButton } from '@/components/ReviewCard/PronunciationButton'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { getWordCardImage } from '@/components/UniversalWordCard/mnemonicIllustrations'
import { ImageSection } from '@/components/UniversalWordCard/sections/ImageSection'
import { Colors } from '@/constants/Colors'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { Word } from '@/types/database'
import { ReviewFlowButton } from './ReviewFlowButton'
import { reviewFlowStyles as styles } from './styles'

interface ReviewAnswerProps {
  word: Word
  userId: string
  playAudio: (url?: string) => void
  isPlaying: boolean
}

const languageNames = { en: 'English', ru: 'Russian' }

export function ReviewAnswer({
  word,
  userId,
  playAudio,
  isPlaying,
}: ReviewAnswerProps) {
  const preferred = useSettingsStore(
    state => state.reviewLanguageByUser[userId] ?? 'en'
  )
  const setLanguage = useSettingsStore(state => state.setReviewLanguage)
  const illustratedWord = useIllustratedWord(word)
  const [expanded, setExpanded] = useState(false)
  const translations = {
    en: word.translations.en.find(text => text.trim())?.trim(),
    ru: word.translations.ru?.find(text => text.trim())?.trim(),
  }
  const primary = translations[preferred]
    ? preferred
    : preferred === 'en'
      ? 'ru'
      : 'en'
  const other = primary === 'en' ? 'ru' : 'en'
  const { scope, loading } = useLearningProfile(userId, true)
  const example = loading
    ? undefined
    : reviewExample(
        scope,
        word.dutch_lemma,
        word.examples,
        translations[primary]
      )
  const exampleLanguage = example?.[primary]?.trim() ? primary : other
  const otherLanguage = languageNames[other]

  return (
    <View style={answer.card} testID="review-answer">
      <View style={styles.row}>
        <TextThemed
          accessibilityRole="header"
          accessibilityLanguage="nl-NL"
          style={[styles.title, answer.heading]}
          selectable
        >
          {formatDutchHeadword(word.dutch_lemma, word.article)}
        </TextThemed>
        <PronunciationButton
          ttsUrl={word.tts_url || phraseAudioUrl(word.dutch_lemma)}
          isPlayingAudio={isPlaying}
          onPress={playAudio}
        />
      </View>
      <View style={styles.row}>
        <TextThemed
          accessibilityLanguage={primary}
          style={answer.translation}
          selectable
        >
          {translations[primary] ?? 'Translation unavailable'}
        </TextThemed>
        {word.cefr_level && (
          <CefrBadge
            level={word.cefr_level}
            status={word.cefr_status}
            compact
          />
        )}
      </View>
      {example && (
        <ViewThemed
          style={answer.example}
          lightColor={Colors.background.secondary}
          darkColor={Colors.dark.backgroundSecondary}
        >
          <TextThemed
            accessibilityLanguage="nl-NL"
            style={styles.label}
            selectable
          >
            {example.nl}
          </TextThemed>
          {example[exampleLanguage]?.trim() && (
            <TextThemed accessibilityLanguage={exampleLanguage} selectable>
              {example[exampleLanguage]}
            </TextThemed>
          )}
        </ViewThemed>
      )}
      <ImageSection
        word={illustratedWord}
        config={{ showImage: true }}
        {...getWordCardImage(illustratedWord)}
        imageOnly
      />
      {translations[other] && (
        <>
          <View style={styles.row}>
            <ReviewFlowButton
              label={`${expanded ? 'Hide' : 'Show'} ${otherLanguage}`}
              expanded={expanded}
              onPress={() => setExpanded(!expanded)}
            />
            {expanded && (
              <ReviewFlowButton
                label={`Use ${otherLanguage} first`}
                onPress={() => setLanguage(userId, other)}
              />
            )}
          </View>
          {expanded && (
            <View accessibilityLiveRegion="polite" style={answer.secondary}>
              <TextThemed
                accessibilityLanguage={other}
                style={styles.label}
                selectable
              >
                {translations[other]}
              </TextThemed>
              {exampleLanguage !== other && example?.[other]?.trim() && (
                <TextThemed accessibilityLanguage={other} selectable>
                  {example[other]}
                </TextThemed>
              )}
            </View>
          )}
        </>
      )}
    </View>
  )
}

const answer = StyleSheet.create({
  card: { gap: 12 },
  heading: { flex: 1 },
  translation: { fontSize: 20, fontWeight: '600', flexShrink: 1 },
  example: {
    gap: 6,
    padding: 12,
    borderLeftWidth: 3,
    borderLeftColor: Colors.primary.DEFAULT,
    borderRadius: 8,
  },
  secondary: { gap: 6 },
})
