import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { checkUpgrade } from './graded-catalog.mjs'

test('private graded catalog, delta, edition withdrawal and legacy exposures', async t => {
  const db = await createCluster({
    throughMigration: '20261226220000_graded_scope.sql',
  })
  t.after(() => db.close())
  await checkUpgrade(db)
})
