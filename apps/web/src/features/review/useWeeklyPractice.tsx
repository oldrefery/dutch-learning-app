'use client'
import { Button } from '@/components/ui/Button'
import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  weeklyLabel,
  WeeklySession,
  type LearningScope,
} from '@woordenaar/domain'
import { exerciseCatalog } from './prepositionExchange'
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
    const refresh = () => {
      if (document.hidden) session.clear()
      else session.load()
    }
    document.addEventListener('visibilitychange', refresh)
    return () => {
      document.removeEventListener('visibilitychange', refresh)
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
      <p role="status">{unavailableText}</p>
    ) : offer ? (
      <Button disabled={busy} onClick={session.start}>
        {weeklyLabel(offer, scope.language)}
      </Button>
    ) : null,
  }
}
