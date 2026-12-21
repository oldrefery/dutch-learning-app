import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'

test('only one worker dispatches, stale completions cannot unlock another call, spend is private', async t => {
  const db = await createCluster()
  t.after(() => db.close())
  const sql = db.sql
  const claim =
    "SELECT public.claim_word_analysis_v1(repeat('a',64),'discovery')"
  const service = 'SET ROLE service_role; '
  const finish = (id, state, cost) =>
    service +
    `SELECT public.finish_word_analysis_v1('${id}','${state}',${cost})`
  for (const role of ['anon', 'authenticated']) {
    await assert.rejects(
      sql('SET ROLE ' + role + '; ' + claim),
      /permission denied/
    )
    await assert.rejects(
      sql('SET ROLE ' + role + '; SELECT * FROM private.word_analysis_spend'),
      /permission denied/
    )
  }
  const claims = await Promise.all(
    Array.from({ length: 6 }, async () =>
      JSON.parse(await sql(service + claim))
    )
  )
  const { ticket } = claims.find(c => c.ticket)
  assert.equal(claims.filter(c => c.busy).length, 5)
  await sql(
    "UPDATE private.analysis_flights SET expires_at=now()-interval '1 second'"
  )
  const next = JSON.parse(await sql(service + claim))
  assert.ok(next.ticket)
  assert.equal(await sql(finish(ticket, 'received', 16000000000)), 't')
  assert.equal(await sql(finish(ticket, 'received', 1)), 'f')
  assert.equal(JSON.parse(await sql(service + claim)).busy, true)
  assert.equal(await sql(finish(next.ticket, 'denied', 'NULL')), 't')
  const last = JSON.parse(await sql(service + claim))
  assert.equal(await sql(finish(last.ticket, 'received', 'NULL')), 't')
  assert.equal(JSON.parse(await sql(service + claim)).busy, true)
  assert.equal(
    await sql(
      'SELECT received,unpriced,warn_80_percent,warn_100_percent FROM private.word_analysis_spend'
    ),
    '2|1|t|f'
  )
})
