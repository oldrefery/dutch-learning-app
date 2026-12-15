-- No data is published or relinked by installing this migration.
BEGIN;
-- Hash allowlists are prepared independently from the authenticated, read-only
-- analysis cache. Do not retain user IDs, original requests, notes or media.
CREATE TABLE private.dictionary_cache_publications (
  source_id uuid PRIMARY KEY REFERENCES private.dictionary_sources DEFERRABLE INITIALLY DEFERRED,
  entry_id uuid UNIQUE NOT NULL,
  revision_id uuid UNIQUE NOT NULL,
  content_hash text UNIQUE NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  cache_version integer NOT NULL,
  publication_xid xid8 NOT NULL DEFAULT pg_current_xact_id(),
  published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(entry_id,revision_id) REFERENCES public.dictionary_revisions(entry_id,revision_id)
    DEFERRABLE INITIALLY DEFERRED
);
ALTER TABLE private.dictionary_cache_publications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.dictionary_cache_publications FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER protect_cache_publication BEFORE UPDATE OR DELETE ON private.dictionary_cache_publications
  FOR EACH ROW EXECUTE FUNCTION private.reject_dictionary_history_mutation();

CREATE FUNCTION private.cache_publication_content(c public.word_analysis_cache)
RETURNS jsonb LANGUAGE sql STABLE STRICT SET search_path='' AS $$
  SELECT private.official_dictionary_content_v1(private.dictionary_cache_content_v2(c)
    || jsonb_build_object('analysis_notes',NULL,'dutch_original',c.dutch_lemma));
$$;
REVOKE ALL ON FUNCTION private.cache_publication_content(public.word_analysis_cache)
  FROM PUBLIC,anon,authenticated,service_role;

-- Preserve both existing machine paths. The third case requires a publication
-- receipt created by the administrator in the same transaction (see triggers).

ALTER TABLE private.dictionary_sources DROP CONSTRAINT dictionary_sources_review_fields;
ALTER TABLE private.dictionary_sources ADD CONSTRAINT dictionary_sources_review_fields CHECK (
  (review_state='pending' AND reviewed_by IS NULL AND reviewed_at IS NULL AND approved_content_sha256 IS NULL
    AND automated_validation_id IS NULL AND creation_validation_id IS NULL)
  OR (review_state='approved' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND approved_content_sha256 IS NOT NULL
    AND automated_validation_id IS NULL AND creation_validation_id IS NULL)
  OR (review_state='rejected' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL AND approved_content_sha256 IS NULL
    AND automated_validation_id IS NULL AND creation_validation_id IS NULL)
  OR (review_state='machine_validated' AND source_kind='provider' AND reviewed_by IS NULL AND reviewed_at IS NULL
    AND approved_content_sha256 IS NULL AND ((automated_validation_id IS NOT NULL)<>(creation_validation_id IS NOT NULL)))
  OR (review_state='machine_validated' AND source_kind='provider' AND reviewed_by IS NULL AND reviewed_at IS NULL
    AND approved_content_sha256 IS NULL AND automated_validation_id IS NULL AND creation_validation_id IS NULL
    AND provenance_locator='validated-cache:'||source_id::text)
);

CREATE OR REPLACE FUNCTION private.guard_dictionary_machine_source()
RETURNS TRIGGER LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP <> 'INSERT' AND OLD.review_state = 'machine_validated' THEN RAISE EXCEPTION 'Referenced dictionary provenance is immutable'; END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  IF NEW.review_state = 'machine_validated' AND NOT EXISTS (
    SELECT 1 FROM private.dictionary_analysis_publications p JOIN private.dictionary_analysis_validations v USING (validation_id)
    WHERE p.source_id = NEW.source_id AND p.validation_id = NEW.automated_validation_id
      AND p.publication_xid = PG_CURRENT_XACT_ID() AND v.outcome = 'accepted' AND v.entry_id = p.entry_id
  ) AND NOT EXISTS(
    SELECT 1 FROM private.dictionary_creation_publications p JOIN private.dictionary_creation_validations v USING(validation_id)
    WHERE p.source_id=NEW.source_id AND p.validation_id=NEW.creation_validation_id AND NEW.automated_validation_id IS NULL
      AND p.publication_xid=PG_CURRENT_XACT_ID() AND v.proof->>'outcome'='accepted' AND v.proof->>'entry_id'=p.entry_id::TEXT
  ) AND NOT EXISTS (
    SELECT FROM private.dictionary_cache_publications p WHERE p.source_id=NEW.source_id
      AND NEW.automated_validation_id IS NULL AND NEW.creation_validation_id IS NULL
      AND p.publication_xid=pg_current_xact_id()
  ) THEN RAISE EXCEPTION 'guarded-machine-publication-required'; END IF;
  RETURN NEW;
END;
$$;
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
        AND p.publication_xid=pg_current_xact_id() AND NEW.schema_version=1 AND NEW.revision_no=1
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
CREATE OR REPLACE FUNCTION public.get_dictionary_revision_provenance_v2(p_revision_ids UUID[])
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'authentication-required'; END IF;
  IF p_revision_ids IS NULL OR CARDINALITY(p_revision_ids) > 500 OR ARRAY_POSITION(p_revision_ids, NULL) IS NOT NULL THEN RAISE EXCEPTION 'invalid-provenance-batch'; END IF;
  RETURN (SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT('revision_id', r.revision_id,
    'method', CASE WHEN s.review_state = 'machine_validated' THEN 'automated' ELSE 'human' END,
    'validator_version', COALESCE(v.validator_version,cv.proof->>'validator_version',CASE WHEN cp.source_id IS NOT NULL THEN 'cache-expansion-v1' END),
    'provider', COALESCE(v.provider,cv.proof->>'provider',CASE WHEN cp.source_id IS NOT NULL THEN 'woordenaar' END), 'model', COALESCE(v.model,cv.proof->>'model','analysis-cache-v'||cp.cache_version),
    'content_sha256', r.content_sha256, 'verified_at', COALESCE(v.validated_at,cv.validated_at,cp.published_at,r.reviewed_at)) ORDER BY r.revision_id), '[]'::JSONB)
    FROM public.dictionary_revisions r JOIN private.dictionary_sources s USING (source_id)
    LEFT JOIN private.dictionary_analysis_validations v ON v.validation_id = s.automated_validation_id
    LEFT JOIN private.dictionary_creation_validations cv ON cv.validation_id=s.creation_validation_id
    LEFT JOIN private.dictionary_cache_publications cp ON cp.source_id=s.source_id AND cp.revision_id=r.revision_id
    WHERE r.revision_id = ANY(p_revision_ids) AND ((r.review_status = 'published'
      AND EXISTS (SELECT 1 FROM public.dictionary_entries e WHERE e.entry_id = r.entry_id AND e.state = 'published'))
      OR (r.review_status IN ('published','retired') AND EXISTS (SELECT 1 FROM public.words w
        WHERE w.user_id = auth.uid() AND w.dictionary_entry_id = r.entry_id AND w.dictionary_revision_id = r.revision_id))));
END;
$$;
COMMIT;
