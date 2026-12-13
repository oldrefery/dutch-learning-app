'use client'

import { createClient } from '@/lib/supabase/client'
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  createIllustrationCache,
  isIllustrationId,
  type IllustrationCard,
} from '@woordenaar/domain'

export const illustrationCache = createIllustrationCache({
  host: () => process.env.NEXT_PUBLIC_SUPABASE_URL,
  async load(userId, wordId) {
    const supabase = createClient()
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
    return localStorage.getItem(key)
  },
  async save(key, value) {
    const storage = localStorage
    if (value) storage.setItem(key, value)
    else storage.removeItem(key)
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
    window.addEventListener('online', revalidate)
    window.addEventListener('focus', revalidate)
    return () => {
      window.removeEventListener('online', revalidate)
      window.removeEventListener('focus', revalidate)
    }
  }, [card])
  return record
}
