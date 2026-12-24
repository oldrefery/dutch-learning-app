BEGIN;

-- At-most-once reservation even after a timeout. No text, hash of learner
-- text, assessment, word, edition or model response is retained.
CREATE TABLE private.sentence_attempts_v1 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  attempt_id uuid NOT NULL,
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(owner_id, attempt_id)
);
ALTER TABLE private.sentence_attempts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.sentence_attempts_v1 FROM PUBLIC, anon, authenticated;
CREATE INDEX sentence_budget_time ON private.sentence_attempts_v1(reserved_at);

-- Only the edge worker may reserve a request. Recheck permissions and
-- publication in the same transaction that consumes capacity.
CREATE FUNCTION public.reserve_sentence_check_v1(
  p_owner uuid, p_attempt uuid, p_revision integer, p_edition text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  instant timestamptz;
  daily bigint;
  personal bigint;
  recent bigint;
BEGIN
  IF NOT EXISTS (SELECT FROM public.user_access_levels
      WHERE user_id=p_owner AND access_level='full_access') THEN
    RETURN 'forbidden';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,851));
  IF coalesce((SELECT revision FROM private.learning_scopes WHERE owner_id=p_owner),0)
       IS DISTINCT FROM p_revision OR NOT EXISTS (
    SELECT FROM private.grammar_editions_v1 g
    JOIN public.dictionary_entries d ON d.entry_id=g.entry_id
    JOIN public.dictionary_entry_heads h ON h.entry_id=g.entry_id AND h.revision_id=g.revision_id
    JOIN public.dictionary_revisions r ON r.entry_id=g.entry_id AND r.revision_id=g.revision_id
    WHERE g.edition=p_edition AND g.withdrawn_at IS NULL
      AND d.language_code='nl' AND d.state='published'
      AND r.review_status='published' AND r.content_sha256=g.content_hash
  ) THEN RETURN 'expired'; END IF;
  IF EXISTS (SELECT FROM private.sentence_attempts_v1
      WHERE owner_id=p_owner AND attempt_id=p_attempt) THEN RETURN 'duplicate'; END IF;

  -- One short critical section across accounts. Rolling limits include failed calls.
  PERFORM pg_advisory_xact_lock(5624001, 1);
  instant := clock_timestamp();
  SELECT count(*), count(*) FILTER(WHERE owner_id=p_owner),
         count(*) FILTER(WHERE owner_id=p_owner AND reserved_at>instant-interval '1 minute')
    INTO daily, personal, recent FROM private.sentence_attempts_v1
    WHERE reserved_at>instant-interval '24 hours';
  IF daily>=200 OR personal>=20 OR recent>=5 THEN RETURN 'limit'; END IF;
  INSERT INTO private.sentence_attempts_v1(owner_id,attempt_id,reserved_at)
    VALUES(p_owner,p_attempt,instant);
  RETURN 'reserved';
END;
$$;
REVOKE ALL ON FUNCTION public.reserve_sentence_check_v1(uuid,uuid,integer,text)
  FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_sentence_check_v1(uuid,uuid,integer,text)
  TO service_role;
COMMIT;
