-- Use live queues. A save never calls the provider or mutates a learning record.
-- Only service-role batch reservations persist jobs, without a second copy of text.
BEGIN;

ALTER TABLE private.dictionary_cefr_batch_settings ADD COLUMN card_method_sha256 text
  CHECK (card_method_sha256 ~ '^[0-9a-f]{64}$');
ALTER TABLE private.word_cefr_jobs ADD COLUMN delivery_version bigint;
CREATE INDEX word_cefr_delivery ON private.word_cefr_jobs(user_id,delivery_version)
  WHERE delivery_version IS NOT NULL;

-- The random transport key survives erasure of a word. Receipts and counts
-- remain reconcilable without an owner, a card identifier or content.
CREATE TABLE private.word_cefr_batch_items (
  batch_id uuid REFERENCES private.dictionary_cefr_batches(batch_id) NOT NULL,
  request_id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  job_id uuid REFERENCES private.word_cefr_jobs(job_id) ON DELETE SET NULL,
  outcome text CHECK (outcome IN ('estimated','unknown','failed','obsolete')),
  UNIQUE(batch_id,job_id)
);
ALTER TABLE private.word_cefr_batch_items ENABLE ROW LEVEL SECURITY;
CREATE INDEX word_cefr_attempts ON private.word_cefr_batch_items(job_id);
REVOKE ALL ON private.word_cefr_batch_items FROM PUBLIC,anon,authenticated,service_role;

-- A private result advances the same serialized snapshot clock as a shared
-- publication, without placing user IDs or personal changes in the public feed.
CREATE FUNCTION private.word_cefr_clock_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF NEW.state IN ('estimated','reviewed') OR
     (TG_OP='UPDATE' AND OLD.state IN ('estimated','reviewed')) THEN
    UPDATE private.dictionary_delivery_cursor SET committed_version=committed_version+1
      WHERE singleton RETURNING committed_version INTO STRICT NEW.delivery_version;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.word_cefr_clock_v1() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER word_cefr_clock BEFORE INSERT OR UPDATE OF state,level,confidence
  ON private.word_cefr_jobs FOR EACH ROW EXECUTE FUNCTION private.word_cefr_clock_v1();

-- Identity of the actual non-media content. Keep v1 for legacy jobs. Scope
-- other snapshots to the adopted meaning as well as the owner and word.
CREATE FUNCTION private.card_cefr_digest_v1(u uuid,w uuid,content jsonb)
RETURNS text LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT encode(extensions.digest(convert_to(private.dictionary_canonical_json(
    jsonb_build_object('version',1,'user',u,'word',w,'content',
      content - ARRAY['image_url','tts_url'])),'UTF8'),'sha256'),'hex');
$$;
REVOKE ALL ON FUNCTION private.card_cefr_digest_v1(uuid,uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Unlinked cards, private edits, pinned older revisions and cards for which
-- publication is unavailable use an owner-only result. A normal linked card
-- simply follows the dictionary assessment for its revision.
CREATE VIEW private.cefr_card_inputs AS
SELECT w.user_id,w.word_id,w.created_at,w.dictionary_entry_id,
  CASE WHEN w.dictionary_content_mode='follow' THEN r.content
    ELSE private.resolve_word_effective_content(w,s,r) END AS content
FROM public.words w
LEFT JOIN public.word_content_state s USING(user_id,word_id)
LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=w.dictionary_entry_id
LEFT JOIN public.dictionary_revisions r ON r.entry_id=w.dictionary_entry_id
  AND r.revision_id=CASE WHEN w.dictionary_content_mode='follow' THEN h.revision_id ELSE w.dictionary_revision_id END
LEFT JOIN private.dictionary_sources src ON src.source_id=r.source_id
WHERE w.deleted_at IS NULL AND (w.dictionary_entry_id IS NULL
  OR coalesce(s.overrides - ARRAY['image_url','tts_url'],'{}'::jsonb)<>'{}'::jsonb
  OR ((r.revision_id IS DISTINCT FROM h.revision_id OR r.review_status<>'published'
      OR src.review_state IS DISTINCT FROM 'approved' OR src.approved_content_sha256 IS DISTINCT FROM r.content_sha256
      OR r.schema_version<>1 OR octet_length(r.content::text)>8192)
    AND NOT EXISTS (SELECT FROM public.dictionary_cefr_heads ch
      JOIN public.dictionary_cefr_assessments a USING(assessment_id)
      WHERE ch.entry_id=r.entry_id AND ch.input_sha256=r.cefr_input_sha256 AND a.status<>'unknown')));
REVOKE ALL ON private.cefr_card_inputs FROM PUBLIC,anon,authenticated,service_role;

-- Never send examples, user notes, original free text, URLs or IDs. If several
-- possible glosses remain, keep both lists for the agreement guard. Do not
-- manufacture a sense by pairing list positions.
CREATE FUNCTION private.cefr_card_meaning_v1(c jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path='' AS $$
DECLARE lang text; items jsonb; translations jsonb:='{}'; n integer:=0;
BEGIN
  IF NOT coalesce(jsonb_typeof(c->'dutch_lemma')='string'
    AND c->>'dutch_lemma' ~ '^[a-zA-ZÀ-öø-ÿĲĳ ,()''’!-]{1,160}[?]?$'
    AND c->>'dutch_lemma' ~ '[a-zA-ZÀ-öø-ÿĲĳ]'
    AND jsonb_typeof(c->'part_of_speech')='string'
    AND c->>'part_of_speech' ~ '^[a-zA-Z][a-zA-Z _-]{0,39}$'
    AND jsonb_typeof(c->'translations')='object',false) THEN RETURN NULL; END IF;
  FOREACH lang IN ARRAY ARRAY['en','ru'] LOOP
    items:=coalesce(c->'translations'->lang,'[]');
    IF jsonb_typeof(items)<>'array' THEN RETURN NULL; END IF;
    IF jsonb_array_length(items)>4 OR EXISTS (SELECT FROM jsonb_array_elements(items) i
        WHERE jsonb_typeof(i)<>'string' OR i#>>'{}' !~ '[a-zA-ZÀ-öø-ÿа-яёА-ЯЁ]'
          OR i#>>'{}' !~ '^[a-zA-ZÀ-öø-ÿа-яёА-ЯЁ ,()''’!?-]{1,100}$') THEN RETURN NULL; END IF;
    translations:=translations||jsonb_build_object(lang,items);
    n:=n+jsonb_array_length(items);
  END LOOP;
  IF n=0 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('lemma',c->>'dutch_lemma','part_of_speech',c->>'part_of_speech',
    'article',CASE WHEN c->>'article' IN ('de','het') THEN c->>'article' END,
    'translations',translations);
END;
$$;
REVOKE ALL ON FUNCTION private.cefr_card_meaning_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

-- Limit expensive checks to candidates. A second attempt is allowed only for
-- a provider failure. Newest and oldest inputs both get reserved places.
CREATE FUNCTION private.reserve_card_cefr_v1(batch uuid,method text,capacity integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; job uuid; transport uuid; payload jsonb; requests jsonb:='[]';
BEGIN
  IF capacity<=0 THEN RETURN requests; END IF;
  FOR item IN
    WITH waiting AS MATERIALIZED (
      SELECT i.user_id,i.word_id,i.created_at,j.job_id
      FROM private.cefr_card_inputs i
      LEFT JOIN private.word_cefr_jobs j ON j.word_id=i.word_id AND j.user_id=i.user_id
        AND j.state<>'obsolete' AND j.input_sha256=private.card_cefr_digest_v1(i.user_id,i.word_id,i.content)
      WHERE j.job_id IS NULL OR (j.state='pending' AND j.method_sha256=method AND j.pass='single'
        AND (SELECT count(*) FROM private.word_cefr_batch_items b WHERE b.job_id=j.job_id)<2)
    ), ordered AS (
      SELECT *,row_number() OVER (ORDER BY created_at DESC,word_id) AS fresh,
        row_number() OVER (ORDER BY created_at,word_id DESC) AS backlog FROM waiting
    )
    SELECT o.*,i.content,i.dictionary_entry_id FROM ordered o
    JOIN private.cefr_card_inputs i USING(user_id,word_id)
    ORDER BY least(o.fresh,o.backlog),o.fresh LIMIT capacity+25
  LOOP
    payload:=private.cefr_card_meaning_v1(item.content);
    IF item.dictionary_entry_id IS NULL AND EXISTS (
      SELECT FROM private.word_cefr_basis_v1(item.user_id,item.word_id) b WHERE b.disjoint_examples
    ) THEN payload:=NULL; END IF;
    job:=item.job_id;
    IF job IS NULL THEN
      INSERT INTO private.word_cefr_jobs(user_id,word_id,input_sha256,method_sha256,state,finished_at)
        VALUES(item.user_id,item.word_id,private.card_cefr_digest_v1(item.user_id,item.word_id,item.content),method,
          CASE WHEN payload IS NULL THEN 'needs_review' ELSE 'pending' END,
          CASE WHEN payload IS NULL THEN clock_timestamp() END)
        ON CONFLICT DO NOTHING RETURNING job_id INTO job;
    END IF;
    CONTINUE WHEN job IS NULL OR payload IS NULL;
    INSERT INTO private.word_cefr_batch_items(batch_id,job_id) VALUES(batch,job)
      RETURNING request_id INTO transport;
    requests:=requests||jsonb_build_array(jsonb_build_object('entry_id',transport,'meaning',payload));
    EXIT WHEN jsonb_array_length(requests)>=capacity;
  END LOOP;
  RETURN requests;
END;
$$;
REVOKE ALL ON FUNCTION private.reserve_card_cefr_v1(uuid,text,integer) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION public.next_dictionary_cefr_batch_v1()
RETURNS JSONB LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  settings private.dictionary_cefr_batch_settings%ROWTYPE;
  active private.dictionary_cefr_batches%ROWTYPE;
  new_batch UUID := gen_random_uuid();
  requests JSONB;
  personal JSONB := '[]';
  card_limit integer := 0;
BEGIN
  SELECT * INTO STRICT settings FROM private.dictionary_cefr_batch_settings FOR UPDATE;
  IF NOT settings.enabled OR NOT private.dictionary_cefr_batch_source_eligible(settings.source_id) THEN
    RETURN jsonb_build_object('action', 'disabled');
  END IF;

  SELECT * INTO active FROM private.dictionary_cefr_batches WHERE finished_at IS NULL;
  IF FOUND THEN
    RETURN jsonb_build_object('action', CASE WHEN active.provider_name IS NULL THEN 'awaiting_receipt' ELSE 'poll' END,
      'batch_id', active.batch_id, 'provider_name', active.provider_name, 'created_at', active.created_at,
      'entry_ids', (SELECT jsonb_agg(key ORDER BY key) FROM (
        SELECT entry_id AS key FROM private.dictionary_cefr_batch_items WHERE batch_id=active.batch_id
        UNION ALL SELECT request_id FROM private.word_cefr_batch_items WHERE batch_id=active.batch_id
      ) keys));
  END IF;

  -- Budget cardinality includes failed and uncertain dispatches.
  IF settings.remaining_batches = 0
    OR EXISTS (SELECT 1 FROM private.dictionary_cefr_batches WHERE created_at > now() - INTERVAL '1 hour')
    OR (SELECT count(*) FROM private.dictionary_cefr_batches WHERE created_at > now() - INTERVAL '24 hours') >= 8 THEN
    RETURN jsonb_build_object('action', 'idle');
  END IF;

  INSERT INTO private.dictionary_cefr_batches(batch_id, source_id) VALUES (new_batch, settings.source_id);
  -- Keep the one-shot allowlist strictly shared. Rolling batches split the
  -- same 25 places, hourly throttle and daily cap across both kinds of work.
  IF settings.pilot_entry_ids IS NULL AND settings.card_method_sha256 IS NOT NULL AND EXISTS (
    SELECT FROM private.dictionary_sources WHERE source_id=settings.source_id
      AND approved_content_sha256=settings.card_method_sha256
      AND license_metadata->'private_glosses'='true'::jsonb
  ) THEN card_limit:=12; END IF;
  WITH eligible AS MATERIALIZED (
  SELECT r.revision_id,r.entry_id,r.cefr_input_sha256,r.published_at
  FROM public.dictionary_entry_heads h
  JOIN public.dictionary_revisions r USING (entry_id, revision_id)
  JOIN public.dictionary_entries e USING (entry_id)
  LEFT JOIN public.dictionary_cefr_heads ch ON ch.entry_id = r.entry_id AND ch.input_sha256 = r.cefr_input_sha256
  LEFT JOIN public.dictionary_cefr_assessments a ON a.assessment_id = ch.assessment_id
  WHERE e.language_code = 'nl' AND r.review_status='published' AND e.state='published'
    AND coalesce(nullif(btrim(r.content#>>'{translations,en,0}'),''),
                 nullif(btrim(r.content#>>'{translations,ru,0}'),'')) IS NOT NULL
    AND (a.assessment_id IS NULL OR (a.status = 'unknown' AND NOT a.locked))
    AND (settings.pilot_entry_ids IS NULL OR r.entry_id = ANY(settings.pilot_entry_ids))
    AND octet_length(r.content::TEXT) <= 8192
    AND NOT EXISTS (
      SELECT 1 FROM private.dictionary_cefr_batch_items i
      WHERE i.entry_id = r.entry_id AND i.input_sha256 = r.cefr_input_sha256
      GROUP BY i.entry_id
      HAVING count(*) >= 2 OR bool_or(i.outcome IS DISTINCT FROM 'failed')
    )
  ), ranked AS (
    SELECT *,row_number() OVER (ORDER BY published_at DESC NULLS LAST,entry_id) AS fresh,
      row_number() OVER (ORDER BY published_at NULLS FIRST,entry_id DESC) AS backlog FROM eligible
  )
  INSERT INTO private.dictionary_cefr_batch_items(batch_id,revision_id,entry_id,input_sha256)
  SELECT new_batch,revision_id,entry_id,cefr_input_sha256
  FROM (SELECT * FROM ranked ORDER BY least(fresh,backlog),fresh OFFSET 0) candidates
  WHERE private.dictionary_cefr_revision_eligible_v1(revision_id)
  LIMIT 25-card_limit;

  SELECT jsonb_agg(jsonb_build_object('entry_id', i.entry_id, 'meaning', jsonb_build_object(
    'lemma', r.content->'dutch_lemma', 'original', r.content->'dutch_original',
    'part_of_speech', r.content->'part_of_speech', 'article', r.content->'article',
    'expression_type', r.content->'expression_type', 'translations', r.content->'translations',
    'examples', r.content->'examples')) ORDER BY i.entry_id)
  INTO requests FROM private.dictionary_cefr_batch_items i
  JOIN public.dictionary_revisions r USING (entry_id, revision_id)
  WHERE i.batch_id = new_batch;

  IF card_limit>0 THEN
    personal:=private.reserve_card_cefr_v1(new_batch,settings.card_method_sha256,
      25-coalesce(jsonb_array_length(requests),0));
    requests:=coalesce(requests,'[]')||personal;
  END IF;
  IF coalesce(jsonb_array_length(requests),0)=0 THEN
    DELETE FROM private.dictionary_cefr_batches WHERE batch_id = new_batch;
    RETURN jsonb_build_object('action', 'idle');
  END IF;
  IF settings.remaining_batches IS NOT NULL THEN
    UPDATE private.dictionary_cefr_batch_settings SET remaining_batches = remaining_batches - 1;
  END IF;
  RETURN jsonb_build_object('action', 'submit', 'batch_id', new_batch, 'requests', requests);
END;
$$;

-- Keep shared publication, head locks, provenance and idempotence in one place.
ALTER FUNCTION public.finish_dictionary_cefr_batch_v1(uuid,jsonb) SET SCHEMA private;
REVOKE ALL ON FUNCTION private.finish_dictionary_cefr_batch_v1(uuid,jsonb)
  FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.finish_dictionary_cefr_batch_v1(p_batch uuid,p_results jsonb)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE cfg private.dictionary_cefr_batch_settings%ROWTYPE; b private.dictionary_cefr_batches%ROWTYPE;
  it record; result jsonb; disposition text; current_hash text;
BEGIN
  SELECT * INTO STRICT cfg FROM private.dictionary_cefr_batch_settings FOR UPDATE;
  SELECT * INTO STRICT b FROM private.dictionary_cefr_batches WHERE batch_id=p_batch FOR UPDATE;
  IF b.finished_at IS NOT NULL THEN RETURN; END IF;
  -- Lock/publication order matches the shared writer. A later validation
  -- failure rolls back both sets of results and the receipt remains active.
  PERFORM private.finish_dictionary_cefr_batch_v1(p_batch,p_results-ARRAY(
    SELECT request_id::text FROM private.word_cefr_batch_items WHERE batch_id=p_batch));
  FOR it IN SELECT i.request_id,j.* FROM private.word_cefr_batch_items i
    LEFT JOIN private.word_cefr_jobs j USING(job_id)
    WHERE i.batch_id=p_batch ORDER BY j.word_id
  LOOP
    result:=p_results->it.request_id::text;
    disposition:=result->>'outcome';
    IF disposition IS NULL OR disposition NOT IN ('estimated','unknown','failed')
      OR (b.provider_name IS NULL AND disposition<>'failed') THEN
      RAISE EXCEPTION 'invalid private CEFR result'; END IF;
    IF disposition='estimated' AND NOT coalesce(result->>'level' IN ('A1','A2','B1','B2','C1','C2')
      AND jsonb_typeof(result->'confidence')='number'
      AND (result->>'confidence')::numeric BETWEEN 0.75 AND 1,false) THEN
      RAISE EXCEPTION 'invalid private CEFR estimate'; END IF;
    SELECT private.card_cefr_digest_v1(user_id,word_id,content) INTO current_hash
      FROM private.cefr_card_inputs WHERE user_id=it.user_id AND word_id=it.word_id;
    IF it.job_id IS NULL OR it.state<>'pending' OR it.input_sha256 IS DISTINCT FROM current_hash
      OR cfg.card_method_sha256 IS DISTINCT FROM it.method_sha256 OR NOT EXISTS (
        SELECT FROM private.dictionary_sources WHERE source_id=b.source_id AND approved_content_sha256=it.method_sha256
          AND license_metadata->'private_glosses'='true'::jsonb
      ) THEN disposition:='obsolete'; END IF;
    IF disposition<>'failed' OR (SELECT count(*) FROM private.word_cefr_batch_items WHERE job_id=it.job_id)>=2 THEN
      UPDATE private.word_cefr_jobs SET
        state=CASE disposition WHEN 'estimated' THEN 'estimated' WHEN 'obsolete' THEN 'obsolete' ELSE 'needs_review' END,
        level=CASE WHEN disposition='estimated' THEN result->>'level' END,
        confidence=CASE WHEN disposition='estimated' THEN (result->>'confidence')::numeric END,
        finished_at=clock_timestamp()
      WHERE job_id=it.job_id AND state='pending';
      IF NOT FOUND THEN disposition:='obsolete'; END IF;
    END IF;
    UPDATE private.word_cefr_batch_items SET outcome=disposition WHERE request_id=it.request_id;
  END LOOP;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_dictionary_cefr_batch_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.finish_dictionary_cefr_batch_v1(uuid,jsonb) TO service_role;

-- Resolve private grades in the same snapshot as the effective card.
CREATE OR REPLACE FUNCTION public.get_dictionary_effective_content_v2(p_word_ids UUID[] DEFAULT NULL)
RETURNS JSONB LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_cards JSONB;
  v_revisions JSONB;
  v_watermark BIGINT;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'not-found-or-not-owned' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM private.dictionary_content_runtime
    WHERE singleton AND reads_enabled AND following_reads_enabled) THEN
    RAISE EXCEPTION 'unsupported-protocol';
  END IF;
  IF p_word_ids IS NOT NULL AND CARDINALITY(p_word_ids) > 1000 THEN
    RAISE EXCEPTION 'too-many-word-ids';
  END IF;
  -- NULL supports the existing owner-only full review snapshot, with an explicit
  -- bound. Larger libraries use bounded ID batches instead of an unbounded RPC.
  IF p_word_ids IS NULL AND (SELECT COUNT(*) FROM public.words
    WHERE user_id = v_user_id AND deleted_at IS NULL) > 10000 THEN
    RAISE EXCEPTION 'too-many-word-ids';
  END IF;
  PERFORM private.require_following_dependencies(v_user_id, p_word_ids);
  SELECT committed_version INTO STRICT v_watermark
    FROM private.dictionary_delivery_cursor WHERE singleton;

  WITH owned_words AS (
    SELECT words.* FROM public.words AS words
    WHERE words.user_id = v_user_id AND words.deleted_at IS NULL
      AND (p_word_ids IS NULL OR words.word_id = ANY(p_word_ids))
  ), resolved AS (
    SELECT words.*, COALESCE(states.content_version, 0) AS content_version,
      states.fallback_content, COALESCE(states.overrides, '{}'::JSONB) AS overrides,
      revisions.revision_id AS applied_revision_id,
      private.resolve_word_effective_content(words, states, revisions) AS legacy_content,
      (SELECT MAX(changes.committed_version) FROM private.dictionary_content_changes AS changes
        WHERE changes.entry_id = heads.entry_id AND changes.change_kind = 'revision-head') AS head_sequence,
      assessments.cefr_level, assessments.status AS cefr_status, assessments.confidence AS cefr_confidence
    FROM owned_words AS words
    LEFT JOIN public.word_content_state AS states ON states.word_id = words.word_id
    LEFT JOIN public.dictionary_entry_heads AS heads ON heads.entry_id = words.dictionary_entry_id
    LEFT JOIN public.dictionary_revisions AS revisions
      ON revisions.entry_id = words.dictionary_entry_id
      AND revisions.revision_id = CASE WHEN words.dictionary_content_mode = 'follow'
        THEN heads.revision_id ELSE words.dictionary_revision_id END
    LEFT JOIN public.dictionary_cefr_heads AS cefr_heads
      ON cefr_heads.entry_id = revisions.entry_id AND cefr_heads.input_sha256 = revisions.cefr_input_sha256
    LEFT JOIN public.dictionary_cefr_assessments AS assessments
      ON assessments.entry_id = cefr_heads.entry_id
      AND assessments.input_sha256 = cefr_heads.input_sha256
      AND assessments.assessment_id = cefr_heads.assessment_id
  )
  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT(
    'word_id', word_id, 'mode', dictionary_content_mode,
    'content_version', content_version::TEXT,
    'reference', CASE WHEN dictionary_entry_id IS NULL THEN NULL ELSE
      JSONB_BUILD_OBJECT('entry_id', dictionary_entry_id, 'revision_id', applied_revision_id) END,
    'adopted_revision_id', dictionary_revision_id,
    'head_sequence', CASE WHEN dictionary_content_mode = 'follow' THEN head_sequence::TEXT ELSE NULL END,
    'legacy_content', CASE WHEN dictionary_content_mode = 'legacy' THEN legacy_content ELSE NULL END,
    'removed_fields', COALESCE((SELECT JSONB_AGG(key ORDER BY key) FROM JSONB_EACH(overrides)
      WHERE value->>'op' = 'remove'), '[]'::JSONB),
    'cefr', CASE WHEN cefr_status IN ('reviewed','estimated') AND NOT EXISTS (
      SELECT 1 FROM JSONB_OBJECT_KEYS(overrides) AS key WHERE key NOT IN ('image_url','tts_url'))
      THEN JSONB_BUILD_OBJECT('level',cefr_level,'status',cefr_status,'confidence',cefr_confidence)
      ELSE coalesce((
        SELECT jsonb_build_object('level',j.level,'status',j.state,'confidence',j.confidence)
        FROM private.word_cefr_jobs j
        WHERE j.user_id=v_user_id AND j.word_id=resolved.word_id AND j.state IN ('estimated','reviewed')
          AND j.input_sha256=private.card_cefr_digest_v1(v_user_id,resolved.word_id,resolved.legacy_content)
      ),jsonb_build_object('level',NULL,'status','unknown','confidence',NULL)) END
  ) ORDER BY word_id), '[]'::JSONB) INTO v_cards FROM resolved;

  SELECT COALESCE(JSONB_AGG(JSONB_BUILD_OBJECT(
    'revision_id', revisions.revision_id, 'entry_id', revisions.entry_id,
    'revision_no', revisions.revision_no, 'schema_version', revisions.schema_version,
    'content', revisions.content, 'content_sha256', revisions.content_sha256,
    'cefr_input_sha256', revisions.cefr_input_sha256, 'review_status', revisions.review_status
  ) ORDER BY revisions.revision_id), '[]'::JSONB) INTO v_revisions
  FROM public.dictionary_revisions AS revisions
  WHERE revisions.revision_id IN (SELECT (value#>>'{reference,revision_id}')::UUID
    FROM JSONB_ARRAY_ELEMENTS(v_cards) WHERE value->'reference' <> 'null'::JSONB);

  RETURN JSONB_BUILD_OBJECT('protocol_version', 2, 'watermark', v_watermark::TEXT,
    'cards', v_cards, 'revisions', v_revisions);
END;
$$;

-- Older clients retain their original strict v2 envelope. New clients opt in
-- and acknowledge the same cursor only after hydrating both sets of cards.
CREATE FUNCTION public.get_dictionary_content_changes_v2(p_after text,p_limit integer,p_include_word_cefr boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE page jsonb; ids jsonb;
BEGIN
  page:=public.get_dictionary_content_changes_v2(p_after,p_limit);
  IF p_include_word_cefr IS NOT TRUE THEN RETURN page; END IF;
  SELECT jsonb_agg(DISTINCT j.word_id) INTO ids
    FROM private.word_cefr_jobs j JOIN public.words w USING(user_id,word_id)
    WHERE j.user_id=auth.uid() AND w.deleted_at IS NULL
      AND j.delivery_version>p_after::bigint AND j.delivery_version<=(page->>'next_cursor')::bigint;
  RETURN page||jsonb_build_object('word_ids',coalesce(ids,'[]'::jsonb));
END;
$$;
REVOKE ALL ON FUNCTION public.get_dictionary_content_changes_v2(text,integer,boolean) FROM PUBLIC,anon,service_role;
GRANT EXECUTE ON FUNCTION public.get_dictionary_content_changes_v2(text,integer,boolean) TO authenticated;
COMMIT;
