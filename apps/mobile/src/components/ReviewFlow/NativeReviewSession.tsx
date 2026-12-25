import { useStudyTime } from './useStudyTime'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react'
import { ScrollView } from 'react-native'
import { dailyAction } from '@/services/dailyAction'
import { ROUTES } from '@/constants/Routes'
import { useRouter, useFocusEffect } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  browseReviewHistory,
  previousReviewWord,
  returnToReviewQuestion,
  openReviewDetails,
  closeReviewDetails,
  setReviewManualRecognition,
  summarizeReviewFlow,
  nextLessonReview,
} from '@woordenaar/domain'
import type { ReviewSession } from '@/types/ReviewTypes'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { useAudioPlayer } from '@/hooks/useAudioPlayer'
import { getNativeReviewSession } from '@/features/review/session'
import { attachNativeReviewLifecycle } from '@/features/review/lifecycle'
import { DailyGoal } from '@/components/DailyGoal'
import { isDueOnLocalDate } from '@/utils/dateUtils'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { StarterPracticeAction } from '@/components/StarterPracticePrompt'
import { recordLessonStep } from '@/services/firstLesson'
import {
  flushFirstLesson,
  hasCompletedStarterTrial,
} from '@/services/starterPractice'
import { ManualRecognitionPreference } from './ManualRecognitionPreference'
import { ReviewFlowButton } from './ReviewFlowButton'
import { ReviewFlowContent } from './ReviewFlowContent'
import { ReviewFlowControls } from './ReviewFlowControls'
import { ReviewCorrectionControls } from './ReviewCorrectionControls'
import { reviewFlowStyles as styles } from './styles'

export function NativeReviewSession({
  session,
  userId,
}: {
  session: ReviewSession
  userId: string
}) {
  const manual = useSettingsStore(
    state => state.manualRecognitionByUser[userId] === true
  )
  const controller = useMemo(
    () => getNativeReviewSession(session, userId, manual),
    [session, userId, manual]
  )
  const flow = useSyncExternalStore(
    controller.subscribe,
    controller.getSnapshot,
    controller.getSnapshot
  )
  const insets = useSafeAreaInsets()
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null)
  const { playAudio, isPlaying } = useAudioPlayer()
  useFocusEffect(
    useCallback(() => attachNativeReviewLifecycle(controller), [controller])
  )
  useEffect(() => {
    controller.transition(state => setReviewManualRecognition(state, manual))
  }, [controller, manual])
  const historyIndex = flow.view.kind === 'history' ? flow.view.index : null
  const displayed =
    historyIndex === null ? flow.active : flow.history[historyIndex].question
  const displayedId = displayed?.question.id
  const viewKind = flow.view.kind
  const showingDetails =
    flow.view.kind === 'details' ||
    (flow.view.kind === 'history' && flow.view.details)
  const showingAnswer =
    !!displayed?.revealed &&
    (displayed.question.mode !== 'recognition' ||
      displayed.answeredCorrectly === false)
  useEffect(() => {
    scroll.current?.scrollTo({ y: 0, animated: false })
  }, [displayedId, viewKind, showingDetails, showingAnswer])
  const play = useCallback(
    (url?: string) => {
      const word = displayed?.question.payload.word
      if (word) void playAudio(url, word.dutch_lemma, word.tts_url)
    },
    [displayed, playAudio]
  )
  const summary = summarizeReviewFlow(flow)
  const router = useRouter()
  const today =
    session.config.scope === 'all-due' && !!session.config.todayLimit
  useEffect(() => {
    if (today) void dailyAction(userId, 'plan_started')
  }, [today, userId])
  useEffect(() => {
    if (today && summary.finished && summary.assessed > 0)
      void dailyAction(userId, 'review_finished')
  }, [today, userId, summary.finished, summary.assessed])
  const busy =
    controller.areWritesBlocked() ||
    flow.active?.submission?.status === 'saving' ||
    flow.active?.submission?.status === 'failed'
  const studyEvents = useStudyTime(
    userId,
    !!flow.active && !busy && !summary.finished
  )
  const exit = () => {
    if (
      controller.exit() &&
      useApplicationStore.getState().currentUserId === userId
    ) {
      if (starterWordIds && !summary.finished && summary.assessed > 0) {
        void flushFirstLesson(userId, starterWordIds)
      }
      useApplicationStore.getState().endReviewSession()
      if (today) router.navigate(ROUTES.TABS.HOME)
    }
  }
  const starterWordIds =
    session.config.scope === 'starter-practice' ? session.config.wordIds : null
  const flushed = useRef<string | null>(null)
  useEffect(() => {
    if (
      starterWordIds &&
      summary.finished &&
      summary.assessed > 0 &&
      flushed.current !== flow.sessionId
    ) {
      flushed.current = flow.sessionId
      void flushFirstLesson(userId, starterWordIds)
    }
  }, [
    flow.sessionId,
    starterWordIds,
    summary.finished,
    summary.assessed,
    userId,
  ])
  const reported = useRef(false)
  useFocusEffect(
    useCallback(() => {
      if (
        starterWordIds &&
        displayedId &&
        historyIndex === null &&
        !reported.current
      ) {
        reported.current = true
        void recordLessonStep(userId, 'question')
      }
    }, [userId, starterWordIds, displayedId, historyIndex])
  )
  const starterPracticeFinished = useApplicationStore(
    state =>
      starterWordIds !== null &&
      hasCompletedStarterTrial(userId, starterWordIds, state.words)
  )
  const due = useApplicationStore(state =>
    summary.finished
      ? state.words.filter(
          w => w.user_id === userId && isDueOnLocalDate(w.next_review_date)
        ).length
      : 0
  )
  const nextReview = useApplicationStore(state =>
    starterWordIds && starterPracticeFinished && summary.finished
      ? nextLessonReview(
          starterWordIds.map(
            id =>
              state.words.find(
                word => word.word_id === id && word.user_id === userId
              )?.next_review_date
          )
        )
      : null
  )
  return (
    <ViewThemed
      {...studyEvents}
      testID="screen-review"
      style={[styles.root, { paddingTop: insets.top }]}
    >
      <ScrollView
        ref={scroll}
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: insets.bottom + 24 },
        ]}
      >
        <TextThemed style={styles.title} accessibilityLiveRegion="polite">
          {historyIndex !== null
            ? `History ${historyIndex + 1} / ${flow.history.length}`
            : summary.finished
              ? 'Session Complete!'
              : `Word ${flow.history.length + 1} / ${session.words.length}`}
        </TextThemed>
        <TextThemed>
          {summary.assessed} reviewed · {summary.skipped} skipped
        </TextThemed>
        <ViewThemed style={styles.row}>
          <ReviewFlowButton
            label="Previous word"
            disabled={!flow.history.length || historyIndex === 0}
            onPress={() => controller.transition(previousReviewWord)}
          />
          {historyIndex !== null && (
            <>
              <ReviewFlowButton
                label="Next reviewed word"
                disabled={historyIndex >= flow.history.length - 1}
                onPress={() =>
                  controller.transition(state =>
                    browseReviewHistory(state, historyIndex + 1)
                  )
                }
              />
              <ReviewFlowButton
                label={
                  flow.active ? 'Return to current question' : 'Back to summary'
                }
                onPress={() => controller.transition(returnToReviewQuestion)}
              />
            </>
          )}
          {displayed && (
            <ReviewFlowButton
              label={
                showingDetails
                  ? showingAnswer
                    ? 'Back to answer'
                    : 'Back to question'
                  : 'Full details'
              }
              onPress={() =>
                controller.transition(
                  showingDetails ? closeReviewDetails : openReviewDetails
                )
              }
            />
          )}
        </ViewThemed>
        <ReviewFlowContent
          showingAnswer={showingAnswer}
          showingDetails={showingDetails}
          flow={flow}
          controller={controller}
          playAudio={play}
          isPlaying={isPlaying}
        />
        <ReviewFlowControls flow={flow} controller={controller} />
        <ReviewCorrectionControls flow={flow} controller={controller} />
        {summary.finished && historyIndex === null && (
          <TextThemed>
            Again {summary.counts.again} · Hard {summary.counts.hard} · Good{' '}
            {summary.counts.good} · Easy {summary.counts.easy}
          </TextThemed>
        )}
        {summary.finished && historyIndex === null && (
          <DailyGoal owner={userId} completion due={due} />
        )}
        {nextReview && historyIndex === null && (
          <TextThemed accessibilityLiveRegion="polite">{nextReview}</TextThemed>
        )}
        {summary.finished &&
          historyIndex === null &&
          starterPracticeFinished && (
            <StarterPracticeAction
              userId={userId}
              trial={false}
              label="Continue with the A1 pack"
            />
          )}
        <ManualRecognitionPreference userId={userId} duringSession />
        <ReviewFlowButton
          label={exitLabel(today, summary.finished)}
          disabled={busy}
          onPress={exit}
        />
      </ScrollView>
    </ViewThemed>
  )
}

function exitLabel(today: boolean, finished: boolean) {
  if (today) return finished ? 'Back to today’s plan' : 'Pause practice'
  return finished ? 'Choose another mode' : 'Finish session'
}
