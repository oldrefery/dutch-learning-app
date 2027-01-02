// Disposable Postgres only. Exercise the exact publication validator on both
// translations without publishing or claiming any weekly transfer.
import assert from 'node:assert/strict'
import { createCluster } from '../postgres-tests/cluster.mjs'
import { json } from '../postgres-tests/cefr-queue-fixtures.mjs'
export async function validateLocally(editions) {
  const db = await createCluster()
  try {
    for (const { edition: e, reserve } of editions) {
      const row = json(e)
      try {
        const data =
          await db.sql(`insert into private.graded_reserves_v2 values('${e.edition}',${json([reserve])});
       insert into private.graded_editions_v2
        select edition,goal,language,target,step,scope_version,entry_id,revision_id,content_hash,scenes,edition
        from jsonb_populate_record(null::private.graded_editions_v2,${row});
       select length(private.graded_validate_v2('${e.edition}'));`)
        assert.equal(Number(data), 64)
      } catch {
        throw Error('Local validator rejected ' + e.goal + ' ' + e.language)
      }
    }
    return editions.length
  } finally {
    await db.close()
  }
}
