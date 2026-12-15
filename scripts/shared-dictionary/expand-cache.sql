-- Operator only. Include within a REPEATABLE READ transaction. Supply a bounded
-- list of independently checked canonical hashes, never a query over user data.
CREATE FUNCTION pg_temp.publish_cache_expansion(accepted text[])
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  item record; n integer:=0; e uuid; r uuid; s uuid;
BEGIN
  IF current_setting('transaction_isolation') NOT IN ('repeatable read','serializable')
    OR accepted IS NULL OR cardinality(accepted) NOT BETWEEN 1 AND 100
    OR (SELECT count(DISTINCT h) FROM unnest(accepted) h WHERE h ~ '^[0-9a-f]{64}$')<>cardinality(accepted)
    THEN RAISE EXCEPTION 'Invalid expansion manifest'; END IF;
  PERFORM 1 FROM private.dictionary_content_runtime WHERE singleton AND reads_enabled
    AND operations_enabled AND following_reads_enabled AND legacy_guard_enabled FOR SHARE NOWAIT;
  IF NOT FOUND THEN RAISE EXCEPTION 'Content protocol unavailable'; END IF;
  CREATE TEMP TABLE cache_plan ON COMMIT DROP AS
    WITH candidates AS MATERIALIZED (
      SELECT c.cache_id,c.cache_version,private.cache_publication_content(c) AS data
      FROM public.word_analysis_cache c WHERE c.dictionary_entry_id IS NULL AND c.dictionary_revision_id IS NULL
        AND c.dutch_lemma ~ '^[[:alpha:] -]{2,52}$'
        AND NOT EXISTS (SELECT FROM public.dictionary_entries d WHERE d.language_code='nl'
          AND lower(btrim(d.lemma))=lower(btrim(c.dutch_lemma)))
    ), checked AS MATERIALIZED (
      SELECT *,private.dictionary_canonical_sha256(data) AS digest FROM candidates
      WHERE private.valid_dictionary_analysis_content(data)
        AND octet_length(data::text)<=8192 AND data::text !~* '(@|https?:|www[.]|[0-9]{5,}|[<>])'
        AND data->>'part_of_speech' IS NOT NULL AND data#>>'{translations,ru,0}' IS NOT NULL
        AND jsonb_array_length(data->'examples')>=2
        AND data->>'dutch_original'=data->>'dutch_lemma'
        AND NOT EXISTS (SELECT FROM unnest(ARRAY['analysis_notes','usage_notes','tts_url','image_url']) k
          WHERE data->k IS DISTINCT FROM 'null'::jsonb)
    ) SELECT * FROM checked WHERE digest=ANY(accepted);
  IF (SELECT count(DISTINCT digest) FROM pg_temp.cache_plan)<>cardinality(accepted)
    OR EXISTS (SELECT FROM pg_temp.cache_plan GROUP BY lower(btrim(data->>'dutch_lemma')) HAVING count(*)>1)
    THEN RAISE EXCEPTION 'Missing, changed or ambiguous expansion candidate'; END IF;
  -- Check for competing entries under a short writer lock. Serialize a race
  -- against an insert after snapshot creation through the delivery cursor.
  LOCK TABLE public.dictionary_entries IN SHARE ROW EXCLUSIVE MODE NOWAIT;
  FOR item IN SELECT p.* FROM pg_temp.cache_plan p JOIN public.word_analysis_cache c USING(cache_id)
    ORDER BY p.digest FOR SHARE OF c NOWAIT LOOP
    e:=gen_random_uuid(); r:=gen_random_uuid(); s:=gen_random_uuid();
    INSERT INTO public.dictionary_entries(entry_id,language_code,lemma,part_of_speech,article,sense_key)
      VALUES(e,'nl',item.data->>'dutch_lemma',item.data->>'part_of_speech',item.data->>'article','cache-v1:'||item.digest);
    INSERT INTO private.dictionary_cache_publications(source_id,entry_id,revision_id,content_hash,cache_version)
      VALUES(s,e,r,item.digest,item.cache_version);
    INSERT INTO private.dictionary_sources(source_id,source_kind,provenance_locator,review_state)
      VALUES(s,'provider','validated-cache:'||s::text,'machine_validated');
    INSERT INTO public.dictionary_revisions(revision_id,entry_id,revision_no,schema_version,content,content_sha256,
      cefr_input_sha256,source_id,review_status,reviewed_at,published_at)
      VALUES(r,e,1,1,item.data,item.digest,private.dictionary_cefr_content_sha256(item.data),s,'published',NULL,clock_timestamp());
    INSERT INTO public.dictionary_entry_heads(entry_id,revision_id) VALUES(e,r);
    UPDATE public.dictionary_entries SET state='published' WHERE entry_id=e;
    IF NOT EXISTS (SELECT FROM public.readable_dictionary_content WHERE entry_id=e AND revision_id=r AND content=item.data)
      OR NOT EXISTS (SELECT FROM private.dictionary_content_changes WHERE entry_id=e AND revision_id=r AND change_kind='revision-head')
      THEN RAISE EXCEPTION 'Expansion not visible'; END IF;
    n:=n+1;
  END LOOP;
  IF n<>cardinality(accepted) THEN RAISE EXCEPTION 'Incomplete expansion'; END IF;
  SET CONSTRAINTS ALL IMMEDIATE;
  RETURN n;
END;
$$;
