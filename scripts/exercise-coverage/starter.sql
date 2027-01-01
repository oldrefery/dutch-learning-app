-- 8.0. No learner joins. Only ordinary public scenes leave the database.
-- A1.1 completed, A1.2 just started. No extra grammar assumed.
WITH original AS MATERIALIZED (
  SELECT DISTINCT m.entry_id,m.revision_id,r.content AS c
  FROM public.official_content_packs p
  JOIN public.official_content_pack_versions v ON v.pack_id=p.pack_id AND v.version=p.current_version
  JOIN private.official_dictionary_mappings m ON m.pack_id=v.pack_id AND m.version=v.version
  JOIN public.dictionary_revisions r ON r.entry_id=m.entry_id AND r.revision_id=m.revision_id
  WHERE p.pack_id='dutch-a1-01' AND p.published_at IS NOT NULL AND v.review_status='published'
    AND v.manifest#>>'{content_review,status}'='approved' AND r.review_status='published'
), pack AS MATERIALIZED (
  SELECT 'pinned' AS mode,o.* FROM original o
  UNION ALL
  SELECT 'follow',i.entry_id,i.revision_id,r.content
  FROM original o JOIN private.graded_inputs_v1 i USING(entry_id)
  JOIN public.dictionary_revisions r ON r.entry_id=i.entry_id AND r.revision_id=i.revision_id
), forms AS (
  SELECT DISTINCT mode,lower(trim(form)) h FROM pack
  CROSS JOIN LATERAL unnest(ARRAY[c->>'dutch_lemma',c->>'plural',c#>>'{conjugation,present}',
    c#>>'{conjugation,simple_past}',c#>>'{conjugation,simple_past_plural}',c#>>'{conjugation,past_participle}']) form
  WHERE nullif(trim(form),'') IS NOT NULL
), known AS (
  SELECT mode,h FROM forms UNION
  SELECT DISTINCT mode,unnest(private.graded_support_v1('{"articles":2,"spelling":2,"present":2,"prepositions":2}')) FROM pack
), ordinary AS (
  SELECT g.*,jsonb_build_object('lemma',i.lemma,'ru',i.ru,'en',i.en) AS pin
  FROM private.graded_live_v2 g JOIN private.graded_inputs_v1 i USING(entry_id,revision_id)
), complete AS (
  SELECT m.mode,g.language,g.edition,EXISTS(SELECT FROM pack p WHERE p.mode=m.mode AND p.entry_id=g.entry_id
      AND p.revision_id=g.revision_id) AS owned
  FROM (SELECT DISTINCT mode FROM pack) m CROSS JOIN ordinary g JOIN private.graded_editions_v2 e USING(edition)
  JOIN private.graded_reserves_v2 r USING(reserve_id)
  WHERE g.target IN ('present','articles','spelling','prepositions') AND NOT EXISTS (
    SELECT FROM jsonb_array_elements(g.scenes||r.scenes) s WHERE s->>'format'<>'word'
      OR EXISTS(SELECT FROM jsonb_array_elements_text(s->'requires') k
        WHERE k NOT IN ('present','articles','spelling','prepositions'))
      OR EXISTS(SELECT FROM jsonb_array_elements_text(s->'helpers') word
        WHERE NOT EXISTS(SELECT FROM known WHERE mode=m.mode AND h=lower(trim(word))))
  )
)
SELECT lang,m.mode,
  (SELECT jsonb_agg(jsonb_build_object('entry_id',entry_id,'revision_id',revision_id,
    'source','pack','dutch_lemma',c->>'dutch_lemma','part_of_speech',c->>'part_of_speech',
    'article',c->>'article','plural',c->>'plural','preposition',c->>'preposition',
    'is_reflexive',c->'is_reflexive','is_expression',c->'is_expression','is_separable',c->'is_separable',
    'translations',c->'translations') ORDER BY entry_id) FROM pack p WHERE p.mode=m.mode) AS cards,
  (SELECT jsonb_agg(h ORDER BY h) FROM forms f WHERE f.mode=m.mode) AS forms,
  (SELECT jsonb_agg(g ORDER BY goal) FROM ordinary g WHERE g.language=lang) AS ordinary,
  (SELECT jsonb_agg(edition ORDER BY edition) FROM private.grammar_editions_v1 g
    JOIN public.dictionary_entry_heads h USING(entry_id,revision_id)
    JOIN public.dictionary_revisions d USING(entry_id,revision_id)
    WHERE g.withdrawn_at IS NULL AND d.content_sha256=g.content_hash) AS grammar,
  (SELECT count(*) FROM complete c WHERE c.mode=m.mode AND language=lang) AS complete,
  (SELECT count(*) FROM complete c WHERE c.mode=m.mode AND language=lang AND owned) AS owned_complete
FROM unnest(ARRAY['ru','en']) lang CROSS JOIN (SELECT DISTINCT mode FROM pack) m;
