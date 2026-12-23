-- A provisional read for older pinned content while the exact assessment is
-- unavailable. Never advance the adopted revision or write to the learner.
BEGIN;
SET LOCAL lock_timeout='3s';

CREATE FUNCTION private.pinned_cefr_v1(entry uuid, pin uuid)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path='' AS $$
  SELECT jsonb_build_object('level',b.cefr_level,'status','estimated','confidence',NULL)
  FROM public.dictionary_revisions r
  JOIN public.dictionary_entries e USING(entry_id)
  JOIN public.dictionary_entry_heads h USING(entry_id)
  JOIN public.dictionary_revisions r2 ON r2.entry_id=h.entry_id AND r2.revision_id=h.revision_id
  JOIN public.dictionary_cefr_heads ch ON ch.entry_id=h.entry_id AND ch.input_sha256=r2.cefr_input_sha256
  JOIN public.dictionary_cefr_assessments b ON b.assessment_id=ch.assessment_id
    AND b.input_sha256=ch.input_sha256 AND b.entry_id=ch.entry_id
  WHERE r.entry_id=entry AND r.revision_id=pin AND h.revision_id<>pin
    AND e.state='published' AND e.language_code='nl'
    AND r.review_status='published' AND r2.review_status='published'
    AND r.schema_version=1 AND r2.schema_version=1
    AND b.cefr_level IS NOT NULL AND ((b.status='reviewed' AND b.locked)
      OR (b.status='estimated' AND b.confidence BETWEEN 0.75 AND 1))
    AND r.content->>'dutch_lemma'=r2.content->>'dutch_lemma'
    AND r.content->>'part_of_speech'=r2.content->>'part_of_speech'
    AND r.content->>'article' IS NOT DISTINCT FROM r2.content->>'article'
    AND r.content->>'expression_type' IS NOT DISTINCT FROM r2.content->>'expression_type'
    AND r.content->>'preposition' IS NOT DISTINCT FROM r2.content->>'preposition'
    AND coalesce((r.content->>'is_reflexive')::boolean,false)=coalesce((r2.content->>'is_reflexive')::boolean,false)
    AND coalesce((r.content->>'is_separable')::boolean,false)=coalesce((r2.content->>'is_separable')::boolean,false)
    AND nullif(btrim(r.content#>>'{translations,en,0}'),'')=r2.content#>>'{translations,en,0}'
    AND nullif(btrim(r.content#>>'{translations,ru,0}'),'')=r2.content#>>'{translations,ru,0}'
    AND (r2.content->'translations') @> (r.content->'translations');
$$;
REVOKE ALL ON FUNCTION private.pinned_cefr_v1(uuid,uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the owner checks, existing grades (including private ones),
-- watermark and exact-input background queue. Explicit unknown stays unknown.
DO $install$
DECLARE
  definition text:=pg_get_functiondef('public.get_dictionary_effective_content_v2(uuid[])'::regprocedure);
  anchor constant text:=$old$),jsonb_build_object('level',NULL,'status','unknown','confidence',NULL)) END$old$;
BEGIN
  IF array_length(string_to_array(definition,anchor),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Unexpected effective CEFR reader';
  END IF;
  EXECUTE replace(definition,anchor,$new$),
        CASE WHEN dictionary_content_mode='legacy' AND dictionary_entry_id IS NOT NULL
          AND cefr_status IS NULL AND (overrides-ARRAY['image_url','tts_url'])='{}'::jsonb
          THEN private.pinned_cefr_v1(dictionary_entry_id,applied_revision_id) END,
        jsonb_build_object('level',NULL,'status','unknown','confidence',NULL)) END$new$);
END
$install$;
COMMIT;
