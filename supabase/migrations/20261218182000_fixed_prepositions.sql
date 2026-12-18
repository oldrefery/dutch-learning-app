BEGIN;
SET LOCAL lock_timeout='3s';

-- Extend both allowlists, retaining the original validation on every event.
ALTER TABLE private.preposition_goals_v2
  DROP CONSTRAINT preposition_goals_v2_goal_check,
  ADD CONSTRAINT preposition_goals_v2_goal_check CHECK (goal IN (
    'wachten-op','clock-time','luisteren-naar','houden-van','denken-aan',
    'rekenen-op','transport-met','thanks-voor','zich-ontfermen-over','zich-kenmerken-door'));
ALTER TABLE private.preposition_observations_v2
  DROP CONSTRAINT preposition_observations_v2_check4,
  ADD CONSTRAINT preposition_observations_v2_check4 CHECK (CASE kind
    WHEN 'visit' THEN id = 'visit/' || to_char(day,'YYYY-MM-DD') AND personal IS NOT NULL
      AND source IS NULL AND finished IS NULL AND goal IS NULL AND hinted IS NULL AND correct IS NULL
    WHEN 'session' THEN id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      AND source IS NOT NULL AND source IN ('personal','topic') AND finished IS NOT NULL
      AND personal IS NULL AND goal IS NULL AND hinted IS NULL AND correct IS NULL
    WHEN 'recall' THEN id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-4]$'
      AND goal IS NOT NULL AND goal IN ('wachten-op','clock-time','luisteren-naar','houden-van',
        'denken-aan','rekenen-op','transport-met','thanks-voor','zich-ontfermen-over','zich-kenmerken-door')
      AND hinted IS NOT NULL AND personal IS NULL AND source IS NULL AND finished IS NULL
    ELSE false END);

-- Existing clients reject the entire response on an unknown goal. Keep the
-- same owner checks, lock, history and metrics for both generations.
ALTER FUNCTION public.sync_preposition_practice_v2(uuid,jsonb,jsonb)
  RENAME TO sync_preposition_practice_v3;
CREATE FUNCTION public.sync_preposition_practice_v2(p_user_id uuid,p_goals jsonb,p_events jsonb)
RETURNS jsonb LANGUAGE sql SECURITY INVOKER SET search_path = '' AS $$
  SELECT public.sync_preposition_practice_v3(p_user_id,p_goals,p_events)
    - ARRAY['zich-ontfermen-over','zich-kenmerken-door']
$$;
REVOKE ALL ON FUNCTION public.sync_preposition_practice_v2(uuid,jsonb,jsonb),
  public.sync_preposition_practice_v3(uuid,jsonb,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.sync_preposition_practice_v2(uuid,jsonb,jsonb),
  public.sync_preposition_practice_v3(uuid,jsonb,jsonb) TO authenticated;

-- Same audit chain, hashes and immutable revisions as 20261217102000.
CREATE OR REPLACE FUNCTION private.validate_dictionary_revision()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_source private.dictionary_sources%ROWTYPE;
BEGIN
  SELECT * INTO STRICT v_source FROM private.dictionary_sources WHERE source_id = NEW.source_id FOR SHARE;
  PERFORM 1 FROM public.dictionary_entries WHERE entry_id = NEW.entry_id FOR SHARE;
  IF v_source.review_state = 'machine_validated' THEN
    IF NEW.review_status <> 'published' OR NEW.reviewed_at IS NOT NULL OR (NOT EXISTS (
      SELECT 1 FROM private.dictionary_analysis_publications p JOIN private.dictionary_analysis_validations v USING (validation_id)
      WHERE p.source_id = NEW.source_id AND p.entry_id = NEW.entry_id AND p.revision_id = NEW.revision_id
        AND p.validation_id = v_source.automated_validation_id AND p.publication_xid = PG_CURRENT_XACT_ID()
        AND v.outcome = 'accepted' AND v.content = NEW.content AND v.content_sha256 = NEW.content_sha256
        AND v.cefr_input_sha256 = NEW.cefr_input_sha256 AND NEW.schema_version = 1
    ) AND NOT EXISTS(
      SELECT 1 FROM private.dictionary_creation_publications p JOIN private.dictionary_creation_validations v USING(validation_id)
      WHERE p.source_id=NEW.source_id AND p.entry_id=NEW.entry_id AND p.revision_id=NEW.revision_id
        AND p.validation_id=v_source.creation_validation_id AND v_source.automated_validation_id IS NULL AND p.publication_xid=PG_CURRENT_XACT_ID()
        AND v.proof->>'outcome'='accepted' AND v.proof->'content'=NEW.content AND v.proof->>'content_sha256'=NEW.content_sha256
        AND v.proof->>'cefr_input_sha256'=NEW.cefr_input_sha256 AND NEW.schema_version=1 AND NEW.revision_no=1
    ) AND NOT EXISTS (
      SELECT FROM private.dictionary_cache_publications p
      WHERE p.source_id=NEW.source_id AND p.entry_id=NEW.entry_id AND p.revision_id=NEW.revision_id
        AND p.publication_xid=pg_current_xact_id() AND NEW.schema_version=1
        AND ((p.previous_revision_id IS NULL AND NEW.revision_no=1) OR (
          p.previous_revision_id IS NOT NULL
          AND v_source.license_metadata->>'evaluation_sha256' ~ '^[0-9a-f]{64}$'
          AND v_source.license_metadata->>'content_sha256'=p.content_hash
          AND private.valid_dictionary_analysis_content(NEW.content)
          AND octet_length(NEW.content::text)<=8192
          AND jsonb_array_length(NEW.content->'examples') BETWEEN 4 AND 6
          AND NOT EXISTS (SELECT FROM unnest(ARRAY['usage_notes','tts_url','image_url']) k
            WHERE NEW.content->k IS DISTINCT FROM 'null'::jsonb)
          AND NEW.content->>'dutch_original'=NEW.content->>'dutch_lemma'
          AND EXISTS (
            SELECT FROM public.dictionary_entries e
            JOIN public.dictionary_entry_heads h USING(entry_id)
            JOIN public.dictionary_revisions prev USING(entry_id,revision_id)
            WHERE e.entry_id=p.entry_id AND e.state='published' AND e.language_code='nl'
              AND h.revision_id=p.previous_revision_id AND prev.review_status='published'
              AND prev.content_sha256=v_source.license_metadata->>'previous_content_sha256'
              AND prev.revision_no+1=NEW.revision_no AND prev.content_sha256<>p.content_hash
              AND e.lemma=NEW.content->>'dutch_lemma'
              AND e.article IS NOT DISTINCT FROM NEW.content->>'article'
              AND e.part_of_speech IS NOT DISTINCT FROM NEW.content->>'part_of_speech'
              -- Retain existing notes only on the exact, reviewed null-to-fixed
              -- preposition delta. No new note or other edit may ride along.
              AND (NEW.content->'analysis_notes' = 'null'::jsonb OR (
                prev.content->'preposition' = 'null'::jsonb
                AND prev.content->>'part_of_speech' = 'verb'
                AND prev.content->'is_reflexive' = 'true'::jsonb
                AND (e.lemma,NEW.content->>'preposition') IN
                  (('zich kenmerken','door'),('zich ontfermen','over'))
                AND prev.content - 'preposition' = NEW.content - 'preposition'
              ))
              AND prev.content->'image_url' IS NOT DISTINCT FROM NEW.content->'image_url'
              AND prev.content->'tts_url' IS NOT DISTINCT FROM NEW.content->'tts_url'
            FOR SHARE OF h
          )
        ))
        AND p.content_hash=NEW.content_sha256 AND p.content_hash=private.dictionary_canonical_sha256(NEW.content)
        AND NEW.cefr_input_sha256=private.dictionary_cefr_content_sha256(NEW.content)
    )) THEN RAISE EXCEPTION 'guarded-machine-publication-required'; END IF;
  ELSIF NEW.review_status IN ('published', 'retired') THEN
    IF v_source.review_state <> 'approved' OR v_source.approved_content_sha256 IS DISTINCT FROM NEW.content_sha256 THEN
      RAISE EXCEPTION 'Published dictionary revisions require matching approved provenance';
    END IF;
    IF NEW.reviewed_at IS NULL THEN RAISE EXCEPTION 'Human dictionary revisions require reviewed_at' USING ERRCODE = '23514'; END IF;
  END IF;
  RETURN NEW;
END;
$$;
COMMIT;
