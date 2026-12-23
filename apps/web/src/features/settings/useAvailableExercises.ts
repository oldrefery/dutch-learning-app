'use client'
import { useEffect, useState } from 'react'
import { useLearningProfile } from './useLearningProfile'

const empty = new Set<string>()
export function useAvailableExercises(owner: string, needed = true) {
  const { scope, key, loading } = useLearningProfile(owner)
  const [state, set] = useState<{ key: string; ids: Set<string> }>()
  useEffect(() => {
    if (!scope || loading || !needed) return
    let active = true
    void import('./available-exercises')
      .then(api => api.allowedIds(owner, scope))
      .then(ids => {
        if (active) set({ key, ids: new Set(ids) })
      })
      .catch(() => {
        if (active) set({ key, ids: empty })
      })
    return () => {
      active = false
    }
  }, [scope, key, owner, loading, needed])
  return !scope ? undefined : state?.key === key ? state.ids : empty
}
