-- Operator receipts only. Installing the migration does not select or adopt any cards.
BEGIN;
CREATE TABLE private.dictionary_legacy_adoptions (
  word_id uuid PRIMARY KEY,
  user_id uuid NOT NULL,
  batch_id uuid NOT NULL,
  entry_id uuid NOT NULL,
  revision_id uuid NOT NULL,
  mode text NOT NULL CHECK (mode IN ('legacy','follow')),
  original_hash bytea NOT NULL CHECK (octet_length(original_hash)=32),
  override_hash bytea NOT NULL CHECK (octet_length(override_hash)=32),
  previous_shared_assessment uuid REFERENCES public.dictionary_cefr_assessments,
  delivery_version bigint NOT NULL,
  adopted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (word_id,user_id) REFERENCES public.words(word_id,user_id) ON DELETE CASCADE,
  FOREIGN KEY (entry_id,revision_id) REFERENCES public.dictionary_revisions(entry_id,revision_id)
);
ALTER TABLE private.dictionary_legacy_adoptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.dictionary_legacy_adoptions FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX dictionary_legacy_delivery ON private.dictionary_legacy_adoptions(user_id,delivery_version);

-- Preserve previously screened CEFR reuse for the original, unedited pin.
-- An owner edit, different head, changed input or competing sense ends reuse.
CREATE OR REPLACE VIEW private.legacy_cefr_candidates AS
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
  AND ((w.dictionary_entry_id IS NULL AND w.dictionary_revision_id IS NULL
    AND NOT EXISTS (SELECT FROM public.word_content_state st WHERE st.word_id=w.word_id))
    OR (w.dictionary_entry_id=e.entry_id AND w.dictionary_revision_id=r.revision_id
      AND EXISTS (
        SELECT FROM private.dictionary_legacy_adoptions m
        JOIN public.word_content_state st USING(user_id,word_id)
        WHERE m.user_id=w.user_id AND m.word_id=w.word_id AND m.mode='legacy'
          AND m.revision_id=r.revision_id AND m.previous_shared_assessment=a.assessment_id
          AND st.content_version=1 AND st.fallback_content IS NULL
          AND NOT st.overrides ?| ARRAY['dutch_lemma','dutch_original','part_of_speech','article',
            'expression_type','translations','examples']
          AND m.override_hash=extensions.digest(convert_to(st.overrides::text,'UTF8'),'sha256')
      )))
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

-- The normal words timestamp updates personal metadata. Also invalidate the
-- effective card on the owner-only feed if a client already passed that timestamp.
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
      UNION ALL
      SELECT user_id,word_id,delivery_version FROM private.dictionary_legacy_adoptions
    ) j JOIN public.words w USING(user_id,word_id)
    WHERE j.user_id=auth.uid() AND w.deleted_at IS NULL
      AND j.delivery_version>p_after::bigint AND j.delivery_version<=(page->>'next_cursor')::bigint;
  RETURN page||jsonb_build_object('word_ids',coalesce(ids,'[]'::jsonb));
END;
$$;
COMMIT;
