'use client'
import { createClient } from '@/lib/supabase/client'
import { practiceStorage } from '@/features/review/prepositionExchange'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  useState,
} from 'react'
import {
  LearningProfile,
  isLegacyPracticePilot,
  scopeKey,
  scopeStorageKey,
  type ScopeExchange,
} from '@woordenaar/domain'

const exchange: ScopeExchange = async (owner, signal, write) => {
  const { data, error } = await createClient()
    .rpc('learning_scope_v1', {
      p_user_id: owner,
      ...(write && { p_expected: write.revision, p_profile: write.profile }),
    })
    .abortSignal(signal)
  if (error) throw error
  return data
}
const stores = new Map<string, LearningProfile>()
const enabled = !isLegacyPracticePilot(process.env.NEXT_PUBLIC_SUPABASE_URL)
export const profileEditable =
  enabled && process.env.NEXT_PUBLIC_LEARNING_SCOPE_EDIT !== 'off'
function getProfile(owner: string) {
  const store =
    stores.get(owner) ?? new LearningProfile(owner, practiceStorage, exchange)
  if (typeof window !== 'undefined') stores.set(owner, store)
  return store
}
export const PracticeGate = createContext<LearningProfile | null>(null)
export function useBeforePractice() {
  const gate = useContext(PracticeGate)
  return useCallback(
    (action: () => void) => {
      if (gate) void gate.before(action)
      else action()
    },
    [gate]
  )
}
export function useLearningProfile(owner: string, verifyEntry = false) {
  const [verified, setVerified] = useState<LearningProfile>()
  const store = useMemo(() => getProfile(owner), [owner])
  const state = useSyncExternalStore(
    store.subscribe,
    store.snapshot,
    store.serverSnapshot
  )
  useEffect(() => {
    if (!enabled || !owner) return
    const refresh = () => void store.refresh()
    let active = true
    void store.refresh().then(() => {
      if (active && verifyEntry) setVerified(store)
    })
    const storage = (e: StorageEvent) => {
      if (e.key === scopeStorageKey(owner)) refresh()
    }
    window.addEventListener('online', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener('storage', storage)
    return () => {
      active = false
      window.removeEventListener('storage', storage)
      window.removeEventListener('online', refresh)
      window.removeEventListener('focus', refresh)
    }
  }, [owner, store, verifyEntry])
  return {
    ...state,
    scope: enabled ? state.profile : undefined,
    store: enabled ? store : null,
    key: owner + '|' + state.revision + '|' + scopeKey(state.profile),
    loading:
      enabled &&
      (state.status === 'loading' || (verifyEntry && verified !== store)),
  }
}
