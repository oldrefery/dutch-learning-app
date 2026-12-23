import AsyncStorage from '@react-native-async-storage/async-storage'
import { AppState } from 'react-native'
import { supabase } from '@/lib/supabaseClient'
import { subscribeToNetworkChanges } from '@/utils/network'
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
  type ScopeExchange,
} from '@woordenaar/domain'

const exchange: ScopeExchange = async (owner, signal, write) => {
  const { data, error } = await supabase
    .rpc('learning_scope_v1', {
      p_user_id: owner,
      ...(write && { p_expected: write.revision, p_profile: write.profile }),
    })
    .abortSignal(signal)
  if (error) throw error
  return data
}
const stores = new Map<string, LearningProfile>()
const enabled = !isLegacyPracticePilot(process.env.EXPO_PUBLIC_SUPABASE_URL)
export const profileEditable =
  enabled && process.env.EXPO_PUBLIC_LEARNING_SCOPE_EDIT !== 'off'
function getProfile(owner: string) {
  const store =
    stores.get(owner) ??
    new LearningProfile(
      owner,
      {
        read: key => AsyncStorage.getItem(key),
        write: (key, value) => AsyncStorage.setItem(key, value),
      },
      exchange
    )
  stores.set(owner, store)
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
    const stop = subscribeToNetworkChanges(online => {
      if (online) refresh()
    })
    const app = AppState.addEventListener('change', s => {
      if (s === 'active') refresh()
    })
    return () => {
      active = false
      stop()
      app.remove()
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
