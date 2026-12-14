// Compile a single aggregate SELECT. No connection, second copy of the
// matching rules, owner breakdown, sample text or mutable database objects.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
function section(text, start, end) {
  const offset = text.indexOf(start)
  const limit = text.indexOf(end, offset)
  assert.ok(
    offset >= 0 && limit > offset,
    'CEFR SQL changed, review the preview'
  )
  return text.slice(offset, limit)
}

const inventory = read('./inventory.sql')
const migration = read(
  '../../supabase/migrations/20261214103000_prepare_private_word_cefr.sql'
)
// The read-only role cannot execute private functions. Resolve overrides as
// in inventory.sql and evaluate the exact preparation CASE without its hash.
const resolved = section(
  inventory,
  'published AS MATERIALIZED',
  'classified AS ('
)
const fields = section(migration, 'fields AS (', '  SELECT encode(').replace(
  'SELECT content,',
  'SELECT same_prompt, screened_exact, content,'
)
const projected = section(
  migration,
  'CASE WHEN NOT unresolved',
  ' END FROM fields;'
)

export const preview = `WITH ${resolved}
source AS MATERIALIZED (
  SELECT linguistic AS content, same_prompt, screened_exact
  FROM legacy JOIN matches USING (word_id)
  WHERE dictionary_content_mode='legacy' AND dictionary_revision_id IS NULL
), ${fields}, decisions AS MATERIALIZED (
  SELECT unresolved, disjoint, en, ru, same_prompt, screened_exact,
    jsonb_array_length(CASE WHEN jsonb_typeof(content#>'{translations,en}')='array'
      THEN content#>'{translations,en}' ELSE '[]' END) AS en_count,
    jsonb_array_length(CASE WHEN jsonb_typeof(content#>'{translations,ru}')='array'
      THEN content#>'{translations,ru}' ELSE '[]' END) AS ru_count,
    ${projected} END AS meaning
  FROM fields
)
SELECT (SELECT count(*) FROM active) AS active_cards,
  (SELECT count(*) FROM resolved) AS unlinked,
  count(*) AS eligible_layout,
  count(meaning) AS prepared,
  count(*) FILTER (WHERE unresolved AND en IS NULL AND ru IS NULL) AS neither_resolved,
  count(*) FILTER (WHERE unresolved AND en IS NULL AND ru IS NOT NULL) AS en_unresolved,
  count(*) FILTER (WHERE unresolved AND ru IS NULL AND en IS NOT NULL) AS ru_unresolved,
  count(*) FILTER (WHERE NOT unresolved AND disjoint) AS separate_examples,
  count(*) FILTER (WHERE meaning IS NULL AND NOT unresolved AND NOT disjoint) AS other_deferred,
  count(*) FILTER (WHERE meaning IS NULL AND same_prompt=1) AS deferred_same_prompt,
  count(*) FILTER (WHERE meaning IS NULL AND screened_exact=1) AS deferred_same_content,
  count(*) FILTER (WHERE greatest(en_count,ru_count)>1) AS multiple_glosses,
  count(meaning) FILTER (WHERE greatest(en_count,ru_count)>1) AS prepared_multiple,
  round(avg(octet_length(meaning::text))) AS mean_prepared_bytes
FROM decisions`
assert.ok(!preview.includes(';'))
