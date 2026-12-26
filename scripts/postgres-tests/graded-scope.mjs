import assert from 'node:assert/strict'
import { asUser, literal, owner, other } from './fixtures.mjs'

export async function checkCourse(db, profile) {
  const rpc = (revision = null, p = null, id = owner, v = 2) =>
    db
      .sql(
        asUser(
          id,
          `select public.learning_scope_v${v}('${owner}',${revision},${literal(p && JSON.stringify(p))}::jsonb)`
        )
      )
      .then(JSON.parse)
  const course = {
    completed: 'A1.1',
    current: 'A1.2',
    skills: { comparison: 1 },
  }
  const full = { ...profile, course }
  assert.equal((await rpc()).revision, 0)
  await assert.rejects(rpc(null, null, other), /42501/)
  await assert.rejects(
    db.sql(`set role anon; select public.learning_scope_v2('${owner}')`),
    /42501/
  )
  for (const bad of [
    null,
    {},
    { ...course, current: 'unknown' },
    { ...course, current: 'A1.1' },
    { ...course, completed: 'B1.3' },
    { ...course, extra: true },
    ...[{ x: 2 }, { comparison: 3 }, { comparison: '1' }, []].map(skills => ({
      ...course,
      skills,
    })),
  ])
    await assert.rejects(rpc(0, { ...full, course: bad }), /23514/)
  assert.equal((await rpc(0, full)).revision, 1)
  assert.equal((await rpc(1, full)).revision, 1)
  assert.deepEqual((await rpc(null, null, owner, 1)).profile, profile)
  const edited = { ...full, course: { ...course, current: 'A2.2' } }
  assert.equal((await rpc(1, edited)).revision, 2)
  const stale = await rpc(1, profile)
  assert.equal(stale.conflict, true)
  assert.deepEqual(stale.profile, edited)
  assert.equal(
    (await rpc(2, { ...profile, language: 'en' }, owner, 1)).revision,
    3
  )
  assert.deepEqual((await rpc()).profile, { ...edited, language: 'en' })
  assert.equal((await rpc(3, full)).revision, 4)
  assert.deepEqual((await rpc()).profile, full)
  assert.equal((await rpc(4, profile)).revision, 5)
  assert.deepEqual((await rpc()).profile, profile)
}
