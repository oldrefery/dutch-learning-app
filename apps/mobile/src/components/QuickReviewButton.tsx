import { useSyncExternalStore } from 'react'
import { useRouter, type Href } from 'expo-router'
import { quickReviewLabel } from '@woordenaar/domain'
import { ROUTES } from '@/constants/Routes'
import { ReviewFlowButton } from '@/components/ReviewFlow/ReviewFlowButton'
import { ToastService } from '@/components/AppToast'
import { ToastType } from '@/constants/ToastConstants'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import { selectReviewWords } from '@/utils/reviewSession'

export function QuickReviewButton({
  onReview,
  today,
}: {
  onReview?: () => void
  today?: { cards: number; label: string }
}) {
  const router = useRouter()
  const hydrated = useSyncExternalStore(
    useSettingsStore.persist.onFinishHydration,
    useSettingsStore.persist.hasHydrated,
    () => false
  )
  const preferred = useSettingsStore(state => state.lastSelectedReviewMode)
  const adaptive = useSettingsStore(state => state.adaptiveReviewEnabled)
  const mode =
    preferred === 'adaptive' && !adaptive ? 'meaning-recall' : preferred
  const userId = useApplicationStore(state => state.currentUserId)
  const session = useApplicationStore(state => state.reviewSession)
  const busy = useApplicationStore(
    state => state.reviewLoading || state.wordsLoading
  )
  const count = useApplicationStore(state =>
    userId
      ? selectReviewWords({
          words: state.words,
          collections: state.collections,
          userId,
          config: { scope: 'all-due', mode, quick: true },
        }).words.length
      : 0
  )
  const label = session
    ? 'Continue review'
    : busy || !hydrated
      ? 'Loading review…'
      : (today?.label ?? quickReviewLabel(count))
  const start = async () => {
    const state = useApplicationStore.getState()
    if (!userId || state.currentUserId !== userId || state.reviewLoading) return
    if (state.reviewSession) {
      onReview?.()
      return
    }
    if (!count) {
      router.push(ROUTES.VOCABULARY_PRACTICE as Href)
      return
    }
    await state.startReviewSession({
      scope: 'all-due',
      mode,
      ...(today ? { todayLimit: today.cards } : { quick: true }),
    })
    const result = useApplicationStore.getState()
    if (result.currentUserId !== userId) return
    if (result.reviewSession) onReview?.()
    else
      ToastService.show(
        result.error
          ? 'Could not start review. Please try again.'
          : 'No words are due now.',
        result.error ? ToastType.ERROR : ToastType.INFO
      )
  }
  if (!count && !busy && hydrated && !session && !onReview) return null
  return (
    <ReviewFlowButton
      label={label}
      disabled={busy || !hydrated || !userId}
      onPress={start}
    />
  )
}
