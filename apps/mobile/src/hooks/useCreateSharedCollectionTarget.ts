import { useRef, useState } from 'react'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@woordenaar/supabase-contracts'
import { collectionRepository } from '@/db/collectionRepository'
import { supabase } from '@/lib/supabase'
import { withDictionaryImportOwner } from '@/services/dictionaryImportOwner'
import { useApplicationStore } from '@/stores/useApplicationStore'
import type { ImportTargetCollection } from '@/types/ImportTypes'

export function useCreateSharedCollectionTarget(
  ownerId: string | null,
  shareToken?: string
) {
  const [creating, setCreating] = useState(false)
  const [error, setError] = useState<string>()
  const inFlight = useRef(false)

  const createTarget = async (): Promise<
    ImportTargetCollection | undefined
  > => {
    if (!ownerId || !shareToken || inFlight.current) return
    inFlight.current = true
    setCreating(true)
    setError(undefined)
    try {
      return await withDictionaryImportOwner(ownerId, async owner => {
        const client = supabase as unknown as SupabaseClient<Database>
        const { data: id, error: createError } = await client.rpc(
          'create_shared_collection_import_target_v1',
          { p_share_token: shareToken }
        )
        owner.assert()
        if (createError || !id)
          throw new Error('Could not create the collection')
        const { data: collection, error: readError } = await client
          .from('collections')
          .select('*')
          .eq('collection_id', id)
          .eq('user_id', ownerId)
          .single()
        await owner.check()
        if (readError || !collection)
          throw new Error('Could not load the new collection')
        await collectionRepository.saveCollections([
          {
            ...collection,
            description: null,
            shared_with: null,
            is_shared: collection.is_shared ?? false,
            updated_at: collection.updated_at ?? collection.created_at,
          },
        ])
        owner.assert()
        const [local] = await collectionRepository.getCollectionsByIds(
          [id],
          ownerId
        )
        if (
          !local ||
          useApplicationStore.getState().currentUserId !== ownerId
        ) {
          throw new Error('Collection is unavailable on this device')
        }
        await useApplicationStore.getState().fetchCollections()
        owner.assert()
        return { collection_id: local.collection_id, name: local.name }
      })
    } catch {
      setError('Could not create the collection. Try again.')
    } finally {
      inFlight.current = false
      setCreating(false)
    }
  }

  return { createTarget, creating, error }
}
