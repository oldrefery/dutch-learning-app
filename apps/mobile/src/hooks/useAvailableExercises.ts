import { useMemo } from 'react'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { availableExercises } from '@woordenaar/domain'
import { useLearningProfile } from './useLearningProfile'

export function useAvailableExercises(owner: string) {
  const { scope } = useLearningProfile(owner)
  const words = useApplicationStore(s => s.words)
  return useMemo(
    () =>
      scope
        ? new Set(
            availableExercises(
              words.filter(w => w.user_id === owner),
              scope
            )
          )
        : undefined,
    [owner, words, scope]
  )
}
