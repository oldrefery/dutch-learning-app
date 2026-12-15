-- Operator only. Include inside a fresh REPEATABLE READ transaction.
-- Populate pg_temp.excluded_words for previously managed exceptions first.
-- Preview and apply in separate transactions using the same cutoff and shard.
CREATE TEMP TABLE excluded_words(word_id uuid PRIMARY KEY) ON COMMIT DROP;

-- Opt in to a specific expansion by supplying its independently checked hashes.
-- With an empty list the original reviewed-source policy remains unchanged.
CREATE TEMP TABLE expansion_scope(content_hash text PRIMARY KEY) ON COMMIT DROP;

CREATE FUNCTION pg_temp.adopt_legacy_cards(
  cutoff timestamptz, shard integer, shards integer, expected text DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  fingerprint text; tally integer; locked integer; summary jsonb; sequence_id bigint;
  operation uuid:=gen_random_uuid(); progress_before tid[]; events_before tid[];
BEGIN
  IF current_setting('transaction_isolation') NOT IN ('repeatable read','serializable')
    OR cutoff IS NULL OR cutoff>now() OR shards IS NULL OR shards NOT BETWEEN 1 AND 256
    OR shard IS NULL OR shard NOT BETWEEN 0 AND shards-1 THEN
    RAISE EXCEPTION 'Invalid transaction or scope';
  END IF;
  IF expected IS NOT NULL THEN
    PERFORM 1 FROM private.dictionary_content_runtime WHERE singleton AND reads_enabled
      AND operations_enabled AND following_reads_enabled AND legacy_guard_enabled FOR SHARE NOWAIT;
    IF NOT FOUND THEN RAISE EXCEPTION 'Content protocol unavailable'; END IF;
    PERFORM 1 FROM private.dictionary_cefr_batch_settings WHERE singleton FOR UPDATE NOWAIT;
    IF EXISTS (SELECT FROM private.dictionary_cefr_batches WHERE finished_at IS NULL)
      THEN RAISE EXCEPTION 'Wait for CEFR settlement'; END IF;
  END IF;

  -- Resolve ambiguity before considering grade, source trust or availability.
  CREATE TEMP TABLE adoption_plan ON COMMIT DROP AS
  WITH plain AS MATERIALIZED (
    SELECT w.word_id,w.user_id,w.collection_id,st.content_version AS initial_version,private.legacy_word_content(w) AS original,
      to_jsonb(w)-ARRAY['updated_at','dictionary_entry_id','dictionary_revision_id','dictionary_content_mode'] AS saved
    FROM public.words w
    JOIN public.collections col ON col.collection_id=w.collection_id AND col.user_id=w.user_id
    LEFT JOIN public.word_content_state st ON st.word_id=w.word_id
    WHERE w.deleted_at IS NULL AND w.created_at<cutoff AND w.dictionary_content_mode='legacy'
      AND w.dictionary_entry_id IS NULL AND w.dictionary_revision_id IS NULL
      AND get_byte(uuid_send(w.word_id),0)%shards=shard
      AND NOT EXISTS (SELECT FROM pg_temp.excluded_words x WHERE x.word_id=w.word_id)
      AND (st.word_id IS NULL OR (EXISTS (SELECT FROM pg_temp.expansion_scope)
        AND st.user_id=w.user_id AND st.content_version=1 AND st.overrides='{}'::jsonb
        AND st.fallback_content=private.legacy_word_content(w)))
      AND NOT EXISTS (SELECT FROM private.word_content_receipts p WHERE p.word_id=w.word_id)
      AND NOT EXISTS (SELECT FROM private.dictionary_legacy_adoptions m WHERE m.word_id=w.word_id)
      AND NOT EXISTS (SELECT FROM private.word_cefr_jobs j WHERE j.word_id=w.word_id AND j.state IN ('reviewed','pending'))
  ), pairs AS MATERIALIZED (
    SELECT p.*,e.entry_id,r.revision_id,r.content AS target,
      count(*) OVER (PARTITION BY p.word_id) AS choices
    FROM plain p
    JOIN public.dictionary_entries e ON e.language_code='nl' AND e.state='published'
      AND lower(btrim(e.lemma))=lower(btrim(p.original->>'dutch_lemma'))
      AND e.part_of_speech IS NOT DISTINCT FROM p.original->>'part_of_speech'
      AND e.article IS NOT DISTINCT FROM p.original->>'article'
    JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id
    JOIN public.dictionary_revisions r ON r.entry_id=e.entry_id AND r.revision_id=h.revision_id
    WHERE r.review_status='published' AND r.content#>>'{translations,en,0}'=p.original#>>'{translations,en,0}'
      AND r.content#>>'{translations,ru,0}'=p.original#>>'{translations,ru,0}'
  ), matches AS MATERIALIZED (
    SELECT p.*,l.assessment_id,
      CASE WHEN l.assessment_id IS NOT NULL AND (original=target OR
        (original-'register'=target-'register' AND original->'register'='null'::jsonb
          AND target->>'register'='neutral')) THEN 'follow' ELSE 'legacy' END AS mode
    FROM pairs p LEFT JOIN private.live_legacy_cefr l USING(user_id,word_id,revision_id)
    WHERE choices=1 AND private.valid_dictionary_content(original) IS TRUE
      AND octet_length(target::text)<=8192
      AND NOT EXISTS (SELECT FROM unnest(ARRAY['dutch_lemma','part_of_speech','article','expression_type',
        'is_expression','is_reflexive','is_separable','preposition','root_verb','prefix_part','is_irregular']) k
        WHERE original->k IS DISTINCT FROM target->k)
      AND NOT EXISTS (SELECT FROM public.words other WHERE other.user_id=p.user_id AND other.deleted_at IS NULL
        AND other.dictionary_entry_id=p.entry_id)
      AND EXISTS (SELECT FROM private.dictionary_content_changes q WHERE q.entry_id=p.entry_id
        AND q.revision_id=p.revision_id AND q.change_kind='revision-head')
      AND (
        (original->'translations'=target->'translations' AND original->'examples'=target->'examples'
          AND jsonb_array_length(original->'examples')>0)
        OR (((original->'translations') @> (target->'translations') OR (target->'translations') @> (original->'translations'))
          AND (SELECT count(DISTINCT example->>'nl') FROM jsonb_array_elements(original->'examples') example
            WHERE target->'examples' @> jsonb_build_array(example))>=2)
      )
  ), checked AS MATERIALIZED (
    SELECT m.*,CASE WHEN mode='follow' THEN '{}'::jsonb ELSE coalesce((
      SELECT jsonb_object_agg(k,jsonb_build_object('op','set','value',original->k))
      FROM jsonb_object_keys(original) k WHERE target->k IS DISTINCT FROM original->k
    ),'{}'::jsonb) END AS patch
    FROM matches m WHERE (
      (NOT EXISTS (SELECT FROM pg_temp.expansion_scope) AND private.dictionary_cefr_revision_eligible_v1(m.revision_id))
      OR (m.mode='legacy' AND m.assessment_id IS NULL AND EXISTS (
        SELECT FROM private.dictionary_cache_publications cp
        JOIN pg_temp.expansion_scope x USING(content_hash)
        JOIN public.dictionary_revisions r USING(source_id,entry_id,revision_id)
        JOIN private.dictionary_sources s USING(source_id)
        WHERE cp.entry_id=m.entry_id AND cp.revision_id=m.revision_id AND s.review_state='machine_validated'
          AND cp.content_hash=r.content_sha256 AND cp.content_hash=private.dictionary_canonical_sha256(m.target)
          AND r.cefr_input_sha256=private.dictionary_cefr_content_sha256(m.target)))
    )
      AND (SELECT NOT b.disjoint_examples FROM private.word_cefr_basis_v1(m.user_id,m.word_id) b)
  )
  SELECT c.* FROM checked c
    WHERE NOT EXISTS (SELECT FROM checked same_owner WHERE same_owner.user_id=c.user_id
      AND same_owner.entry_id=c.entry_id AND same_owner.word_id<>c.word_id)
      AND private.valid_dictionary_command_overrides(patch) IS TRUE
      AND (EXISTS (SELECT FROM pg_temp.expansion_scope) OR assessment_id IS NOT NULL OR patch-ARRAY['image_url','tts_url']<>'{}'::jsonb);

  SELECT count(*), encode(extensions.digest(convert_to(coalesce(string_agg(
    encode(extensions.digest(convert_to(to_jsonb(p)::text,'UTF8'),'sha256'),'hex'),
    '' ORDER BY word_id),''),'UTF8'),'sha256'),'hex'),
    jsonb_build_object('cards',count(*),'following',count(*) FILTER(WHERE mode='follow'),
      'initial_snapshots',count(initial_version),'pinned',count(*) FILTER(WHERE mode='legacy'),'retained_shared_levels',count(assessment_id),
      'media_overrides',count(*) FILTER(WHERE patch ?| ARRAY['image_url','tts_url']))
  INTO tally,fingerprint,summary FROM pg_temp.adoption_plan p;
  IF expected IS NULL THEN RETURN summary||jsonb_build_object('plan',fingerprint); END IF;
  IF expected<>fingerprint OR tally NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'Stale or unbounded plan'; END IF;

  -- Lock the parent rows, placement and published dependencies before changing references.
  PERFORM 1 FROM pg_temp.adoption_plan p
    JOIN public.words w USING(user_id,word_id)
    JOIN public.collections col ON col.collection_id=w.collection_id AND col.user_id=w.user_id
    JOIN public.dictionary_entries e ON e.entry_id=p.entry_id
    JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id AND h.revision_id=p.revision_id
    JOIN public.dictionary_revisions r ON r.entry_id=e.entry_id AND r.revision_id=h.revision_id
    JOIN private.dictionary_sources s ON s.source_id=r.source_id
    ORDER BY w.word_id FOR UPDATE OF w NOWAIT FOR SHARE OF col,e,h,r,s NOWAIT;
  GET DIAGNOSTICS locked=ROW_COUNT;
  IF locked<>tally THEN RAISE EXCEPTION 'Missing adoption dependencies'; END IF;
  SELECT array_agg(ctid ORDER BY ctid) INTO progress_before FROM public.user_progress;
  SELECT array_agg(ctid ORDER BY ctid) INTO events_before FROM public.review_events;

  UPDATE private.dictionary_delivery_cursor SET committed_version=committed_version+1
    WHERE singleton RETURNING committed_version INTO STRICT sequence_id;
  INSERT INTO private.dictionary_legacy_adoptions(word_id,user_id,batch_id,entry_id,revision_id,
    mode,original_hash,override_hash,previous_shared_assessment,delivery_version)
    SELECT word_id,user_id,operation,entry_id,revision_id,mode,
      extensions.digest(convert_to(original::text,'UTF8'),'sha256'),
      extensions.digest(convert_to(patch::text,'UTF8'),'sha256'),assessment_id,sequence_id
    FROM pg_temp.adoption_plan;
  UPDATE public.word_content_state st SET content_version=2,fallback_content=NULL,overrides=p.patch
    FROM pg_temp.adoption_plan p WHERE st.word_id=p.word_id AND st.user_id=p.user_id AND p.initial_version=1
      AND st.content_version=1 AND st.fallback_content=p.original AND st.overrides='{}'::jsonb;
  UPDATE public.words w SET dictionary_entry_id=p.entry_id,dictionary_revision_id=p.revision_id,
    dictionary_content_mode=p.mode FROM pg_temp.adoption_plan p
    WHERE w.word_id=p.word_id AND w.user_id=p.user_id AND w.dictionary_entry_id IS NULL AND w.deleted_at IS NULL;
  INSERT INTO public.word_content_state(word_id,user_id,content_version,overrides)
    SELECT word_id,user_id,1,patch FROM pg_temp.adoption_plan WHERE initial_version IS NULL;

  -- Check every saved field, including media, ownership, collection, SRS and timestamps.
  -- Only an unspecified register may resolve to the neutral default on a following card.
  SET CONSTRAINTS ALL IMMEDIATE;
  IF (SELECT count(*) FROM pg_temp.adoption_plan p
      JOIN public.words w USING(user_id,word_id)
      JOIN public.word_content_state st USING(user_id,word_id)
      JOIN public.dictionary_revisions r ON r.entry_id=w.dictionary_entry_id AND r.revision_id=w.dictionary_revision_id
      WHERE w.dictionary_entry_id=p.entry_id AND w.dictionary_revision_id=p.revision_id
        AND w.dictionary_content_mode=p.mode AND st.content_version=coalesce(p.initial_version,0)+1 AND st.overrides=p.patch
        AND st.fallback_content IS NULL
        AND (NOT EXISTS (SELECT FROM pg_temp.expansion_scope) OR EXISTS (
          SELECT FROM private.cefr_card_sources i WHERE i.user_id=p.user_id AND i.word_id=p.word_id
            AND i.content=p.original))
        AND to_jsonb(w)-ARRAY['updated_at','dictionary_entry_id','dictionary_revision_id','dictionary_content_mode']=p.saved
        AND private.resolve_word_effective_content(w,st,r)=CASE WHEN p.mode='follow' THEN p.target ELSE p.original END
        AND (p.assessment_id IS NULL OR p.mode='follow' OR EXISTS (
          SELECT FROM private.live_legacy_cefr c WHERE c.word_id=w.word_id AND c.assessment_id=p.assessment_id))
    )<>tally OR (SELECT array_agg(ctid ORDER BY ctid) FROM public.user_progress) IS DISTINCT FROM progress_before
      OR (SELECT array_agg(ctid ORDER BY ctid) FROM public.review_events) IS DISTINCT FROM events_before THEN
    RAISE EXCEPTION 'Adoption preservation check failed';
  END IF;
  RETURN summary||jsonb_build_object('verified',true);
END;
$$;
