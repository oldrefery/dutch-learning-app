import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { asUser, other, owner, seedUsers } from './fixtures.mjs'

test('practice metrics accept only authenticated self-reports and keep cumulative counts monotonic', async () => {
  const db = await createCluster()
  try {
    await seedUsers(db)
    await db.sql("UPDATE auth.users SET created_at = '2026-12-01T22:00:00Z';")
    const installation = randomUUID()
    const onboarding = reviewed =>
      `SELECT public.record_mobile_onboarding_metric('${owner}', 'ios', '2026-12-02', ${reviewed});`
    const practice = (pairs, first, week) =>
      `SELECT public.record_vocabulary_practice_metric('${owner}', '${installation}',
        'android', 'articles', ${pairs}, ${first}, ${week});`
    for (const command of [onboarding(true), practice(2, 1, 2)]) {
      await assert.rejects(db.sql(`SET ROLE anon; ${command}`), /42501/)
      await assert.rejects(db.sql(asUser(other, command)), /42501/)
    }
    for (const table of [
      'mobile_onboarding_metrics',
      'vocabulary_practice_metrics',
    ]) {
      await assert.rejects(
        db.sql(asUser(owner, `SELECT * FROM private.${table};`)),
        /42501/
      )
    }
    await assert.rejects(
      db.sql(
        asUser(owner, onboarding(true).replace('2026-12-02', '2026-12-03'))
      ),
      /22023/
    )
    await assert.rejects(db.sql(asUser(owner, practice(2, 3, 0))), /23514/)

    await db.sql(asUser(owner, onboarding(false)))
    await db.sql(asUser(owner, onboarding(true)))
    await db.sql(asUser(owner, onboarding(false)))
    assert.equal(
      await db.sql(
        'SELECT reviewed_on_registration_day FROM private.mobile_onboarding_metrics;'
      ),
      't'
    )

    await db.sql(asUser(owner, practice(2, 1, 2)))
    await db.sql(asUser(owner, practice(3, 3, 3)))
    await db.sql(asUser(owner, practice(3, 1, 3)))
    await db.sql(asUser(owner, practice(2, 0, 0)))
    assert.equal(
      await db.sql(
        'SELECT pairs, first_correct, week_correct FROM private.vocabulary_practice_metrics;'
      ),
      '3|1|3'
    )
    await db.sql(`DELETE FROM auth.users WHERE id = '${owner}';`)
    assert.equal(
      await db.sql(`SELECT
        (SELECT count(*) FROM private.mobile_onboarding_metrics),
        (SELECT count(*) FROM private.vocabulary_practice_metrics);`),
      '0|0'
    )
  } finally {
    await db.close()
  }
})
