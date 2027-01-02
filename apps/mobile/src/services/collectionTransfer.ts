import {
  collectionRequest,
  collectionResult,
  type CollectionSnapshot,
  type CollectionChoice,
} from '@woordenaar/domain'
import { getDatabase } from '@/db/initDB'
import { supabase } from '@/lib/supabase'
import { withDictionaryOwner } from './dictionaryImportOwner'
import { learningOperationQueue } from './learningOperationQueue'
import { syncManager } from './syncManager'

const changed =
  'The collection changed or still has pending edits. Refresh your collections and try again.'

export async function resolveCollection(
  snapshot: CollectionSnapshot,
  choice: CollectionChoice
) {
  const { ownerId, sourceId, wordIds } = snapshot
  const request = collectionRequest(snapshot, choice)
  // Sync itself acquires the learning queue. Never wait for it inside run().
  const ready = await syncManager.performSync(ownerId)
  if (!ready.success)
    return {
      error:
        'Connect to the internet and let sync finish before deleting a collection.',
    }
  const result = await learningOperationQueue.run(() =>
    withDictionaryOwner(
      ownerId,
      async owner => {
        const db = await getDatabase()
        const source = await db.getFirstAsync<{
          name: string
          is_shared: number
        }>(
          "SELECT name,is_shared FROM collections WHERE user_id=? AND collection_id=? AND sync_status='synced'",
          [ownerId, sourceId]
        )
        if (
          !source ||
          source.name !== snapshot.sourceName ||
          Boolean(source.is_shared) !== snapshot.sourceShared
        )
          return { error: changed }
        const rows = await db.getAllAsync<{ word_id: string; pending: number }>(
          `SELECT word_id,
      (sync_status <> 'synced' OR EXISTS (SELECT 1 FROM dictionary_import_intents i WHERE i.word_id=words.word_id)
       OR EXISTS (SELECT 1 FROM dictionary_import_recovery_outbox r WHERE r.word_id=words.word_id)) AS pending
      FROM words WHERE user_id=? AND collection_id=? AND deleted_at IS NULL`,
          [ownerId, sourceId]
        )
        const ids = new Set(wordIds)
        if (
          rows.length !== wordIds.length ||
          rows.some(row => row.pending || !ids.has(row.word_id))
        )
          return { error: changed }
        await owner.check()
        const { data, error } = await supabase.rpc('resolve_collection_v1', {
          p_request: request,
        })
        owner.assert()
        return collectionResult(request, data, error)
      },
      'collection transfer'
    )
  )
  if ('error' in result) return result
  // Once committed, a failed refresh must never submit a second operation.
  const refreshed = await syncManager.performSync(ownerId).then(
    r => r.success,
    () => false
  )
  return { ...result, refreshed }
}
