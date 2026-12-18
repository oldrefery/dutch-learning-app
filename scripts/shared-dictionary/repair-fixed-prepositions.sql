-- One-off operator repair after 20261218182000. No arbitrary request data,
-- no pin moves and no overwrites of personal overrides. Rehearse with ROLLBACK.
BEGIN ISOLATION LEVEL REPEATABLE READ;
SET LOCAL lock_timeout='3s';
SET LOCAL statement_timeout='30s';
DO $repair$
DECLARE
  old public.dictionary_revisions;
  prior public.dictionary_cefr_assessments;
  sid uuid := gen_random_uuid();
  rid uuid := gen_random_uuid();
  aid uuid := gen_random_uuid();
  corrected jsonb;
  digest text;
  ce_input text;
  n integer;
  before_reviews tid[];
  before_progress tid[];
  before_packs tid[];
  evidence jsonb := jsonb_build_object(
    'method','fixed-complement-v1','lemma','zich kenmerken','preposition','door',
    'example_reference','https://anw.ivdnt.org/article/algemeen',
    'checks','reflexive verb, unchanged sense, every example, unchanged other fields');
BEGIN
  PERFORM 1 FROM private.dictionary_content_runtime WHERE singleton AND reads_enabled
    AND operations_enabled AND legacy_guard_enabled AND following_reads_enabled FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'missing-dictionary-runtime'; END IF;
  SELECT r.* INTO STRICT old FROM public.dictionary_entries e
    JOIN public.dictionary_entry_heads h USING(entry_id)
    JOIN public.dictionary_revisions r USING(entry_id,revision_id)
    WHERE e.state='published' AND e.lemma='zich kenmerken' AND e.language_code='nl'
    AND r.content_sha256='77563cf70041bec24a824215efbabed6e1fe796697080befc4d738a3bf0a6035'
    AND r.content_sha256=private.dictionary_canonical_sha256(r.content)
    AND r.content->'preposition'='null' AND r.content->>'part_of_speech'='verb'
    AND r.content->'is_reflexive'='true' AND jsonb_array_length(r.content->'examples')=5
    AND NOT EXISTS (SELECT FROM jsonb_array_elements(r.content->'examples') ex
      WHERE (ex->>'nl' ~* '\mdoor\M') IS NOT TRUE)
    FOR UPDATE OF e,h NOWAIT;
  IF EXISTS (SELECT FROM private.dictionary_analysis_leases WHERE entry_id=old.entry_id)
    OR EXISTS (SELECT FROM private.dictionary_illustration_versions WHERE entry_id=old.entry_id)
    OR EXISTS (SELECT FROM public.word_analysis_cache WHERE dictionary_entry_id=old.entry_id)
  THEN RAISE EXCEPTION 'new-dependency'; END IF;
  SELECT a.* INTO STRICT prior FROM public.dictionary_cefr_heads h
    JOIN public.dictionary_cefr_assessments a USING(assessment_id,entry_id,input_sha256)
    WHERE h.entry_id=old.entry_id AND h.input_sha256=old.cefr_input_sha256
      AND a.status='estimated' AND NOT a.locked AND a.cefr_level='B2' FOR SHARE OF h NOWAIT;

  PERFORM 1 FROM public.words w JOIN public.word_content_state s USING(word_id,user_id)
    WHERE w.deleted_at IS NULL AND (w.dictionary_entry_id=old.entry_id OR w.dutch_lemma='zich ontfermen')
    ORDER BY w.word_id FOR UPDATE OF w,s NOWAIT;
  CREATE TEMP TABLE protected_words ON COMMIT DROP AS
    SELECT w.word_id, w.user_id, w.dictionary_content_mode AS mode,
      to_jsonb(w) saved, to_jsonb(s) saved_state,
      private.resolve_word_effective_content(w,s,r) effective
    FROM public.words w JOIN public.word_content_state s USING(word_id,user_id)
    LEFT JOIN public.dictionary_revisions r ON r.revision_id=w.dictionary_revision_id
    WHERE w.deleted_at IS NULL AND s.overrides='{}' AND (
      (w.dictionary_entry_id=old.entry_id AND w.dictionary_content_mode='follow') OR
      (w.dutch_lemma='zich ontfermen' AND w.part_of_speech='verb' AND w.is_reflexive
        AND w.dictionary_content_mode='legacy' AND w.dictionary_entry_id IS NULL
        AND w.preposition IS NULL AND s.fallback_content=private.legacy_word_content(w)
        AND cardinality(w.examples)=4 AND NOT EXISTS (SELECT FROM unnest(w.examples) e
          WHERE (e->>'nl' ~* '\mover\M') IS NOT TRUE)));
  IF (SELECT count(*) FROM protected_words WHERE mode='legacy')<>1
    OR (SELECT count(*) FROM protected_words WHERE mode='follow' AND effective=old.content)<>2
    OR (SELECT count(*) FROM public.words WHERE dictionary_entry_id=old.entry_id AND dictionary_content_mode='follow' AND deleted_at IS NULL)<>2
  THEN RAISE EXCEPTION 'unexpected-card-scope'; END IF;
  SELECT array_agg(ctid ORDER BY ctid) INTO before_reviews FROM public.review_events;
  SELECT array_agg(ctid ORDER BY ctid) INTO before_progress FROM public.user_progress;
  SELECT array_agg(ctid ORDER BY ctid) INTO before_packs FROM private.official_dictionary_mappings;

  -- Unlinked cards use the existing trigger to advance the fallback revision.
  UPDATE public.words w SET preposition='over' FROM protected_words z
    WHERE w.word_id=z.word_id AND w.user_id=z.user_id AND z.mode='legacy';
  IF NOT FOUND THEN RAISE EXCEPTION 'missing-legacy'; END IF;
  UPDATE public.word_analysis_cache SET preposition=CASE dutch_lemma
    WHEN 'zich ontfermen' THEN 'over' ELSE 'door' END
    WHERE (dutch_lemma,cache_version) IN (('zich ontfermen',3),('zich kenmerken',1))
      AND is_reflexive AND part_of_speech='verb' AND preposition IS NULL
      AND dictionary_entry_id IS NULL AND dictionary_revision_id IS NULL;
  GET DIAGNOSTICS n=ROW_COUNT;
  IF n<>2 THEN RAISE EXCEPTION 'unexpected-cache-scope'; END IF;

  -- Immutable successor. Keep the pack and its original revision intact.
  corrected:=jsonb_set(old.content,'{preposition}','"door"');
  digest:=private.dictionary_canonical_sha256(corrected);
  ce_input:=private.dictionary_cefr_content_sha256(corrected);
  INSERT INTO private.dictionary_cache_publications(source_id,entry_id,revision_id,content_hash,cache_version,previous_revision_id)
    VALUES(sid,old.entry_id,rid,digest,1,old.revision_id);
  INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state,license_metadata)
    VALUES(sid,'provider','validated-cache:'||sid::text,'machine_validated',
    jsonb_build_object('origin','Woordenaar lexical correction','validator','fixed-complement-v1',
      'evaluation_sha256',private.dictionary_canonical_sha256(evidence),'evidence',evidence,
      'content_sha256',digest,'previous_content_sha256',old.content_sha256));
  INSERT INTO public.dictionary_revisions(revision_id,entry_id,revision_no,schema_version,content,content_sha256,
    cefr_input_sha256,source_id,review_status,reviewed_at,published_at)
    VALUES(rid,old.entry_id,old.revision_no+1,1,corrected,digest,ce_input,sid,'published',NULL,clock_timestamp());
  UPDATE public.dictionary_entry_heads SET revision_id=rid
    WHERE entry_id=old.entry_id AND revision_id=old.revision_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'head-moved'; END IF;
  -- Carry the prior estimate forward only for this identical lemma, sense,
  -- translation and example set. Do not claim a new model assessment.
  IF corrected - 'preposition' IS DISTINCT FROM old.content - 'preposition'
    THEN RAISE EXCEPTION 'unexpected-content-delta'; END IF;
  INSERT INTO public.dictionary_cefr_assessments(assessment_id,entry_id,input_sha256,cefr_level,status,
    confidence,method,method_version,source_id,assessed_at)
    VALUES(aid,old.entry_id,ce_input,prior.cefr_level,prior.status,prior.confidence,
      'carry-forward-preposition-v1',prior.assessment_id::text,prior.source_id,prior.assessed_at);
  INSERT INTO public.dictionary_cefr_heads(entry_id,input_sha256,assessment_id) VALUES(old.entry_id,ce_input,aid);
  SET CONSTRAINTS ALL IMMEDIATE;
  IF EXISTS (SELECT FROM protected_words z LEFT JOIN public.words w USING(word_id,user_id)
    LEFT JOIN public.word_content_state s USING(word_id,user_id)
    LEFT JOIN public.dictionary_revisions r ON r.revision_id=w.dictionary_revision_id
    WHERE w.word_id IS NULL OR s.word_id IS NULL OR
      (z.mode='follow' AND (to_jsonb(w)<>z.saved OR to_jsonb(s)<>z.saved_state)) OR
      (z.mode='legacy' AND (
        to_jsonb(w)-'updated_at' IS DISTINCT FROM jsonb_set(z.saved,'{preposition}','"over"')-'updated_at'
        OR to_jsonb(s)-ARRAY['updated_at','content_version'] IS DISTINCT FROM
          jsonb_set(z.saved_state,'{fallback_content,preposition}','"over"')-ARRAY['updated_at','content_version']
        OR s.content_version<>(z.saved_state->>'content_version')::bigint+1))
      OR private.resolve_word_effective_content(w,s,r) IS DISTINCT FROM
        jsonb_set(z.effective,'{preposition}',to_jsonb(CASE z.mode WHEN 'legacy' THEN 'over' ELSE 'door' END)))
    OR before_reviews IS DISTINCT FROM (SELECT array_agg(ctid ORDER BY ctid) FROM public.review_events)
    OR before_progress IS DISTINCT FROM (SELECT array_agg(ctid ORDER BY ctid) FROM public.user_progress)
    OR before_packs IS DISTINCT FROM (SELECT array_agg(ctid ORDER BY ctid) FROM private.official_dictionary_mappings)
    OR NOT EXISTS(SELECT FROM public.readable_dictionary_content WHERE revision_id=rid AND cefr_level='B2')
  THEN RAISE EXCEPTION 'preservation-check-failed'; END IF;
END;
$repair$;
SELECT mode,count(*) AS corrected FROM protected_words GROUP BY mode;
COMMIT;
