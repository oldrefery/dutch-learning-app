import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { foundation } from './foundation.mjs'
import { expansion } from './expansion.mjs'
import { inspect, publish } from './compile.mjs'
const file = name => new URL(name, import.meta.url)
export const draft = () => inspect([...foundation, ...expansion])
export function outputs() {
  const reviews = JSON.parse(readFileSync(file('reviews.json'), 'utf8'))
  const entries = publish(draft(), reviews)
  const published = Object.keys(reviews).filter(
    k => reviews[k].state === 'published'
  )
  assert.equal(published.length, entries.length, 'unaccounted published entry')
  const client = entries.map(e => {
    const { pin, ...rest } = e
    const {
      entry_id,
      revision_id,
      gloss,
      lemma,
      pos,
      article,
      plural,
      prep,
      reflexive,
      separable,
      alsoReviewed = [],
    } = pin
    return {
      ...rest,
      pin: {
        entry_id,
        revision_id,
        gloss,
        lemma,
        pos,
        article,
        plural,
        prep,
        reflexive: reflexive === 'true',
        separable: separable === 'true',
        alsoReviewed,
      },
    }
  })
  return {
    registry: entries.map(({ edition, id, pin }) => ({
      edition,
      goal: id,
      entry_id: pin.entry_id,
      revision_id: pin.revision_id,
      content_hash: pin.content_sha256,
    })),
    client:
      "// Generated from reviewed content by scripts/grammar-bank/review.mjs.\nimport type { GrammarEntry } from './types'\n\n// prettier-ignore\nexport const published: GrammarEntry[] = [\n" +
      client.map(e => '  ' + JSON.stringify(e) + ',').join('\n') +
      '\n]\n',
  }
}
const release = file('../../packages/domain/src/grammar/release.ts')
export function check() {
  assert(readFileSync(release, 'utf8') === outputs().client, 'stale client')
}
// The previous migration is immutable. Write only the difference to a NEW
// migration. The PostgreSQL test checks the final registry including old seeds.
export function migration(previous, registry) {
  const before = new Set(previous)
  for (const id of before) assert.match(id, /^[a-f0-9]{64}$/)
  const after = new Set(registry.map(r => r.edition))
  const retire = [...before].filter(id => !after.has(id))
  const add = registry.filter(r => !before.has(r.edition))
  if (!retire.length && !add.length) return ''
  const sql = ['BEGIN;']
  if (retire.length)
    sql.push(
      "UPDATE private.grammar_editions_v1 SET withdrawn_at=now() WHERE withdrawn_at IS NULL AND edition IN ('" +
        retire.join("','") +
        "');"
    )
  if (add.length) {
    const rows = add.map(
      ({ edition, goal, entry_id, revision_id, content_hash }) => {
        const fields = [edition, goal, entry_id, revision_id, content_hash]
        for (const value of fields) assert.match(value, /^[a-z0-9-]+$/)
        return "('" + fields.join("','") + "')"
      }
    )
    sql.push(
      'INSERT INTO private.grammar_editions_v1(edition,goal,entry_id,revision_id,content_hash) VALUES\n' +
        rows.join(',\n') +
        ';'
    )
  }
  return [...sql, 'COMMIT;'].join('\n')
}
if (import.meta.main) {
  const [command, path] = process.argv.slice(2)
  if (command === 'check') check()
  else if (command === 'export') {
    const { client, registry } = outputs()
    const previous = readFileSync(release, 'utf8')
      .split('\n')
      .filter(l => l.startsWith('  {'))
      .map(l => JSON.parse(l.slice(0, -1)).edition)
    const sql = migration(previous, registry)
    if (sql) console.log(sql)
    writeFileSync(release, client)
  } else if (command === 'audit') {
    const rows = JSON.parse(readFileSync(path, 'utf8')).rows
    const stale = []
    for (const { id, pin } of draft()) {
      const row = rows.find(r => r.entry_id === pin.entry_id)
      if (
        !row ||
        row.revision_id !== pin.revision_id ||
        row.content_sha256 !== pin.content_sha256
      ) {
        stale.push(id)
        continue
      }
      for (const [k, v] of Object.entries(pin)) {
        if (k === 'alsoReviewed') continue
        assert.deepEqual(
          k === 'gloss' ? { ru: row.gloss.ru[0], en: row.gloss.en[0] } : row[k],
          v
        )
      }
    }
    console.log('Re-review required', stale)
    if (stale.length) process.exitCode = 1
  } else if (command === 'inspect') {
    for (const e of draft())
      console.log(
        e.id,
        e.edition,
        e.pin.lemma,
        e.target,
        e.tasks.map(t => t.prompt).join(' / ')
      )
  } else throw Error('Use inspect, audit <snapshot>, check or export')
}
