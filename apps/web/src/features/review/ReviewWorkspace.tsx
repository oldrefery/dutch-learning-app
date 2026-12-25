'use client'

import { useStudyTime } from './useStudyTime'
import { useTodayReview } from '@/features/goals/useTodayReview'
import { DailyGoal } from '@/features/goals/DailyGoal'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Check, Headphones, Volume2, X } from 'lucide-react'
import { formatDutchHeadword, nextLessonReview } from '@woordenaar/domain'
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
} from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { recordLessonStep } from '@/features/collections/FirstLesson'
import { useWebSettings } from '@/features/settings/useWebSettings'
import { ReviewCard } from './ReviewCard'
import { ReviewSetup } from './ReviewSetup'
import { ReviewDetails } from './ReviewDetails'
import { getReviewMistakeWords, ReviewMistakeCard } from './ReviewMistakes'
import { ReviewContent } from './ReviewContent'
import { ReviewCorrectionControls } from './ReviewCorrectionControls'
import { ReviewSessionControls } from './ReviewSessionControls'
import { ReviewSessionNavigation } from './ReviewSessionNavigation'
import { useReviewKeyboard } from './useReviewKeyboard'
import { ReviewCollectionLabel } from './ReviewCollectionLabel'
import { useAudioReviewPlayback } from './useAudioReviewPlayback'
import { useReviewSession } from './useReviewSession'
import { ReviewDetailCache } from './review-detail-cache'
import { getPreferredTranslation } from './review-domain'
import {
  deserializeReviewWorkspace,
  type SerializedReviewWorkspaceData,
} from './review-serialization'
import type {
  ReviewAssessment,
  ReviewScope,
  ReviewWorkspaceData,
} from './types'
import styles from './Review.module.css'

const MODE_LABELS = {
  recognition: 'Recognition',
  'meaning-recall': 'Meaning recall',
  'dutch-production': 'Dutch production',
} as const

function Completion({
  userId,
  detailCache,
  detailRevision,
  mistakes,
  counts,
  nextReview,
  onChangeMode,
  onRestart,
  refreshing,
  total,
}: {
  userId: string
  detailCache: ReviewDetailCache
  detailRevision: number
  mistakes: ReturnType<typeof getReviewMistakeWords>
  nextReview: string | null
  counts: Record<ReviewAssessment, number>
  onChangeMode: () => void
  onRestart: () => void
  refreshing: boolean
  total: number
}) {
  const [selected, setSelected] = useState<string | null>(null)
  const index = mistakes.findIndex(word => word.id === selected)
  if (index >= 0)
    return (
      <ReviewMistakeCard
        userId={userId}
        detailCache={detailCache}
        detailRevision={detailRevision}
        words={mistakes}
        index={index}
        onSelect={setSelected}
        onBack={() => setSelected(null)}
      />
    )

  return (
    <section className={styles.completion}>
      <span aria-hidden="true" className={styles.completionIcon}>
        <Check size={28} strokeWidth={2.2} />
      </span>
      <h1>Session complete</h1>
      <p className="dw-support">
        You reviewed {total} {total === 1 ? 'word' : 'words'}. Progress is
        saved.
      </p>

      {nextReview && <p role="status">{nextReview}</p>}
      <dl className={styles.completionStats}>
        {(Object.entries(counts) as [ReviewAssessment, number][]).map(
          ([assessment, count]) => (
            <div
              className={`${styles.completionStat} ${styles[assessment]}`}
              key={assessment}
            >
              <dt>{assessment}</dt>
              <dd>{count}</dd>
            </div>
          )
        )}
      </dl>

      {mistakes.length > 0 && (
        <section className={styles.attention} aria-label="Words rated Again">
          <h2 className="font-semibold">Words rated Again</h2>
          <ul className="my-3 grid gap-1">
            {mistakes.map(word => (
              <li key={word.id}>
                {formatDutchHeadword(word.dutchLemma, word.article)} ·{' '}
                {getPreferredTranslation(word) ?? 'Translation unavailable'}
              </li>
            ))}
          </ul>
          <Button type="button" onClick={() => setSelected(mistakes[0].id)}>
            Review {mistakes.length}{' '}
            {mistakes.length === 1 ? 'mistake' : 'mistakes'}
          </Button>
        </section>
      )}

      <div className={styles.completionActions}>
        <Button disabled={refreshing} onClick={onRestart} type="button">
          Review due words again
        </Button>
        <Button onClick={onChangeMode} type="button" variant="secondary">
          Change mode
        </Button>
        <Link className="dw-button dw-button--secondary" href="/app/insights">
          View insights
        </Link>
        <Link className="dw-button dw-button--ghost" href="/app/collections">
          Back to collections
        </Link>
      </div>
    </section>
  )
}

function AccountReviewWorkspace({
  canUseAi,
  showGoal,
  bounded = false,
  quick = false,
  today = false,
  reminder = false,
  firstLesson = false,
  data,
  initialCollectionId,
  initialScope,
  userId,
}: Omit<ReviewWorkspaceProps, 'data'> & { data: ReviewWorkspaceData }) {
  const router = useRouter()
  const [refreshingDictionary, startRefresh] = useTransition()
  const refreshDictionary = useCallback(
    () => startRefresh(() => router.refresh()),
    [router]
  )
  const session = useReviewSession(
    data,
    initialScope,
    initialCollectionId,
    userId,
    'adaptive',
    data.dictionaryContentEnabled ? refreshDictionary : undefined,
    refreshingDictionary,
    bounded
  )
  const collections = session.batchCollections ?? data.collections
  const studyEvents = useStudyTime(
    userId,
    session.stage === 'review' &&
      !session.batchLoading &&
      !session.pending &&
      !refreshingDictionary
  )
  const [detailCache] = useState(() => new ReviewDetailCache())
  const { play: playAudio, stop: stopAudio } = useAudioReviewPlayback()
  const { isHydrated, settings, update } = useWebSettings(userId)
  const appliedPreferencesRef = useRef(false)
  const [preferencesApplied, setPreferencesApplied] = useState(false)
  const setSessionCollectionId = session.setCollectionId
  const setSessionMode = session.setMode
  const setManualRecognition = session.setManualRecognition

  useEffect(() => () => detailCache.dispose(), [detailCache])

  const playPronunciation = useCallback(() => {
    const word = session.currentWord
    if (!word) return
    void playAudio(word)
  }, [playAudio, session.currentWord])

  useEffect(() => {
    stopAudio()
  }, [session.currentWord?.id, session.detailsVisible, stopAudio])

  useEffect(() => {
    if (
      !isHydrated ||
      appliedPreferencesRef.current ||
      (bounded && !session.batchCollections)
    )
      return
    appliedPreferencesRef.current = true

    const preferredMode =
      settings.adaptiveReviewEnabled ||
      settings.lastSelectedReviewMode !== 'adaptive'
        ? settings.lastSelectedReviewMode
        : 'meaning-recall'
    setSessionMode(firstLesson ? 'meaning-recall' : preferredMode)
    setManualRecognition(settings.manualRecognition)

    if (
      !today &&
      !initialCollectionId &&
      settings.lastSelectedCollectionId &&
      collections.some(
        collection => collection.id === settings.lastSelectedCollectionId
      )
    ) {
      setSessionCollectionId(settings.lastSelectedCollectionId)
    }
    setPreferencesApplied(true)
  }, [
    bounded,
    today,
    firstLesson,
    collections,
    session.batchCollections,
    initialCollectionId,
    isHydrated,
    setSessionCollectionId,
    setSessionMode,
    setManualRecognition,
    settings,
  ])

  useEffect(() => {
    if (
      !settings.autoPlayPronunciation ||
      session.stage !== 'review' ||
      !session.currentWord ||
      session.historyEntry ||
      session.detailsVisible
    ) {
      return
    }

    playPronunciation()
  }, [
    playPronunciation,
    session.currentWord,
    session.historyEntry,
    session.detailsVisible,
    session.stage,
    settings.autoPlayPronunciation,
  ])

  const questionReported = useRef(false)
  useEffect(() => {
    if (
      firstLesson &&
      session.stage === 'review' &&
      session.currentWord &&
      !questionReported.current
    ) {
      questionReported.current = true
      void recordLessonStep(userId, 'question')
    }
  }, [firstLesson, session.stage, session.currentWord, userId])
  const plan = useTodayReview(
    userId,
    today,
    reminder,
    preferencesApplied && !refreshingDictionary,
    session
  )
  const quickRequested = useRef(quick && !today)
  useEffect(() => {
    if (
      !quickRequested.current ||
      !preferencesApplied ||
      session.batchLoading ||
      session.batchFailed ||
      refreshingDictionary
    )
      return
    quickRequested.current = false
    if (session.dueCount > 0) session.startQuick()
  }, [preferencesApplied, session, refreshingDictionary])

  useReviewKeyboard(session, playPronunciation)

  if (session.stage === 'setup') {
    if (plan.pending) return <p role="status">Preparing today’s practice…</p>
    return (
      <>
        {(plan.failed || plan.done) && (
          <p role="status">
            {plan.failed
              ? 'Could not load your goal. You can still start a regular review.'
              : 'Daily goal reached. You can still review more cards.'}
          </p>
        )}
        {refreshingDictionary && (
          <p role="status" className="dw-support">
            Updating review content…
          </p>
        )}
        {session.preparation.status === 'preparing' && (
          <section aria-live="polite" className={styles.preparing}>
            <p>
              Preparing {session.preparation.completed} of{' '}
              {session.preparation.total} review cards…
            </p>
            <Button
              onClick={session.cancelPreparation}
              type="button"
              variant="secondary"
            >
              Cancel preparation
            </Button>
          </section>
        )}
        {session.preparation.status === 'error' && (
          <p className="dw-error" role="alert">
            {session.preparation.message}
          </p>
        )}
        <ReviewSetup
          ready={preferencesApplied}
          adaptiveReviewEnabled={settings.adaptiveReviewEnabled}
          collectionId={session.collectionId}
          collections={collections}
          batchSize={session.batchSize}
          batchLoading={session.batchLoading}
          batchFailed={session.batchFailed}
          onRetryBatch={session.retryBatch}
          dueCount={session.dueCount}
          emptyMessage={session.emptyMessage}
          mode={session.mode}
          onCollectionChange={value => {
            session.setCollectionId(value)
            update({ lastSelectedCollectionId: value })
          }}
          onModeChange={value => {
            session.setMode(value)
            update({ lastSelectedReviewMode: value })
          }}
          onScopeChange={value => {
            session.setScope(value)
            if (value === 'collection-due' && !session.collectionId) {
              session.setCollectionId(collections[0]?.id ?? null)
            }
          }}
          onStart={session.start}
          onQuickStart={session.startQuick}
          manualPreference={
            <>
              <label className={styles.manualPreference}>
                <input
                  type="checkbox"
                  disabled={!preferencesApplied}
                  checked={session.manualRecognition}
                  onChange={event => {
                    session.setManualRecognition(event.target.checked)
                    update({ manualRecognition: event.target.checked })
                  }}
                />{' '}
                Rate correct recognition answers manually
              </label>
              <p className="dw-support">
                Off: correct answers are saved as Good and advance
                automatically.
              </p>
            </>
          }
          preparing={
            refreshingDictionary || session.preparation.status === 'preparing'
          }
          scope={session.scope}
        />
      </>
    )
  }

  if (session.stage === 'complete') {
    const nextReview =
      firstLesson && session.flow
        ? nextLessonReview(
            session.flow.history.map(entry =>
              entry.result.kind === 'assessed'
                ? session.words.find(
                    word => word.id === entry.question.question.wordId
                  )?.nextReviewDate
                : null
            )
          )
        : null
    return (
      <>
        <ReviewSessionNavigation session={session} />
        <ReviewCorrectionControls session={session} />
        <Completion
          key={session.flow?.sessionId}
          userId={userId}
          detailCache={detailCache}
          detailRevision={session.detailRevision}
          mistakes={getReviewMistakeWords(session.flow?.history ?? [])}
          nextReview={nextReview}
          counts={session.assessmentCounts}
          onChangeMode={session.changeMode}
          onRestart={session.start}
          refreshing={
            refreshingDictionary ||
            session.batchLoading ||
            session.batchFailed ||
            (bounded && session.dueCount === 0)
          }
          total={session.summary?.assessed ?? 0}
        />
        {showGoal && (
          <DailyGoal
            completion
            plan={plan.running ? 'after-review' : undefined}
            owner={userId}
            due={session.dueCount}
          />
        )}
        {session.batchFailed && (
          <Button onClick={session.retryBatch} type="button">
            Retry loading review
          </Button>
        )}
        {!!session.summary?.skipped && (
          <p>{session.summary.skipped} skipped without changing progress.</p>
        )}
      </>
    )
  }

  if (!session.currentWord) return null

  const completedCount = Object.values(session.assessmentCounts).reduce(
    (total, count) => total + count,
    0
  )
  const progress =
    ((session.summary?.completed ?? 0) / session.sessionTotal) * 100
  const modeLabel = MODE_LABELS[session.effectiveMode]

  return (
    <section {...studyEvents} className={`dw-review-focus ${styles.focus}`}>
      <header className={styles.sessionTopbar}>
        <button
          className={styles.exit}
          aria-label="Exit review"
          onClick={session.changeMode}
          disabled={session.unsettled}
          type="button"
        >
          <X aria-hidden="true" size={18} />{' '}
          <span>{plan.running ? 'Pause' : 'Exit'}</span>
          <span className={styles.key}>Esc</span>
        </button>
        <div className={styles.sessionProgress}>
          <div
            className="dw-progress"
            role="progressbar"
            aria-valuemax={100}
            aria-valuenow={progress}
          >
            <span style={{ width: `${progress}%` }} />
          </div>
          <span>
            {session.currentIndex + 1} / {session.sessionTotal}
          </span>
        </div>
        <div className={styles.sessionMeta}>
          <Badge className={styles.modeChip} tone="accent">
            {session.mode === 'adaptive'
              ? `Adaptive → ${modeLabel}`
              : modeLabel}
          </Badge>
          <button
            aria-label="Play pronunciation"
            className="dw-icon-button"
            onClick={playPronunciation}
            type="button"
          >
            {session.effectiveMode === 'dutch-production' ? (
              <Headphones aria-hidden="true" size={17} />
            ) : (
              <Volume2 aria-hidden="true" size={17} />
            )}
          </button>
        </div>
      </header>

      <ReviewContent
        focusKey={`${session.currentWord.id}:${session.flow?.view.kind}`}
      >
        <ReviewCollectionLabel
          collections={collections}
          collectionId={session.currentWord.collectionId}
        />
        <ReviewSessionNavigation session={session} />
        <ReviewCorrectionControls session={session} />
        {session.historyEntry && (
          <p role="status">
            Previously reviewed ·{' '}
            {session.historyEntry.result.kind === 'assessed'
              ? session.historyEntry.result.assessment
              : 'Skipped'}
            . Viewing does not submit another review.
          </p>
        )}
        {session.detailsVisible ? (
          <ReviewDetails
            canUseAi={canUseAi}
            detailCache={detailCache}
            detailRevision={session.detailRevision}
            key={`${userId}:${session.currentWord.id}:${session.detailRevision}`}
            userId={userId}
            wordId={session.currentWord.id}
          />
        ) : (
          <ReviewCard
            userId={userId}
            interactionBlocked={Boolean(session.correction)}
            adaptiveMessage={session.adaptiveMessage}
            answer={session.answer}
            assessed={session.assessed}
            mode={session.effectiveMode}
            onPlayPronunciation={playPronunciation}
            onReveal={() => session.setRevealed(true)}
            onSelectOption={session.selectOption}
            options={session.recognitionOptions}
            revealed={session.revealed}
            selectedOption={session.selectedOption}
            translation={session.translation}
            russianTranslation={session.russianTranslation}
            word={session.currentWord}
          />
        )}
        <ReviewSessionControls session={session} />
        {!session.historyEntry && session.selectedOption?.isCorrect && (
          <p role="status">Correct{session.assessed ? ' · Saved' : ''}</p>
        )}

        <footer className={styles.sessionFooter}>
          <span>
            {plan.running && 'Today’s practice · '}
            {completedCount} completed
          </span>
          <span>Space continue · P audio · D details · Esc exit</span>
        </footer>
      </ReviewContent>
    </section>
  )
}

interface ReviewWorkspaceProps {
  quick?: boolean
  today?: boolean
  reminder?: boolean
  showGoal?: boolean
  firstLesson?: boolean
  bounded?: boolean
  canUseAi: boolean
  data: ReviewWorkspaceData | SerializedReviewWorkspaceData
  initialCollectionId: string | null
  initialScope: ReviewScope
  userId: string
}

export function ReviewWorkspace(props: ReviewWorkspaceProps) {
  const data = useMemo(
    () => deserializeReviewWorkspace(props.data),
    [props.data]
  )
  return (
    <AccountReviewWorkspace
      key={JSON.stringify([
        props.userId,
        Boolean(props.quick),
        Boolean(props.today),
        Boolean(props.reminder),
        Boolean(props.firstLesson),
      ])}
      {...props}
      data={data}
    />
  )
}
