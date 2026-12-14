import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { referenceRows } from '../external/select.mjs'
import { verifiedIndexes } from '../external/sources.mjs'
const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
function section(text, start, end) {
  const at = text.indexOf(start),
    to = text.indexOf(end, at)
  assert.ok(
    at >= 0 && to > at,
    'Review the updated CEFR SQL before running the audit'
  )
  return text.slice(at, to)
}
const inventory = read('../inventory.sql')
const migration = read(
  '../../../supabase/migrations/20261214103000_prepare_private_word_cefr.sql'
)
const evidence = section(migration, 'WITH options AS (', 'hits AS (')
export const signals = read('./signals.sql').replace('/* evidence */', () =>
  evidence.trimEnd()
)
const sources = `${section(inventory, 'published AS MATERIALIZED', 'matches AS (')}
${section(inventory, 'linked AS (', 'inputs AS (')}
shared AS (
  SELECT p.*, h.entry_id IS NOT NULL AS anchored,
    count(*) OVER head AS head_size,
    count(*) FILTER(WHERE p.screened AND h.entry_id IS NOT NULL) OVER head AS approved_anchors
  FROM published p LEFT JOIN private.dictionary_meaning_anchor_heads h USING (entry_id)
  WINDOW head AS (PARTITION BY spelling,part_of_speech,article)
), source AS MATERIALIZED (
  SELECT 'published' AS kind, linguistic AS content, screened, anchored, head_size,
    approved_anchors, cefr_status='reviewed' AND cefr_level IS NOT NULL AS reviewed,
    coalesce(l.copies,0) AS copies
  FROM shared LEFT JOIN (
    SELECT entry_id,count(*) AS copies FROM linked WHERE reason='same_input' GROUP BY entry_id
  ) l USING(entry_id)
  UNION ALL
  SELECT 'legacy',linguistic,false,false,0,0,false,0 FROM legacy
  WHERE dictionary_content_mode='legacy' AND dictionary_revision_id IS NULL
)`

export function referenceKeys(pool) {
  const keys = new Map()
  for (const { lemma, pos, article, kardamone, cefrNl } of pool) {
    if (kardamone !== cefrNl || !['A2', 'B1'].includes(kardamone)) continue
    assert.ok(
      ['noun', 'verb', 'adjective'].includes(pos) &&
        (pos === 'noun' ? ['de', 'het'].includes(article) : article === null)
    )
    const key = createHash('sha256')
      .update([lemma, pos, article].join('|'))
      .digest('hex')
      .slice(0, 32)
    assert.ok(!keys.has(key))
    keys.set(key, kardamone)
  }
  assert.ok(keys.size)
  return [...keys]
    .sort()
    .map(([key, l]) => `('${key}','${l}')`)
    .join(',\n')
}

export function query(pool) {
  const sql = `WITH refs(key,level) AS (VALUES ${referenceKeys(pool)}),\n${sources},\n${signals}`
  assert.ok(!sql.includes(';'))
  return sql
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  assert.equal(process.argv[2], '--check-public-lists')
  console.log(query(referenceRows(await verifiedIndexes()).pool))
}
