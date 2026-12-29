import { Pressable } from 'react-native'
import {
  recallCue,
  formatDutchHeadword,
  revealReviewAnswer,
} from '@woordenaar/domain'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { UniversalWordCard } from '@/components/UniversalWordCard'
import { RecognitionCard } from '@/components/ReviewModes/RecognitionCard'
import { MeaningRecallCard } from '@/components/ReviewModes/MeaningRecallCard'
import { DutchProductionCard } from '@/components/ReviewModes/DutchProductionCard'
import { Colors } from '@/constants/Colors'
import type {
  NativeReviewController,
  NativeReviewFlow,
} from '@/features/review/controller'
import { ReviewAnswer } from './ReviewAnswer'
import { reviewFlowStyles as styles } from './styles'

const fullCardConfig = {
  scrollable: false,
  enableImageChange: false,
  showHeader: false,
}

function ReviewFeedback({
  active,
  history,
}: {
  active: NonNullable<NativeReviewFlow['active']>
  history: boolean
}) {
  return (
    <>
      {active.answeredCorrectly === true && (
        <ViewThemed
          style={[styles.feedback, { borderColor: Colors.success.DEFAULT }]}
        >
          <TextThemed accessibilityLiveRegion="polite">
            ✓ Correct
            {!history &&
              (active.manualRecognition
                ? ' — choose a rating below.'
                : ' — Good by default.')}
          </TextThemed>
        </ViewThemed>
      )}
      {active.answeredCorrectly === false && (
        <TextThemed accessibilityRole="alert">
          {history
            ? 'Incorrect answer'
            : 'Incorrect — read the card, then Continue to record Again.'}
        </TextThemed>
      )}
      {active.assisted && (
        <TextThemed accessibilityRole="alert">
          Answer viewed before responding.
          {!history && ' Choose Again or skip without rating.'}
        </TextThemed>
      )}
    </>
  )
}

export function ReviewFlowContent({
  flow,
  showingAnswer,
  showingDetails,
  controller,
  playAudio,
  isPlaying,
}: {
  flow: NativeReviewFlow
  showingAnswer: boolean
  showingDetails: boolean
  controller: NativeReviewController
  playAudio: (url?: string) => void
  isPlaying: boolean
}) {
  const history =
    flow.view.kind === 'history' ? flow.history[flow.view.index] : null
  const active = history?.question ?? flow.active
  if (!active) return null
  const question = active.question
  const { word, translation, explanation } = question.payload
  const cues =
    question.mode === 'dutch-production'
      ? recallCue(word.dutch_lemma, word.translations).cues
      : undefined
  return (
    <>
      {explanation && (
        <TextThemed style={styles.note}>{explanation}</TextThemed>
      )}
      {history && (
        <TextThemed accessibilityLiveRegion="polite">
          {history.result.kind === 'skipped'
            ? 'Skipped without rating'
            : `Recorded: ${history.result.assessment}`}
        </TextThemed>
      )}
      <ReviewFeedback active={active} history={Boolean(history)} />
      {showingDetails ? (
        <>
          <TextThemed
            accessibilityRole="header"
            style={styles.title}
            selectable
          >
            {formatDutchHeadword(word.dutch_lemma, word.article)}
          </TextThemed>
          <UniversalWordCard
            word={word}
            config={fullCardConfig}
            isPlayingAudio={isPlaying}
            onPlayPronunciation={playAudio}
          />
        </>
      ) : showingAnswer ? (
        <ReviewAnswer
          key={question.id}
          word={word}
          userId={flow.userId}
          isPlaying={isPlaying}
          playAudio={playAudio}
        />
      ) : question.mode === 'recognition' ? (
        <RecognitionCard
          word={word}
          options={[...question.options]}
          selectedOptionId={active.selectedOptionId}
          isPlayingAudio={isPlaying}
          onPlayPronunciation={playAudio}
          disabled={
            controller.areWritesBlocked() ||
            Boolean(history) ||
            !flow.foreground ||
            active.answeredAt !== null ||
            active.assisted
          }
          onSelectOption={option => controller.selectOption(option.id)}
        />
      ) : question.mode === 'dutch-production' ? (
        <DutchProductionCard
          prompt={cues?.en || cues?.ru || translation || ''}
          secondaryPrompt={cues?.ru}
        />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Reveal meaning"
          disabled={Boolean(history) || !flow.foreground}
          onPress={() =>
            controller.transition(state =>
              revealReviewAnswer(state, question.id, Date.now())
            )
          }
        >
          <MeaningRecallCard
            word={word}
            isPlayingAudio={isPlaying}
            onPlayPronunciation={playAudio}
          />
        </Pressable>
      )}
    </>
  )
}
