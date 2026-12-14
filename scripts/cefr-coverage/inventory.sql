-- Run as one read-only statement. No text, IDs, owner groups or hashes leave the DB.
-- This is a conservative planning report, never permission to relink a card.
WITH published AS MATERIALIZED (
  SELECT c.entry_id, c.revision_id, c.cefr_level, c.cefr_status,
    lower(btrim(e.lemma)) AS spelling, e.part_of_speech, e.article,
    c.content - ARRAY['image_url','tts_url'] AS linguistic,
    c.content->>'image_url' AS image_url, c.content->>'tts_url' AS tts_url,
    r.cefr_input_sha256,
    coalesce(s.review_state = 'approved' AND s.approved_content_sha256 = r.content_sha256
      AND r.schema_version = 1 AND octet_length(r.content::text) <= 8192, false) AS screened
  FROM public.readable_dictionary_content c
  JOIN public.dictionary_entries e USING (entry_id)
  JOIN public.dictionary_revisions r USING (entry_id,revision_id)
  LEFT JOIN private.dictionary_sources s ON s.source_id = r.source_id
  WHERE e.language_code = 'nl'
), active AS MATERIALIZED (
  SELECT w.*, s.word_id IS NOT NULL AS has_state, s.fallback_content, s.overrides,
    coalesce(s.overrides - ARRAY['image_url','tts_url'], '{}'::jsonb) <> '{}'::jsonb AS personal_text,
    s.fallback_content IS NOT NULL AS has_fallback
  FROM public.words w
  LEFT JOIN public.word_content_state s USING (user_id,word_id)
  WHERE w.deleted_at IS NULL
), resolved AS (
  -- Same 21 non-media fields and null rules as private.legacy_word_content.
  SELECT w.word_id, w.image_url, nullif(w.tts_url,'') AS tts_url, w.has_state, w.has_fallback,
    w.dictionary_content_mode, w.dictionary_revision_id,
    coalesce(w.fallback_content - ARRAY['image_url','tts_url'],
    jsonb_build_object(
      'dutch_lemma',w.dutch_lemma,'dutch_original',w.dutch_original,
      'part_of_speech',w.part_of_speech,'article',w.article,'translations',w.translations,
      'examples',coalesce(w.examples,ARRAY[]::jsonb[]),
      'is_irregular',coalesce(w.is_irregular,false),'is_reflexive',coalesce(w.is_reflexive,false),
      'is_expression',coalesce(w.is_expression,false),'expression_type',w.expression_type,
      'is_separable',coalesce(w.is_separable,false),'prefix_part',w.prefix_part,
      'root_verb',w.root_verb,'plural',w.plural,'register',w.register,
      'synonyms',coalesce(w.synonyms,ARRAY[]::text[]),'antonyms',coalesce(w.antonyms,ARRAY[]::text[]),
      'conjugation',w.conjugation,'preposition',w.preposition,
      'analysis_notes',w.analysis_notes,'usage_notes',w.usage_notes
    )) || coalesce((
      SELECT jsonb_object_agg(key, CASE WHEN value->>'op' = 'remove'
        THEN 'null'::jsonb ELSE value->'value' END)
      FROM jsonb_each(w.overrides - ARRAY['image_url','tts_url'])
    ), '{}'::jsonb) AS linguistic
  FROM active w WHERE w.dictionary_entry_id IS NULL
), legacy AS MATERIALIZED (
  SELECT resolved.*, lower(btrim(linguistic->>'dutch_lemma')) AS spelling,
    linguistic->>'part_of_speech' AS part_of_speech, linguistic->>'article' AS article,
    nullif(btrim(linguistic->>'dutch_lemma'),'') IS NOT NULL
      AND nullif(btrim(linguistic->>'part_of_speech'),'') IS NOT NULL
      AND (nullif(btrim(linguistic #>> '{translations,en,0}'),'') IS NOT NULL
        OR nullif(btrim(linguistic #>> '{translations,ru,0}'),'') IS NOT NULL) AS has_input
  FROM resolved
), matches AS (
  SELECT l.word_id, count(p.entry_id) AS spellings,
    count(*) FILTER (WHERE p.entry_id IS NOT NULL AND p.part_of_speech IS NOT DISTINCT FROM l.part_of_speech
      AND p.article IS NOT DISTINCT FROM l.article) AS headwords,
    count(*) FILTER (WHERE p.linguistic = l.linguistic) AS exact,
    count(*) FILTER (WHERE p.screened AND p.part_of_speech IS NOT DISTINCT FROM l.part_of_speech
      AND p.article IS NOT DISTINCT FROM l.article
      AND p.linguistic->'translations' = l.linguistic->'translations') AS same_translations,
    count(*) FILTER (WHERE p.screened AND p.part_of_speech IS NOT DISTINCT FROM l.part_of_speech
      AND p.article IS NOT DISTINCT FROM l.article
      AND ROW(p.linguistic->'dutch_lemma',p.linguistic->'dutch_original',
        p.linguistic->'part_of_speech',p.linguistic->'article',p.linguistic->'expression_type',
        p.linguistic->'translations',p.linguistic->'examples')
      = ROW(l.linguistic->'dutch_lemma',l.linguistic->'dutch_original',
        l.linguistic->'part_of_speech',l.linguistic->'article',l.linguistic->'expression_type',
        l.linguistic->'translations',l.linguistic->'examples')) AS same_prompt,
    count(*) FILTER (WHERE p.linguistic = l.linguistic AND p.screened
      AND p.part_of_speech IS NOT DISTINCT FROM l.part_of_speech
      AND p.article IS NOT DISTINCT FROM l.article) AS screened_exact,
    bool_or(p.linguistic = l.linguistic AND (p.image_url IS DISTINCT FROM l.image_url
      OR p.tts_url IS DISTINCT FROM l.tts_url)) AS media_diff
  FROM legacy l LEFT JOIN published p ON p.spelling = l.spelling GROUP BY l.word_id
), classified AS (
  SELECT l.has_fallback, l.has_input, m.media_diff, m.same_translations, m.same_prompt, CASE
    WHEN l.has_state THEN 'private_state'
    WHEN NOT l.has_input OR l.dictionary_content_mode IS DISTINCT FROM 'legacy'
      OR l.dictionary_revision_id IS NOT NULL THEN 'repair'
    WHEN m.exact > 1 THEN 'ambiguous_exact'
    WHEN m.screened_exact = 1 THEN 'candidate'
    WHEN m.exact = 1 THEN 'source_review'
    WHEN m.headwords > 0 THEN 'different_content'
    WHEN m.spellings > 0 THEN 'grammar_mismatch'
    ELSE 'no_spelling' END AS reason
  FROM legacy l JOIN matches m USING (word_id)
), linked AS (
  SELECT w.dictionary_entry_id AS entry_id,
    CASE WHEN NOT w.personal_text THEN assessment.cefr_level END AS delivered_level, CASE
    WHEN p.entry_id IS NULL THEN 'broken_link'
    WHEN w.personal_text OR w.has_fallback THEN 'personal_text'
    WHEN w.dictionary_content_mode <> 'follow'
      AND pinned.cefr_input_sha256 IS DISTINCT FROM p.cefr_input_sha256 THEN 'different_revision'
    WHEN NOT p.screened THEN 'source_review'
    ELSE 'same_input' END AS reason
  FROM active w LEFT JOIN published p ON p.entry_id = w.dictionary_entry_id
  LEFT JOIN public.dictionary_revisions pinned ON pinned.entry_id = w.dictionary_entry_id
    AND pinned.revision_id = w.dictionary_revision_id
  LEFT JOIN public.dictionary_cefr_heads h ON h.entry_id = w.dictionary_entry_id
    AND h.input_sha256 = CASE WHEN w.dictionary_content_mode = 'follow'
      THEN p.cefr_input_sha256 ELSE pinned.cefr_input_sha256 END
  LEFT JOIN public.dictionary_cefr_assessments assessment ON assessment.assessment_id = h.assessment_id
    AND assessment.entry_id = h.entry_id AND assessment.input_sha256 = h.input_sha256
  WHERE w.dictionary_entry_id IS NOT NULL
), inputs AS (
  SELECT kind, octet_length(jsonb_build_object(
    'lemma',linguistic->'dutch_lemma','original',linguistic->'dutch_original',
    'part_of_speech',linguistic->'part_of_speech','article',linguistic->'article',
    'expression_type',linguistic->'expression_type','translations',linguistic->'translations',
    'examples',linguistic->'examples')::text) AS bytes
  FROM (SELECT 'shared' AS kind, linguistic FROM published WHERE screened
        UNION ALL SELECT 'legacy', linguistic FROM legacy) items
)
SELECT (SELECT count(*) FROM active) AS cards,
  (SELECT count(*) FROM published) AS senses,
  (SELECT count(*) FROM published WHERE screened) AS screened_senses,
  (SELECT count(*) FROM published WHERE cefr_status = 'reviewed' AND cefr_level IS NOT NULL) AS reviewed,
  (SELECT count(*) FROM published WHERE cefr_status = 'estimated' AND cefr_level IS NOT NULL) AS estimated,
  (SELECT count(*) FROM published WHERE cefr_status = 'unknown') AS unknown,
  (SELECT count(*) FROM published WHERE cefr_level IS NULL) AS missing,
  (SELECT count(DISTINCT entry_id) FROM linked) AS linked_senses,
  (SELECT count(*) FROM linked WHERE delivered_level IS NOT NULL) AS covered_linked,
  (SELECT count(*) FROM linked WHERE delivered_level IS NOT NULL AND reason='same_input') AS screened_covered,
  (SELECT count(*) FROM classified WHERE has_fallback) AS fallback_cards,
  (SELECT count(*) FROM classified WHERE NOT has_input) AS incomplete_inputs,
  (SELECT count(*) FROM classified WHERE reason='candidate' AND media_diff) AS preserve_media,
  (SELECT count(*) FROM classified WHERE reason='different_content' AND same_translations=1) AS one_translation_match,
  (SELECT count(*) FROM classified WHERE reason='different_content' AND same_prompt=1) AS one_prompt_match,
  (SELECT jsonb_object_agg(kind,mean) FROM (SELECT kind,round(avg(bytes)) AS mean FROM inputs GROUP BY kind) lengths) AS mean_input_bytes,
  (SELECT jsonb_object_agg(reason,n) FROM (SELECT reason,count(*) AS n FROM classified GROUP BY reason) g) AS legacy,
  (SELECT jsonb_object_agg(reason,n) FROM (SELECT reason,count(*) AS n FROM linked GROUP BY reason) g) AS linked;
