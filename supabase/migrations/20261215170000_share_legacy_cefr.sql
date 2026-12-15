-- A reference for CEFR only. Never change words, their content mode, or learning data.
BEGIN;

CREATE TABLE private.legacy_cefr_links (
  word_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  revision_id uuid REFERENCES public.dictionary_revisions,
  assessment_id uuid REFERENCES public.dictionary_cefr_assessments,
  delivery_version bigint NOT NULL,
  CHECK ((revision_id IS NULL) = (assessment_id IS NULL)),
  FOREIGN KEY (word_id,user_id) REFERENCES public.words(word_id,user_id) ON DELETE CASCADE
);
ALTER TABLE private.legacy_cefr_links ENABLE ROW LEVEL SECURITY;
CREATE INDEX legacy_cefr_delivery ON private.legacy_cefr_links(user_id,delivery_version);

-- Compare all seven fields used by the shared worker. Count competing meanings
-- before checking grade or source eligibility. A missing grade cannot break a tie.
CREATE VIEW private.legacy_cefr_candidates AS
SELECT w.user_id,w.word_id,r.revision_id,a.assessment_id,a.cefr_level,a.status,a.confidence
FROM public.words w
JOIN public.dictionary_entries e ON e.language_code='nl' AND e.state='published'
  AND lower(btrim(e.lemma))=lower(btrim(w.dutch_lemma))
  AND e.part_of_speech IS NOT DISTINCT FROM w.part_of_speech
  AND e.article IS NOT DISTINCT FROM w.article
JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id
JOIN public.dictionary_revisions r ON r.entry_id=e.entry_id AND r.revision_id=h.revision_id
JOIN private.dictionary_sources s ON s.source_id=r.source_id
JOIN public.dictionary_cefr_heads ch ON ch.entry_id=r.entry_id AND ch.input_sha256=r.cefr_input_sha256
JOIN public.dictionary_cefr_assessments a ON a.assessment_id=ch.assessment_id
JOIN private.dictionary_sources assessor ON assessor.source_id=a.source_id
WHERE w.deleted_at IS NULL AND w.dictionary_content_mode='legacy'
  AND w.dictionary_entry_id IS NULL AND w.dictionary_revision_id IS NULL
  AND NOT EXISTS (SELECT FROM public.word_content_state st WHERE st.word_id=w.word_id)
  AND NOT EXISTS (SELECT FROM private.word_cefr_jobs j WHERE j.word_id=w.word_id AND j.state='reviewed')
  AND r.review_status='published' AND r.schema_version=1 AND octet_length(r.content::text)<=8192
  AND s.review_state='approved' AND s.approved_content_sha256=r.content_sha256
  AND assessor.review_state='approved'
  AND ((a.status='reviewed' AND a.locked AND a.method='editorial' AND assessor.source_kind='editorial')
    OR (a.status='estimated' AND a.confidence BETWEEN 0.75 AND 1 AND a.method='gemini-batch'
      AND a.method_version='gemini-3.6-flash/cefr-estimate-v1'
      AND assessor.source_kind='provider' AND assessor.provenance_locator='gemini-batch:cefr-estimate-v1'
      AND EXISTS (
        SELECT FROM private.dictionary_cefr_batch_items i
        JOIN private.dictionary_cefr_batches b USING(batch_id)
        WHERE i.entry_id=a.entry_id AND i.input_sha256=a.input_sha256
          AND i.outcome='estimated' AND b.source_id=a.source_id AND b.finished_at IS NOT NULL
      )))
  AND r.content->>'dutch_lemma'=w.dutch_lemma
  AND r.content->>'dutch_original' IS NOT DISTINCT FROM w.dutch_original
  AND r.content->>'part_of_speech' IS NOT DISTINCT FROM w.part_of_speech
  AND r.content->>'article' IS NOT DISTINCT FROM w.article
  AND r.content->>'expression_type' IS NOT DISTINCT FROM w.expression_type
  AND r.content->'translations'=w.translations
  AND r.content->'examples'=to_jsonb(coalesce(w.examples,ARRAY[]::jsonb[]))
  AND NOT EXISTS (
    SELECT FROM public.dictionary_entries alt
    JOIN public.dictionary_entry_heads ah ON ah.entry_id=alt.entry_id
    JOIN public.dictionary_revisions ar ON ar.entry_id=alt.entry_id AND ar.revision_id=ah.revision_id
    WHERE alt.language_code='nl' AND alt.state='published' AND alt.entry_id<>e.entry_id
      AND lower(btrim(alt.lemma))=lower(btrim(w.dutch_lemma))
      AND alt.part_of_speech IS NOT DISTINCT FROM w.part_of_speech
      AND alt.article IS NOT DISTINCT FROM w.article
      AND ar.review_status='published' AND ar.content->'translations'=w.translations
  );

-- Recheck live eligibility at read time. An edit, a new competing meaning or
-- withdrawal invalidates a link even before the next maintenance tick.
CREATE VIEW private.live_legacy_cefr AS
SELECT c.* FROM private.legacy_cefr_links l JOIN private.legacy_cefr_candidates c
  USING(user_id,word_id,revision_id,assessment_id);
REVOKE ALL ON private.legacy_cefr_links, private.legacy_cefr_candidates,
  private.live_legacy_cefr FROM PUBLIC,anon,authenticated,service_role;

-- Published revisions and assessments are immutable. Verify canonical hashes
-- on admission. Keep a null reference on withdrawal to deliver the invalidation.
CREATE FUNCTION private.refresh_legacy_cefr_links() RETURNS integer
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE n integer;
BEGIN
  PERFORM 1 FROM private.dictionary_cefr_batch_settings WHERE singleton FOR UPDATE;
  WITH changed AS MATERIALIZED (
    SELECT coalesce(c.user_id,l.user_id) AS user_id,coalesce(c.word_id,l.word_id) AS word_id,
      c.revision_id,c.assessment_id,l.revision_id IS NOT NULL AS withdrawing
    FROM private.legacy_cefr_candidates c FULL JOIN private.legacy_cefr_links l USING(user_id,word_id)
    WHERE (l.revision_id,l.assessment_id) IS DISTINCT FROM (c.revision_id,c.assessment_id)
  ), checked AS MATERIALIZED (
    SELECT d.*, CASE WHEN d.revision_id IS NOT NULL THEN
      private.dictionary_cefr_revision_eligible_v1(d.revision_id) AND
      (SELECT NOT x.disjoint_examples FROM private.word_cefr_basis_v1(d.user_id,d.word_id) x)
      ELSE false END AS allowed
    FROM changed d
  ), delta AS MATERIALIZED (
    SELECT user_id,word_id,CASE WHEN allowed THEN revision_id END AS revision_id,
      CASE WHEN allowed THEN assessment_id END AS assessment_id
    FROM checked WHERE allowed OR withdrawing
  ), tick AS (
    UPDATE private.dictionary_delivery_cursor SET committed_version=committed_version+1
    WHERE singleton AND EXISTS(SELECT FROM delta) RETURNING committed_version
  )
  INSERT INTO private.legacy_cefr_links(user_id,word_id,revision_id,assessment_id,delivery_version)
    SELECT user_id,word_id,revision_id,assessment_id,committed_version FROM delta CROSS JOIN tick
    ON CONFLICT(word_id) DO UPDATE SET revision_id=excluded.revision_id,
      assessment_id=excluded.assessment_id,delivery_version=excluded.delivery_version;
  GET DIAGNOSTICS n=ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION private.refresh_legacy_cefr_links() FROM PUBLIC,anon,authenticated,service_role;

-- Retain the original admission, budget and receipt logic. Refresh only in
-- ordinary rolling mode and never delay polling an outstanding receipt.
DO $install$
DECLARE
  definition text:=pg_get_functiondef('public.next_dictionary_cefr_batch_v1()'::regprocedure);
  anchor constant text:='IF settings.remaining_batches = 0';
BEGIN
  IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'Unexpected CEFR reservation function'; END IF;
  EXECUTE replace(definition,anchor,$replacement$IF settings.pilot_entry_ids IS NULL
    AND settings.remaining_batches IS NULL AND settings.card_method_sha256 IS NOT NULL THEN
    PERFORM private.refresh_legacy_cefr_links();
  END IF;
  $replacement$||anchor);
END;
$install$;

ALTER VIEW private.cefr_card_inputs RENAME TO cefr_card_sources;
CREATE VIEW private.cefr_card_inputs AS
SELECT i.* FROM private.cefr_card_sources i
WHERE NOT EXISTS (SELECT FROM private.live_legacy_cefr l WHERE l.user_id=i.user_id AND l.word_id=i.word_id);
REVOKE ALL ON private.cefr_card_inputs FROM PUBLIC,anon,authenticated,service_role;

-- Preserve the existing RPC envelope, owner filter, clock and fallback digest.
DO $install$
DECLARE
  definition text:=pg_get_functiondef('public.get_dictionary_effective_content_v2(uuid[])'::regprocedure);
  anchor constant text:='ELSE coalesce((
        SELECT jsonb_build_object(''level'',j.level,';
BEGIN
  IF strpos(definition,anchor)=0 THEN RAISE EXCEPTION 'Unexpected effective CEFR reader'; END IF;
  EXECUTE replace(definition,anchor,$replacement$ELSE coalesce((
        SELECT jsonb_build_object('level',l.cefr_level,'status',l.status,'confidence',l.confidence)
        FROM private.live_legacy_cefr l WHERE l.user_id=v_user_id AND l.word_id=resolved.word_id
      ),(
        SELECT jsonb_build_object('level',j.level,$replacement$);
END;
$install$;

CREATE OR REPLACE FUNCTION public.get_dictionary_content_changes_v2(p_after text,p_limit integer,p_include_word_cefr boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE page jsonb; ids jsonb;
BEGIN
  page:=public.get_dictionary_content_changes_v2(p_after,p_limit);
  IF p_include_word_cefr IS NOT TRUE THEN RETURN page; END IF;
  SELECT jsonb_agg(DISTINCT j.word_id) INTO ids
    FROM (
      SELECT user_id,word_id,delivery_version FROM private.word_cefr_jobs
      UNION ALL
      SELECT user_id,word_id,delivery_version FROM private.legacy_cefr_links
    ) j JOIN public.words w USING(user_id,word_id)
    WHERE j.user_id=auth.uid() AND w.deleted_at IS NULL
      AND j.delivery_version>p_after::bigint AND j.delivery_version<=(page->>'next_cursor')::bigint;
  RETURN page||jsonb_build_object('word_ids',coalesce(ids,'[]'::jsonb));
END;
$$;
COMMIT;
