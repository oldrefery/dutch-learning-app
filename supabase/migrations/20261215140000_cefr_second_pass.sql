-- Opt-in, finite catch-up. Keep the existing scheduler, lock, billing and settlement.
BEGIN;
SET LOCAL lock_timeout='5s';
SELECT singleton FROM private.dictionary_cefr_batch_settings WHERE singleton FOR UPDATE;

CREATE TABLE private.cefr_recheck_run (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  source_id uuid NOT NULL REFERENCES private.dictionary_sources,
  method_sha256 text NOT NULL CHECK (method_sha256 ~ '^[0-9a-f]{64}$'),
  window_start timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at > window_start),
  max_items integer NOT NULL CHECK (max_items BETWEEN 1 AND 580),
  window_items integer NOT NULL CHECK (window_items BETWEEN 1 AND 6750),
  started_at timestamptz, ended_at timestamptz,
  paused boolean NOT NULL DEFAULT false
);

-- No corpus text, raw counts or personal data. Only a coarse signal from the local operator.
CREATE TABLE private.cefr_recheck_hints (
  lookup_key bytea PRIMARY KEY CHECK(octet_length(lookup_key)=32),
  band text NOT NULL CHECK (band IN ('A1','A2','B1','B2'))
);

CREATE TABLE private.cefr_rechecks (
  batch_id uuid NOT NULL REFERENCES private.dictionary_cefr_batches,
  request_id uuid NOT NULL,
  reason text NOT NULL CHECK (reason IN ('format','disjoint','private_unknown','shared_unknown')),
  low_confidence_hint text CHECK(low_confidence_hint IN ('A1','A2','B1','B2')),
  PRIMARY KEY(batch_id, request_id)
);
ALTER TABLE private.cefr_recheck_run ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.cefr_recheck_hints ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.cefr_rechecks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.cefr_recheck_run, private.cefr_recheck_hints, private.cefr_rechecks
  FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.word_cefr_jobs DROP CONSTRAINT word_cefr_jobs_pass_check,
  ADD CONSTRAINT word_cefr_jobs_pass_check CHECK (pass IN ('single','consensus','recheck'));

-- Preserve all glosses, order and languages. Never send examples or raw personal input.
CREATE FUNCTION private.cefr_recheck_projection(c jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path='' AS $$
DECLARE pos text; glosses jsonb;
BEGIN
  IF jsonb_typeof(c->'translations') IS DISTINCT FROM 'object' THEN RETURN NULL; END IF;
  SELECT
    CASE WHEN c->>'part_of_speech' ~* '^(noun|verb|adjective|adverb|pronoun|expression|preposition|conjunction|interjection|article|numeral|particle)(, *(noun|verb|adjective|adverb|pronoun|expression|preposition|conjunction|interjection|article|numeral|particle))+$'
      THEN regexp_replace(c->>'part_of_speech',', *',' or ','g')
      ELSE c->>'part_of_speech' END,
    (SELECT jsonb_object_agg(lang,
      CASE WHEN jsonb_typeof(c->'translations'->lang)='array' THEN
        coalesce((SELECT jsonb_agg(CASE WHEN jsonb_typeof(element)='string' THEN
         to_jsonb(CASE lang
           WHEN 'en' THEN regexp_replace(element#>>'{}','(^|[ (])e[.]g[.]($|[ ,)])','\1for example\2','g')
           ELSE regexp_replace(regexp_replace(element#>>'{}','(^|[ (])и т[.]д[.]($|[ ,)])','\1и так далее\2','g'),
                 '(^|[ (])и т[.]п[.]($|[ ,)])','\1и тому подобное\2','g')
         END)
         ELSE element END ORDER BY n)
          FROM jsonb_array_elements(c->'translations'->lang) WITH ORDINALITY t(element,n)), '[]'::jsonb)
        ELSE c->'translations'->lang END)
      FROM (VALUES('en'),('ru')) languages(lang) WHERE c->'translations' ? lang
    ) INTO pos,glosses;
  RETURN private.cefr_card_meaning_v1(c||jsonb_build_object('part_of_speech',pos,'translations',glosses));
END;
$$;

CREATE FUNCTION private.cefr_recheck_key(c jsonb) RETURNS bytea
LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  SELECT extensions.digest(convert_to(lower(btrim(c->>'lemma'))||':'||lower(btrim(c->>'part_of_speech')),'UTF8'),'sha256');
$$;

-- An unknown result includes possible contradictions. A frequency hint alone
-- must never turn it into an estimate or a manufactured confidence score.
CREATE FUNCTION private.cefr_recheck_request(batch uuid, transport uuid, payload jsonb, cause text)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE hint text; evidence jsonb;
BEGIN
  IF cause IN ('private_unknown','shared_unknown') THEN
    SELECT band INTO hint FROM private.cefr_recheck_hints WHERE lookup_key=private.cefr_recheck_key(payload);
  END IF;
  INSERT INTO private.cefr_rechecks(batch_id,request_id,reason,low_confidence_hint)
    VALUES(batch,transport,cause,hint);
  evidence:=jsonb_strip_nulls(jsonb_build_object(
    'translation_evidence',CASE cause
      WHEN 'disjoint' THEN 'Separate example sentences for English and Russian. Literal matches are in different sentences. This gives no evidence for or against translation equivalence.'
      WHEN 'format' THEN 'Standard abbreviations or part-of-speech labels expanded. All original alternatives retained.'
      WHEN 'shared_unknown' THEN 'Published sense with examples. Translations are alternatives, not ordered pairs.'
      ELSE 'Personal sense. All glosses are alternatives, not ordered pairs. No examples supplied.' END,
    'weak_reading_frequency_not_sense_verified',CASE WHEN hint IN ('A1','A2') THEN 'frequent in elementary reading'
      WHEN hint IS NOT NULL THEN 'mainly in intermediate reading' END));
  RETURN jsonb_build_object('entry_id',transport,'meaning',payload||jsonb_build_object('review_context',evidence));
END;
$$;

-- The ordinary shared selector has already reserved zero items for this batch.
-- Select only earlier abstentions on the very same published input.
CREATE FUNCTION private.reserve_shared_rechecks(batch uuid, capacity integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; requests jsonb:='[]'; payload jsonb;
BEGIN
  FOR item IN
    SELECT r.revision_id,r.entry_id,r.cefr_input_sha256,r.content c
    FROM public.dictionary_entry_heads h
    JOIN public.dictionary_revisions r USING(entry_id,revision_id)
    JOIN public.dictionary_entries e USING(entry_id)
    LEFT JOIN public.dictionary_cefr_heads ch ON ch.entry_id=r.entry_id AND ch.input_sha256=r.cefr_input_sha256
    LEFT JOIN public.dictionary_cefr_assessments a ON a.assessment_id=ch.assessment_id
    WHERE e.language_code='nl' AND (a.assessment_id IS NULL OR (a.status='unknown' AND NOT a.locked))
      AND octet_length(r.content::text)<=8192
      AND EXISTS(SELECT FROM private.dictionary_cefr_batch_items i
        WHERE i.entry_id=r.entry_id AND i.input_sha256=r.cefr_input_sha256 AND i.outcome='unknown')
      AND NOT EXISTS(SELECT FROM private.dictionary_cefr_batch_items i
        JOIN private.cefr_rechecks q ON q.batch_id=i.batch_id AND q.request_id=i.entry_id
        WHERE i.entry_id=r.entry_id AND i.input_sha256=r.cefr_input_sha256)
      AND private.dictionary_cefr_revision_eligible_v1(r.revision_id)
    ORDER BY r.entry_id LIMIT capacity
  LOOP
    INSERT INTO private.dictionary_cefr_batch_items(batch_id,revision_id,entry_id,input_sha256)
      VALUES(batch,item.revision_id,item.entry_id,item.cefr_input_sha256);
    payload:=jsonb_build_object('lemma',item.c->'dutch_lemma','original',item.c->'dutch_original',
      'part_of_speech',item.c->'part_of_speech','article',item.c->'article',
      'expression_type',item.c->'expression_type','translations',item.c->'translations','examples',item.c->'examples');
    requests:=requests||private.cefr_recheck_request(batch,item.entry_id,payload,'shared_unknown');
  END LOOP;
  RETURN requests;
END;
$$;

CREATE FUNCTION private.reserve_private_rechecks(batch uuid, method text, capacity integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; requests jsonb:='[]'; payload jsonb; cause text; replacement uuid; transport uuid;
BEGIN
  IF capacity<=0 THEN RETURN requests; END IF;
  FOR item IN
    SELECT j.job_id,j.word_id,j.user_id,j.input_sha256,i.content,i.dictionary_entry_id,
      EXISTS(SELECT FROM private.word_cefr_batch_items t WHERE t.job_id=j.job_id AND t.outcome='unknown') AS abstained
    FROM private.word_cefr_jobs j JOIN private.cefr_card_inputs i USING(user_id,word_id)
    WHERE j.state='needs_review' AND j.pass='single' AND j.method_sha256=method
      AND j.input_sha256=private.card_cefr_digest_v1(i.user_id,i.word_id,i.content)
      AND NOT EXISTS(SELECT FROM private.word_cefr_batch_items t WHERE t.job_id=j.job_id AND t.outcome='failed')
    ORDER BY j.queued_at,j.job_id
  LOOP
    payload:=private.cefr_recheck_projection(item.content);
    CONTINUE WHEN payload IS NULL;
    IF item.dictionary_entry_id IS NULL AND EXISTS (
      SELECT FROM private.word_cefr_basis_v1(item.user_id,item.word_id) x WHERE x.disjoint_examples
    ) THEN cause:='disjoint';
    ELSIF item.abstained THEN cause:='private_unknown';
    ELSIF private.cefr_card_meaning_v1(item.content) IS NULL THEN cause:='format';
    ELSE CONTINUE;
    END IF;
    -- Keep the original job and receipts. Only supersede an unresolved snapshot.
    UPDATE private.word_cefr_jobs SET state='obsolete'
      WHERE job_id=item.job_id AND state='needs_review' AND pass='single';
    CONTINUE WHEN NOT FOUND;
    INSERT INTO private.word_cefr_jobs(user_id,word_id,input_sha256,method_sha256,pass,state,snapshot_sha256)
      VALUES(item.user_id,item.word_id,item.input_sha256,method,'recheck','pending',
        extensions.digest(convert_to((item.content-ARRAY['image_url','tts_url'])::text,'UTF8'),'sha256'))
      RETURNING job_id INTO replacement;
    INSERT INTO private.word_cefr_batch_items(batch_id,job_id) VALUES(batch,replacement)
      RETURNING request_id INTO transport;
    requests:=requests||private.cefr_recheck_request(batch,transport,payload,cause);
    EXIT WHEN jsonb_array_length(requests)>=capacity;
  END LOOP;
  RETURN requests;
END;
$$;

-- First-pass settlement can leave a failed request pending for a retry.
-- A recheck is one-shot. Its failure is visible for later diagnosis.
CREATE FUNCTION private.cefr_recheck_failed() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
  UPDATE private.word_cefr_jobs SET state='needs_review',finished_at=clock_timestamp()
    WHERE job_id=NEW.job_id AND pass='recheck' AND state='pending';
  RETURN NEW;
END;
$$;
CREATE TRIGGER cefr_recheck_failed AFTER UPDATE OF outcome ON private.word_cefr_batch_items
  FOR EACH ROW WHEN (NEW.outcome='failed') EXECUTE FUNCTION private.cefr_recheck_failed();

-- Keep the same entry point for the normal and temporary batch sizes.
-- The caller holds the singleton lock and has already checked source, rights,
-- remaining allowance, backoff, single active batch and shared availability.
DO $install$
BEGIN
  EXECUTE replace(pg_get_functiondef('private.reserve_card_cefr_v1(uuid,text,integer)'::regprocedure),
    'FUNCTION private.reserve_card_cefr_v1(', 'FUNCTION private.reserve_card_cefr_first_v1(');
END;
$install$;
CREATE OR REPLACE FUNCTION private.reserve_card_cefr_v1(batch uuid,method text,capacity integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  requests jsonb;
  cfg private.cefr_recheck_run%ROWTYPE;
  slots integer;
BEGIN
  requests:=private.reserve_card_cefr_first_v1(batch,method,capacity);
  IF requests<>'[]'::jsonb OR capacity<1
    OR EXISTS(SELECT FROM private.dictionary_cefr_batch_items WHERE batch_id=batch)
  THEN RETURN requests; END IF;
  SELECT q.* INTO cfg FROM private.cefr_recheck_run q
    JOIN private.dictionary_cefr_batch_settings s USING(singleton,source_id)
    JOIN private.dictionary_cefr_batches b USING(source_id)
    WHERE b.batch_id=batch AND b.finished_at IS NULL AND s.enabled AND s.pilot_entry_ids IS NULL
      AND s.remaining_batches IS NULL AND q.method_sha256=method AND s.card_method_sha256=method
      AND NOT q.paused AND q.ended_at IS NULL AND now()>=q.window_start AND now()<q.expires_at
    FOR UPDATE OF q;
  IF NOT FOUND THEN RETURN requests; END IF;

  -- A whole page of locally invalid cards can return an empty array before
  -- the first pass has seen the tail. Verify every current snapshot explicitly.
  IF EXISTS (
    SELECT FROM private.cefr_card_inputs i LEFT JOIN private.word_cefr_jobs j
      ON j.user_id=i.user_id AND j.word_id=i.word_id AND j.state<>'obsolete'
      AND CASE WHEN j.snapshot_sha256 IS NULL THEN
        j.input_sha256=private.card_cefr_digest_v1(i.user_id,i.word_id,i.content)
      ELSE j.snapshot_sha256=extensions.digest(
        convert_to((i.content-ARRAY['image_url','tts_url'])::text,'UTF8'),'sha256') END
    WHERE j.job_id IS NULL OR (j.state='pending' AND j.pass='single')
  ) THEN RETURN requests; END IF;
  slots:=least(capacity, cfg.max_items-(SELECT count(*) FROM private.cefr_rechecks),
    cfg.window_items-(SELECT count(*) FROM (
      SELECT batch_id FROM private.dictionary_cefr_batch_items
      UNION ALL SELECT batch_id FROM private.word_cefr_batch_items
    ) i JOIN private.dictionary_cefr_batches b USING(batch_id) WHERE b.created_at>=cfg.window_start));
  IF slots>0 THEN
    requests:=private.reserve_shared_rechecks(batch,slots);
    requests:=requests||private.reserve_private_rechecks(batch,method,slots-jsonb_array_length(requests));
  END IF;
  UPDATE private.cefr_recheck_run SET started_at=coalesce(started_at,clock_timestamp()),
    ended_at=CASE WHEN requests='[]'::jsonb THEN clock_timestamp() END WHERE singleton;
  RETURN requests;
END;
$$;

REVOKE ALL ON FUNCTION private.reserve_card_cefr_first_v1(uuid,text,integer),
  private.cefr_recheck_projection(jsonb),
  private.cefr_recheck_key(jsonb),
  private.cefr_recheck_request(uuid,uuid,jsonb,text),
  private.reserve_shared_rechecks(uuid,integer),
  private.reserve_private_rechecks(uuid,text,integer),
  private.cefr_recheck_failed(),
  private.reserve_card_cefr_v1(uuid,text,integer)
  FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
