import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createCluster } from './cluster.mjs'
import { asUser, other, owner, seedUsers, seedWord } from './fixtures.mjs'

test('a read-only recipient can create one private destination for an active shared collection', async () => {
  const db = await createCluster()
  try {
    await seedUsers(db)
    const source = randomUUID()
    const token = randomUUID()
    const unrelated = randomUUID()
    const word = await seedWord(db)
    await db.sql(`INSERT INTO public.collections (collection_id, user_id, name, is_shared, share_token)
      VALUES ('${source}', '${owner}', 'Shared Dutch words', true, '${token}'),
        ('${unrelated}', '${other}', 'Shared Dutch words', false, null);
      UPDATE public.words SET collection_id = '${source}' WHERE word_id = '${word}';`)
    const create = `SELECT public.create_shared_collection_import_target_v1('${token}');`
    assert.equal(
      await db.sql(`SELECT public.get_user_access_level('${other}');`),
      'read_only'
    )
    await assert.rejects(
      db.sql(
        asUser(
          other,
          `INSERT INTO public.collections (user_id, name)
           VALUES ('${other}', 'Unrelated collection');`
        )
      ),
      /42501/
    )
    await assert.rejects(db.sql(`SET ROLE anon; ${create}`), /42501/)
    const [target, retry] = await Promise.all([
      db.sql(asUser(other, create)),
      db.sql(asUser(other, create)),
    ])
    assert.match(target, /^[a-f0-9-]{36}$/)
    assert.notEqual(target, unrelated)
    assert.equal(retry, target)
    const saved =
      await db.sql(`SELECT user_id, name, is_shared, share_token <> '${token}'
      FROM public.collections WHERE collection_id = '${target}';`)
    assert.equal(saved, `${other}|Shared Dutch words|f|t`)
    const targetToken = await db.sql(
      `SELECT share_token FROM public.collections WHERE collection_id = '${target}';`
    )
    await assert.rejects(
      db.sql(
        asUser(
          owner,
          `SELECT public.create_shared_collection_import_target_v1('${targetToken}');`
        )
      ),
      /shared-collection-unavailable/
    )
    await db.sql(
      `UPDATE public.collections SET is_shared = false WHERE collection_id = '${source}';`
    )
    await assert.rejects(
      db.sql(asUser(other, create)),
      /shared-collection-unavailable/
    )
  } finally {
    await db.close()
  }
})
