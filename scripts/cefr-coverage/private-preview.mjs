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
  'SELECT word_id, same_prompt, screened_exact, content,'
)
const projected = section(
  migration,
  'CASE WHEN NOT unresolved',
  ' END FROM fields;'
)
const alternatives = section(
  migration,
  'CASE WHEN unresolved AND bilingual',
  ' END AS alternatives,'
)

const common = `WITH ${resolved}
source AS MATERIALIZED (
  SELECT word_id, linguistic AS content, same_prompt, screened_exact
  FROM legacy JOIN matches USING (word_id)
  WHERE dictionary_content_mode='legacy' AND dictionary_revision_id IS NULL
), ${fields}, decisions AS MATERIALIZED (
  SELECT word_id, unresolved, disjoint, en, ru, same_prompt, screened_exact,
    bilingual, bounded, ${alternatives} END AS alternatives,
    jsonb_array_length(CASE WHEN jsonb_typeof(content#>'{translations,en}')='array'
      THEN content#>'{translations,en}' ELSE '[]' END) AS en_count,
    jsonb_array_length(CASE WHEN jsonb_typeof(content#>'{translations,ru}')='array'
      THEN content#>'{translations,ru}' ELSE '[]' END) AS ru_count,
    ${projected} END AS meaning
  FROM fields
)`

export const preview = `${common}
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

// Count all published matches before screening by source or CEFR status.
// Neither a missing grade nor an unapproved source resolves a homonym.
const samePrompt =
  section(inventory, 'ROW(p.linguistic', ')) AS same_prompt') + ')'
const otherFields = [
  'is_irregular',
  'is_reflexive',
  'is_expression',
  'is_separable',
  'prefix_part',
  'root_verb',
  'plural',
  'register',
  'synonyms',
  'antonyms',
  'conjugation',
  'preposition',
  'analysis_notes',
  'usage_notes',
]
const differences = otherFields
  .map(
    field => `'${field}',count(*) FILTER (WHERE '${field}' = ANY(u.changed))`
  )
  .join(',\n    ')
const matches = `${common}, pairs AS (
  SELECT l.word_id, p.screened, p.cefr_level, p.cefr_status,
    ARRAY(SELECT field FROM unnest(ARRAY['${otherFields.join("','")}']) field
      WHERE l.linguistic->field IS DISTINCT FROM p.linguistic->field) AS changed,
    l.linguistic=p.linguistic AS identical,
    l.linguistic->'register'='null'::jsonb AND p.linguistic->>'register'='neutral'
      AS default_register,
    p.linguistic->'register'='null'::jsonb AND l.linguistic->>'register'='neutral'
      AS reverse_default,
    l.has_state,
    l.linguistic - ARRAY['usage_notes','analysis_notes'] =
      p.linguistic - ARRAY['usage_notes','analysis_notes'] AS same_except_notes,
    l.linguistic - ARRAY['usage_notes','analysis_notes','synonyms','antonyms'] =
      p.linguistic - ARRAY['usage_notes','analysis_notes','synonyms','antonyms'] AS same_grammar,
    count(*) OVER (PARTITION BY l.word_id) AS candidates
  FROM legacy l JOIN published p ON p.spelling=l.spelling
    AND p.part_of_speech IS NOT DISTINCT FROM l.part_of_speech
    AND p.article IS NOT DISTINCT FROM l.article
    AND ${samePrompt}
), unique_matches AS (
  SELECT * FROM pairs WHERE screened AND candidates=1
)`
export const reusePreview = `${matches}
SELECT CASE WHEN d.meaning IS NULL THEN 'deferred' ELSE 'prepared' END AS subgroup,
  count(*) AS cards,
  count(*) FILTER (WHERE d.same_prompt=1) AS screened_prompt,
  count(u.word_id) AS unique_prompt,
  count(*) FILTER (WHERE u.identical) AS exact,
  count(*) FILTER (WHERE u.identical AND u.cefr_level IS NOT NULL
    AND u.cefr_status IN ('estimated','reviewed')) AS exact_with_level,
  count(*) FILTER (WHERE NOT u.identical AND u.same_except_notes) AS notes_only,
  count(*) FILTER (WHERE NOT u.same_except_notes AND u.same_grammar) AS related_words_or_notes,
  count(*) FILTER (WHERE NOT u.same_grammar) AS other_differences,
  count(*) FILTER (WHERE u.identical AND d.disjoint) AS exact_disjoint,
  count(*) FILTER (WHERE u.default_register) AS missing_private_register,
  count(*) FILTER (WHERE u.reverse_default) AS missing_shared_register,
  count(*) FILTER (WHERE u.default_register AND u.changed=ARRAY['register']) AS default_only,
  count(*) FILTER (WHERE u.default_register AND u.changed=ARRAY['register']
    AND NOT u.has_state AND NOT d.disjoint) AS default_only_plain,
  count(*) FILTER (WHERE u.reverse_default AND u.changed=ARRAY['register']) AS reverse_default_only,
  jsonb_build_object(${differences}) AS changed_fields
FROM decisions d LEFT JOIN unique_matches u USING (word_id)
GROUP BY 1 ORDER BY 1`
assert.ok(!reusePreview.includes(';'))

export const remainingPreview = `${matches}, remaining AS (
  SELECT d.*,l.linguistic
  FROM decisions d JOIN legacy l USING (word_id)
  LEFT JOIN unique_matches u USING (word_id)
  WHERE d.meaning IS NULL AND (d.disjoint OR NOT coalesce(
    u.identical OR (u.default_register AND u.changed=ARRAY['register'] AND NOT u.has_state),false))
)
SELECT CASE WHEN disjoint THEN 'disjoint'
    WHEN en IS NULL AND ru IS NULL THEN 'neither'
    WHEN en IS NULL THEN 'only_ru' ELSE 'only_en' END AS selected,
  count(*) AS cards,
  count(*) FILTER(WHERE en_count=ru_count) AS same_size,
  count(*) FILTER(WHERE bilingual) AS shared_evidence,
  count(alternatives) AS second_pass,
  count(*) FILTER(WHERE bilingual AND NOT bounded) AS outside_bounds,
  count(*) FILTER(WHERE bilingual AND bounded AND alternatives IS NULL) AS other_blocked,
  coalesce(sum(en_count+ru_count) FILTER(WHERE alternatives IS NOT NULL),0)::int AS glosses,
  count(*) FILTER(WHERE jsonb_array_length(linguistic->'examples')>0) AS has_examples,
  count(*) FILTER(WHERE en_count=0 OR ru_count=0) AS one_language,
  count(*) FILTER(WHERE jsonb_array_length(linguistic->'examples')>=2) AS several_examples
FROM remaining GROUP BY 1 ORDER BY 1`
assert.ok(!remainingPreview.includes(';'))
