import { AppState } from 'react-native'
import { TextThemed as Text } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  weeklyLabel,
  WeeklySession,
  type LearningScope,
} from '@woordenaar/domain'
import { exerciseCatalog } from '@/services/prepositionExchange'
import { Lesson } from './MiniLesson'

export function useWeeklyPractice(
  owner: string,
  scope: LearningScope,
  revision?: number
) {
  const session = useMemo(
    () =>
      new WeeklySession(
        revision === undefined
          ? undefined
          : exerciseCatalog(owner, scope.language)?.weekly(scope, revision)
      ),
    [owner, revision, scope]
  )
  const state = useSyncExternalStore(
    session.subscribe,
    session.snapshot,
    session.snapshot
  )
  useEffect(() => {
    const stop = session.load()
    const subscription = AppState.addEventListener('change', value => {
      if (value === 'active') session.load()
      else session.clear()
    })
    return () => {
      subscription.remove()
      stop()
    }
  }, [session])
  const { offer, lesson, busy, unavailable } = state
  const unavailableText =
    scope.language === 'ru'
      ? 'Проверку отложили. Можно продолжить обычное занятие.'
      : 'Check postponed. Continue with regular practice.'
  return {
    active: lesson ? (
      <Lesson
        owner={owner}
        scope={scope}
        word={lesson.word}
        catalog={[]}
        measure="grammar"
        route="weekly"
        recorder={lesson.recorder}
        back={session.back}
        before={session.before}
      />
    ) : null,
    button: unavailable ? (
      <Text accessibilityLiveRegion="polite">{unavailableText}</Text>
    ) : offer ? (
      <Button
        disabled={busy}
        onPress={session.start}
        label={weeklyLabel(offer, scope.language)}
      />
    ) : null,
  }
}
