import { getDatabase } from './initDB'

export type Placement = {
  word_id: string
  collection_id: string | null
  deleted_at: string | null
}
type Owner = { assert: () => void; check: () => Promise<void> }

export async function reconcileMissingCollection(
  userId: string,
  sourceId: string,
  owner: Owner,
  read: (ids: string[]) => Promise<Placement[]>,
  staleDeletes?: string[]
) {
  const db = await getDatabase()
  const ids =
    staleDeletes ??
    (
      await db.getAllAsync<{ word_id: string }>(
        "SELECT word_id FROM words WHERE user_id=? AND collection_id=? AND (deleted_at IS NULL OR sync_status='deleted')",
        [userId, sourceId]
      )
    ).map(row => row.word_id)
  const rows: Placement[] = []
  for (let offset = 0; offset < ids.length; offset += 100) {
    owner.assert()
    const batch = ids.slice(offset, offset + 100)
    const result = await read(batch)
    if (result.some(row => !batch.includes(row.word_id)))
      throw new Error('Unexpected collection placement')
    rows.push(...result)
  }
  await owner.check()
  // Never infer a word deletion from a missing parent. Local-only additions
  // and unfinished imports keep their parent until they can be reconciled.
  await db.withExclusiveTransactionAsync(async tx => {
    for (const row of rows) {
      owner.assert()
      if (row.deleted_at) {
        await tx.runAsync(
          `UPDATE words SET deleted_at=?,sync_status='synced'
          WHERE user_id=? AND collection_id=? AND word_id=?
          AND NOT EXISTS (SELECT 1 FROM dictionary_import_intents i WHERE i.word_id=words.word_id)
          AND NOT EXISTS (SELECT 1 FROM dictionary_import_recovery_outbox r WHERE r.word_id=words.word_id)`,
          row.deleted_at,
          userId,
          sourceId,
          row.word_id
        )
      } else if (row.collection_id && row.collection_id !== sourceId) {
        const result = await tx.runAsync(
          `UPDATE words SET collection_id=?,deleted_at=NULL,
          sync_status=CASE WHEN sync_status='deleted' THEN 'synced' ELSE sync_status END
          WHERE user_id=? AND collection_id=? AND word_id=?
          AND EXISTS (SELECT 1 FROM collections WHERE user_id=? AND collection_id=? AND sync_status<>'deleted')`,
          row.collection_id,
          userId,
          sourceId,
          row.word_id,
          userId,
          row.collection_id
        )
        if (!result.changes)
          throw new Error('Collection placement changed during sync')
      }
    }
    owner.assert()
    if (!staleDeletes)
      await tx.runAsync(
        `DELETE FROM collections WHERE user_id=? AND collection_id=?
      AND sync_status='synced' AND NOT EXISTS
      (SELECT 1 FROM words WHERE user_id=? AND collection_id=? AND deleted_at IS NULL)`,
        userId,
        sourceId,
        userId,
        sourceId
      )
    owner.assert()
  })
}
