import test from 'node:test'
import assert from 'node:assert/strict'
import { createCluster } from './cluster.mjs'

test('editorial ledger isolates drafts and prevents duplicate billing across workers', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  const call = (id, n, price, key = id) =>
    `select private.graded_reserve_v1('wd74-${id.repeat(40)}','generate','[{"job":"${key.repeat(64)}","attempt":${n},"ceiling":${price}}]')`
  for (const role of ['anon', 'authenticated', 'service_role']) {
    await assert.rejects(
      db.sql('set role ' + role + '; select * from private.graded_batch_v1'),
      /permission denied/
    )
    await assert.rejects(
      db.sql('set role ' + role + '; ' + call('a', 1, 1)),
      /permission denied/
    )
  }
  assert.deepEqual(
    (
      await Promise.all([
        db.sql(call('a', 1, 300000000)),
        db.sql(call('a', 1, 300000000)),
      ])
    ).sort(),
    ['f', 't']
  )
  await assert.rejects(db.sql(call('b', 1, 200000001)), /budget exceeded/)
  await assert.rejects(db.sql(call('b', 1, 1, 'a')), /repeated work/)
  await assert.rejects(db.sql(call('b', 2, 1, 'a')), /repeated work/)
  const finish = state =>
    db.sql(
      `update private.graded_batch_v1 set provider='batches/a',result='{}',charged=200,state='${state}' where state='held'`
    )
  await finish('retry')
  assert.equal(await db.sql(call('c', 2, 1000, 'a')), 't')
  await finish('retry')
  assert.equal(await db.sql(call('d', 3, 1000, 'a')), 't')
  await finish('retry')
  await assert.rejects(db.sql(call('e', 4, 1000, 'a')), /check constraint/)
  assert.equal(await db.sql(call('f', 1, 499999400)), 't')
  await finish('done')
  await assert.rejects(db.sql(call('e', 2, 200, 'f')), /repeated work/)
})
