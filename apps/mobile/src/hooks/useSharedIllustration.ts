import { supabase } from '@/lib/supabaseClient'
import type { WordCardData } from '@/components/UniversalWordCard/types'

import { AppState } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  illustrationForCard,
  createIllustrationCache,
  isIllustrationId,
  type IllustrationCard,
} from '@woordenaar/domain'

export const illustrationCache = createIllustrationCache({
  host: () => process.env.EXPO_PUBLIC_SUPABASE_URL,
  async load(userId, wordId) {
    const {
      data: { session },
    } = await supabase.auth.getSession()
    if (session?.user.id !== userId) throw new Error('Session changed')
    const { data, error } = await supabase.rpc('get_shared_illustrations_v1', {
      p_word_ids: [wordId],
    })
    if (error) throw error
    return data
  },
  async read(key) {
    return AsyncStorage.getItem(key)
  },
  async save(key, value) {
    const storage = AsyncStorage
    if (value) await storage.setItem(key, value)
    else await storage.removeItem(key)
  },
})

export function useSharedIllustration(input?: IllustrationCard) {
  const { userId, wordId, entryId } = input ?? {}
  const card = useMemo(
    () =>
      isIllustrationId(userId) && isIllustrationId(wordId)
        ? { userId, wordId, entryId }
        : undefined,
    [userId, wordId, entryId]
  )
  const subscribe = useCallback(
    (listener: () => void) =>
      card ? illustrationCache.subscribe(card, listener) : () => {},
    [card]
  )
  const record = useSyncExternalStore(
    subscribe,
    () => card && illustrationCache.get(card),
    () => undefined
  )
  useEffect(() => {
    if (!card) return
    void illustrationCache.refresh(card)
    const revalidate = () => {
      void illustrationCache.revalidate(card)
    }
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') revalidate()
    })
    let offline = false
    const unsubscribe = NetInfo.addEventListener(state => {
      const connected = state.isConnected && state.isInternetReachable !== false
      if (connected && offline) revalidate()
      offline = !connected
    })
    return () => {
      subscription.remove()
      unsubscribe()
    }
  }, [card])
  return record
}

export function useIllustratedWord<T extends WordCardData>(word: T): T {
  const record = useSharedIllustration(
    word && 'word_id' in word && 'user_id' in word
      ? {
          userId: word.user_id,
          wordId: word.word_id,
          entryId:
            word.dictionary_content_state?.reference?.entry_id ??
            word.dictionary_image_entry_id,
        }
      : undefined
  )
  if (
    !word ||
    !record ||
    (!record.personalObjectName &&
      'dictionary_image_override' in word &&
      word.dictionary_image_override)
  )
    return word
  const image_url = illustrationForCard(
    record,
    word.image_url ?? null,
    process.env.EXPO_PUBLIC_SUPABASE_URL
  )
  return image_url === word.image_url ? word : { ...word, image_url }
}
