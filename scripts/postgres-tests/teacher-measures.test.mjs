import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { readFile } from 'node:fs/promises'
import { checks, reportChecks } from './teacher-measure-fixtures.mjs'

test('lesson summaries isolate users, reject text and converge under retries and reordering', async () => {
  const db = await createCluster()
  try {
    await checks(db)
    await reportChecks(
      db,
      await readFile('docs/teacher-effectiveness.sql', 'utf8')
    )
  } finally {
    await db.close()
  }
})
