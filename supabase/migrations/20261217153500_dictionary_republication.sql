-- Keep immutable publication receipts for every revision. Only one initial
-- receipt per entry and one successor per predecessor, including under races.
-- validate_dictionary_revision still checks the locked head, exact previous
-- content hash, identity, media, evidence, revision number and transaction.
BEGIN;
SET LOCAL lock_timeout='3s';

ALTER TABLE private.dictionary_cache_publications
  DROP CONSTRAINT dictionary_cache_publications_entry_id_key,
  ADD CONSTRAINT dictionary_cache_one_successor
    UNIQUE NULLS NOT DISTINCT (entry_id, previous_revision_id);

-- A receipt and a new revision without a head move would consume the only
-- successor slot. Verify the final state after the operator's guarded update.
CREATE FUNCTION private.check_cache_correction_head()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  IF NOT EXISTS (
    SELECT FROM public.dictionary_entry_heads h
    JOIN public.dictionary_revisions r USING (entry_id, revision_id)
    WHERE h.entry_id = NEW.entry_id AND h.revision_id = NEW.revision_id
      AND r.source_id = NEW.source_id AND r.content_sha256 = NEW.content_hash
      AND r.review_status = 'published'
    FOR SHARE OF h
  ) THEN
    RAISE EXCEPTION 'cache-correction-head-mismatch' USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.check_cache_correction_head()
  FROM PUBLIC, anon, authenticated, service_role;
CREATE CONSTRAINT TRIGGER require_cache_correction_head
  AFTER INSERT ON private.dictionary_cache_publications
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW
  WHEN (NEW.previous_revision_id IS NOT NULL)
  EXECUTE FUNCTION private.check_cache_correction_head();

COMMIT;
