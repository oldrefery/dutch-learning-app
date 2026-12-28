import {
  additionalPreposition,
  prepositionTip,
  formatDutchHeadword,
  getHeadwordArticle,
  phraseAudioUrl,
} from '@woordenaar/domain'
import React from 'react'
import { useLearningProfile } from '@/hooks/useLearningProfile'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { CopyButton } from '@/components/CopyButton'
import { GlassIconButton } from '@/components/glass/buttons/GlassIconButton'
import { NonSwipeableArea } from '@/components/NonSwipeableArea'
import { formatWordForCopying } from '@/utils/wordTextFormatter'
import { isDisplayableRegister, getRegisterLabel } from '@/utils/registerUtils'
import { styles } from '../styles'
import { isWordFromDB, type WordSectionProps } from '../types'
import { CefrBadge } from '@/components/CefrBadge'
import { DictionaryConflictResolver } from '@/components/DictionaryConflictResolver'
import { DictionaryImportConflictResolver } from '@/components/DictionaryImportConflictResolver'

// Audio button component following HIG guidelines
interface AudioButtonProps {
  ttsUrl: string
  isPlayingAudio: boolean
  onPress: (url: string) => void
}

function AudioButton({ ttsUrl, isPlayingAudio, onPress }: AudioButtonProps) {
  const handleAudioPress = React.useCallback(() => {
    if (!isPlayingAudio) {
      onPress(ttsUrl)
    }
  }, [isPlayingAudio, onPress, ttsUrl])

  return (
    <GlassIconButton
      icon={isPlayingAudio ? 'volume-high' : 'volume-medium'}
      onPress={handleAudioPress}
      variant="tinted"
      size="medium"
      disabled={isPlayingAudio}
      accessibilityLabel="Play pronunciation"
      accessibilityHint="Plays audio pronunciation of the word"
    />
  )
}

function PrepositionTip({ prep }: { prep: string }) {
  const owner = useApplicationStore(s => s.currentUserId)
  const { scope } = useLearningProfile(owner ?? '')
  return (
    <TextThemed style={styles.grammarTagText} selectable>
      {prepositionTip(prep, scope?.language)}
    </TextThemed>
  )
}

export function HeaderSection({
  word,
  config,
  metadata,
  onForceRefresh,
  isPlayingAudio,
  onPlayPronunciation,
}: WordSectionProps) {
  const getTTSUrl = (): string | null => {
    if ('tts_url' in word && word.tts_url) return word.tts_url
    return phraseAudioUrl(word.dutch_lemma)
  }

  const preposition = additionalPreposition(word.dutch_lemma, word.preposition)
  const article = getHeadwordArticle(word.dutch_lemma, word.article)
  const ttsUrl = getTTSUrl()
  const canPlayAudio =
    config.enablePronunciation && ttsUrl && onPlayPronunciation

  return (
    <ViewThemed style={styles.headerSection}>
      {config.showHeader && (
        <TextThemed
          accessibilityRole="header"
          style={styles.wordTitle}
          selectable
        >
          {formatDutchHeadword(word.dutch_lemma, word.article)}
          {preposition ? ' ' + preposition : ''}
        </TextThemed>
      )}
      {isWordFromDB(word) && (
        <DictionaryConflictResolver key={word.word_id} word={word} />
      )}
      {isWordFromDB(word) && <DictionaryImportConflictResolver word={word} />}
      <ViewThemed style={styles.headerActionsRow}>
        <NonSwipeableArea style={styles.headerActions}>
          {/* Cache Status Badge */}
          {metadata && (
            <ViewThemed style={styles.cacheStatusContainer}>
              <ViewThemed
                style={[
                  styles.cacheBadge,
                  metadata.source === 'cache'
                    ? styles.cacheBadgeFromCache
                    : styles.cacheBadgeFromGemini,
                ]}
              >
                <TextThemed style={styles.cacheBadgeText}>
                  {metadata.source === 'cache' ? '📁 Cache' : '🤖 AI'}
                </TextThemed>
              </ViewThemed>

              {/* Force Refresh Button - only show for cached results */}
              {metadata.source === 'cache' && onForceRefresh && (
                <GlassIconButton
                  icon="refresh"
                  onPress={onForceRefresh}
                  variant="tinted"
                  size="medium"
                  accessibilityLabel="Force refresh"
                  accessibilityHint="Fetches fresh analysis from AI instead of using cache"
                />
              )}
            </ViewThemed>
          )}

          <CopyButton text={formatWordForCopying(word)} />
          {canPlayAudio && (
            <AudioButton
              ttsUrl={ttsUrl}
              isPlayingAudio={isPlayingAudio || false}
              onPress={onPlayPronunciation}
            />
          )}
        </NonSwipeableArea>
      </ViewThemed>

      {config.showGrammarInfo && (
        <ViewThemed style={styles.grammarInfo}>
          {isWordFromDB(word) && (
            <CefrBadge level={word.cefr_level} status={word.cefr_status} />
          )}
          <ViewThemed style={styles.grammarTag}>
            <TextThemed style={styles.grammarTagText} selectable>
              {word.part_of_speech || 'unknown'}
            </TextThemed>
          </ViewThemed>

          {article && (
            <ViewThemed style={styles.grammarTag}>
              <TextThemed style={styles.grammarTagText} selectable>
                {article}
              </TextThemed>
            </ViewThemed>
          )}

          {'plural' in word && word.plural && (
            <ViewThemed style={styles.grammarTag}>
              <TextThemed style={styles.grammarTagText} selectable>
                plural: {word.plural}
              </TextThemed>
            </ViewThemed>
          )}

          {word.is_irregular && (
            <ViewThemed style={styles.grammarTag}>
              <TextThemed style={styles.grammarTagText} selectable>
                irregular
              </TextThemed>
            </ViewThemed>
          )}

          {word.is_reflexive && (
            <ViewThemed style={styles.grammarTag}>
              <TextThemed style={styles.grammarTagText} selectable>
                reflexive
              </TextThemed>
            </ViewThemed>
          )}

          {word.is_separable && (
            <ViewThemed style={styles.grammarTag}>
              <TextThemed style={styles.grammarTagText} selectable>
                separable
              </TextThemed>
            </ViewThemed>
          )}

          {word.is_expression && (
            <ViewThemed style={styles.grammarTag}>
              <TextThemed style={styles.grammarTagText} selectable>
                {word.expression_type || 'expression'}
              </TextThemed>
            </ViewThemed>
          )}

          {'register' in word && isDisplayableRegister(word.register) && (
            <ViewThemed
              style={[
                styles.grammarTag,
                word.register === 'formal' && styles.registerFormalTag,
                word.register === 'informal' && styles.registerInformalTag,
              ]}
            >
              <TextThemed
                style={[
                  styles.grammarTagText,
                  word.register === 'formal' && styles.registerFormalText,
                  word.register === 'informal' && styles.registerInformalText,
                ]}
                selectable
              >
                {getRegisterLabel(word.register)}
              </TextThemed>
            </ViewThemed>
          )}

          {!!word.preposition?.trim() && (
            <ViewThemed style={styles.grammarTag}>
              <PrepositionTip prep={word.preposition} />
            </ViewThemed>
          )}
        </ViewThemed>
      )}

      {word.is_separable && word.prefix_part && word.root_verb && (
        <ViewThemed style={styles.separableInfo}>
          <TextThemed style={styles.separableText} selectable>
            <TextThemed style={styles.prefixText}>
              {word.prefix_part}
            </TextThemed>
            {' + '}
            {word.root_verb}
          </TextThemed>
        </ViewThemed>
      )}

      {/* Cache Timestamp - subtle display for cached data */}
      {metadata && metadata.source === 'cache' && metadata.cached_at && (
        <ViewThemed style={styles.cacheTimestamp}>
          <TextThemed style={styles.cacheTimestampText}>
            Cached: {new Date(metadata.cached_at).toLocaleDateString()}
          </TextThemed>
        </ViewThemed>
      )}
    </ViewThemed>
  )
}
