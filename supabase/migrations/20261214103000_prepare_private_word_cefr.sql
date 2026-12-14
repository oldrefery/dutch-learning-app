-- Dormant, operator-only preparation. No backfill, trigger, RPC, schedule or provider access.
BEGIN;

CREATE TABLE private.word_cefr_jobs (
  job_id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  word_id uuid NOT NULL,
  user_id uuid NOT NULL,
  input_sha256 text NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
  method_sha256 text NOT NULL CHECK (method_sha256 ~ '^[0-9a-f]{64}$'),
  pass text NOT NULL DEFAULT 'single' CHECK (pass IN ('single','consensus')),
  state text NOT NULL CHECK (state IN ('pending','needs_review','estimated','reviewed','obsolete')),
  level text CHECK (level IN ('A1','A2','B1','B2','C1','C2')),
  confidence numeric CHECK (confidence BETWEEN 0.75 AND 1),
  queued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz,
  FOREIGN KEY (word_id,user_id) REFERENCES public.words(word_id,user_id) ON DELETE CASCADE,
  CHECK ((level IS NOT NULL) = (state IN ('estimated','reviewed'))),
  CHECK ((confidence IS NOT NULL) = (state = 'estimated')),
  CHECK ((finished_at IS NULL) = (state = 'pending'))
);
ALTER TABLE private.word_cefr_jobs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.word_cefr_jobs FROM PUBLIC, anon, authenticated, service_role;
CREATE UNIQUE INDEX word_cefr_current_input ON private.word_cefr_jobs
  (word_id,user_id,input_sha256) WHERE state <> 'obsolete';
CREATE INDEX word_cefr_pending ON private.word_cefr_jobs (queued_at,job_id) WHERE state = 'pending';

-- Only owner-bound, unlinked legacy words qualify. Hash all non-media fields locally.
-- Never persist another copy of text. Project only typed linguistic scalars.
CREATE FUNCTION private.word_cefr_basis_v1(p_user uuid, p_word uuid)
RETURNS TABLE(input_sha256 text, linguistic jsonb, disjoint_examples boolean,
  alternatives jsonb, meaning jsonb)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH source AS MATERIALIZED (
    SELECT private.resolve_word_effective_content(w,s,NULL::public.dictionary_revisions)
      - ARRAY['image_url','tts_url'] AS content
    FROM public.words w
    LEFT JOIN public.word_content_state s USING (user_id,word_id)
    WHERE w.user_id = p_user AND w.word_id = p_word AND w.deleted_at IS NULL
      AND w.dictionary_content_mode = 'legacy'
      AND w.dictionary_entry_id IS NULL AND w.dictionary_revision_id IS NULL
  ), fields AS (
    SELECT content, content->>'dutch_lemma' AS lemma, content->>'part_of_speech' AS pos,
      resolved.en, resolved.ru, resolved.unresolved, resolved.disjoint,
      resolved.bilingual, resolved.bounded
    FROM source
    CROSS JOIN LATERAL (
      -- Keep examples local. A match is evidence for one gloss, not a grade.
      WITH options AS (
        SELECT lang, btrim(t.value #>> '{}') AS gloss,
          jsonb_typeof(t.value) = 'string' AS is_text, length(t.value #>> '{}') AS raw_length
        FROM (VALUES ('en'),('ru')) languages(lang)
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(content->'translations'->lang)='array'
            THEN content->'translations'->lang ELSE '[]'::jsonb END
        ) t(value)
      ), examples AS MATERIALIZED (
        SELECT lang, e.idx, ' ' || regexp_replace(lower(translate(e.value->>lang,
          'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя')),
          '[^a-z0-9à-öø-ÿа-яёА-ЯЁ]+',' ','g') || ' ' AS sentence
        FROM (VALUES ('en'),('ru')) languages(lang)
        CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(content->'examples')='array'
            THEN content->'examples' ELSE '[]'::jsonb END
        ) WITH ORDINALITY e(value,idx)
        WHERE jsonb_typeof(e.value->lang)='string'
          AND nullif(btrim(e.value->>lang),'') IS NOT NULL
          AND jsonb_typeof(e.value->'nl')='string'
          AND nullif(btrim(e.value->>'nl'),'') IS NOT NULL
      ), terms AS (
        SELECT *, btrim(regexp_replace(lower(translate(gloss,
          'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ','абвгдеёжзийклмнопрстуфхцчшщъыьэюя')),
          '[^a-z0-9à-öø-ÿа-яёА-ЯЁ]+',' ','g')) AS term,
          lang='en' AND content->>'part_of_speech'='noun' AS english_noun
        FROM options
      ), evidence AS MATERIALIZED (
        SELECT t.*, EXISTS (SELECT FROM examples e WHERE e.lang=t.lang) AS has_context,
          ARRAY(
            SELECT e.idx FROM examples e WHERE e.lang=t.lang AND term <> '' AND (
              strpos(sentence,' ' || term || ' ') > 0
              OR (english_noun AND strpos(sentence,' ' || CASE
                WHEN term ~ '[^aeiou]y$' THEN left(term,-1) || 'ies'
                WHEN term ~ '(s|x|z|ch|sh)$' THEN term || 'es'
                ELSE term || 's' END || ' ') > 0)
            )
          ) AS positions
        FROM terms t
      ), hits AS (
        SELECT *, cardinality(positions)>0 AS matched FROM evidence
      ), per_language AS (
        SELECT lang,CASE
          WHEN NOT bool_and(is_text AND term <> '') THEN NULL
          -- A lone English noun absent from all translated examples can be a
          -- paraphrase or a conflicting sense. Defer both for a second pass.
          WHEN bool_or(english_noun AND has_context) AND NOT bool_or(matched) THEN NULL
          WHEN count(DISTINCT lower(gloss))=1 THEN min(gloss)
          WHEN count(DISTINCT lower(gloss)) FILTER (WHERE matched)=1
            THEN min(gloss) FILTER (WHERE matched)
          END AS chosen
        FROM hits GROUP BY lang
      )
      SELECT max(chosen) FILTER (WHERE lang='en') AS en,
        max(chosen) FILTER (WHERE lang='ru') AS ru,
        coalesce(bool_or(chosen IS NULL),false) AS unresolved,
        -- Both languages must have evidence in the same example. A pair
        -- is evidence for a second look, never proof of equivalent senses.
        EXISTS (SELECT FROM evidence a JOIN evidence b ON a.positions && b.positions
          WHERE a.lang='en' AND b.lang='ru') AS bilingual,
        (SELECT count(*) BETWEEN 3 AND 8
          AND count(*) FILTER (WHERE lang='en') BETWEEN 1 AND 4
          AND count(*) FILTER (WHERE lang='ru') BETWEEN 1 AND 4
          AND bool_and(is_text AND raw_length BETWEEN 1 AND 100
            AND gloss ~ '[a-zA-ZÀ-öø-ÿа-яёА-ЯЁ]'
            AND gloss ~ '^[a-zA-ZÀ-öø-ÿа-яёА-ЯЁ ,()''’!?-]+$')
          FROM evidence) AS bounded,
        -- A gloss in each language can still refer to two different senses.
        -- Require overlapping evidence if both languages have literal matches.
        (SELECT coalesce(bool_and(NOT (a.positions && b.positions)),false)
          FROM evidence a CROSS JOIN evidence b
          WHERE a.lang='en' AND b.lang='ru'
            AND cardinality(a.positions)>0 AND cardinality(b.positions)>0) AS disjoint
      FROM per_language
    ) resolved
  )
  SELECT encode(extensions.digest(convert_to(private.dictionary_canonical_json(
    jsonb_build_object('version',1,'user',p_user,'word',p_word,'content',content)
  ),'UTF8'),'sha256'),'hex'),
  content, disjoint,
  -- Keep the complete lists. Never zip translations by position, drop a
  -- difficult alternative or return examples to the provider.
  CASE WHEN unresolved AND bilingual AND bounded AND NOT disjoint
    AND jsonb_typeof(content->'dutch_lemma')='string'
    AND jsonb_typeof(content->'part_of_speech')='string'
    AND length(lemma) BETWEEN 1 AND 160 AND lemma ~ '[A-Za-zÀ-öø-ÿĲĳ]'
    AND lemma ~ '^[a-zA-ZÀ-öø-ÿĲĳ ,()''’!-]+[?]?$'
    AND pos ~ '^[a-zA-Z _-]{1,40}$' AND btrim(pos)<>''
  THEN jsonb_build_object('lemma',lemma,'part_of_speech',pos,
    'article',CASE WHEN content->>'article' IN ('de','het') THEN content->>'article' END,
    'translations',jsonb_build_object('en',content#>'{translations,en}',
      'ru',content#>'{translations,ru}'))
  END AS alternatives,
  CASE WHEN NOT unresolved AND NOT disjoint
    AND coalesce(jsonb_typeof(content#>'{translations,en}'),'array')='array'
    AND coalesce(jsonb_typeof(content#>'{translations,ru}'),'array')='array'
    AND jsonb_typeof(content->'dutch_lemma') = 'string'
    AND jsonb_typeof(content->'part_of_speech') = 'string'
    AND length(lemma) BETWEEN 1 AND 160 AND lemma ~ '[A-Za-zÀ-öø-ÿĲĳ]' AND btrim(lemma) !~ '[?].|…|\.\.'
    AND pos ~ '^[a-zA-Z _-]{1,40}$' AND btrim(pos) <> ''
    AND coalesce(en,ru) IS NOT NULL AND greatest(length(en),length(ru)) <= 200
    AND concat_ws(' ',en,ru) ~ '[A-Za-zÀ-öø-ÿА-Яа-яЁё]'
    AND concat_ws(' ',lemma,en,ru) !~ '(@|://|[[:cntrl:]])'
  THEN jsonb_build_object('lemma',lemma,'part_of_speech',pos,
    'article',CASE WHEN content->>'article' IN ('de','het') THEN content->>'article' END,
    'translations',jsonb_build_object(
      'en',CASE WHEN en IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(en) END,
      'ru',CASE WHEN ru IS NULL THEN '[]'::jsonb ELSE jsonb_build_array(ru) END))
  END FROM fields;
$$;

-- Only the narrow projection can be considered for future provider input.
CREATE FUNCTION private.word_cefr_input_v1(p_user uuid, p_word uuid)
RETURNS TABLE(input_sha256 text, meaning jsonb)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT b.input_sha256,b.meaning FROM private.word_cefr_basis_v1(p_user,p_word) b;
$$;

-- Writers lock the parent first. This also serializes insertion of a missing
-- word_content_state row via its FK. Re-read the effective meaning after waiting.
CREATE FUNCTION private.lock_word_cefr_input_v1(p_user uuid,p_word uuid)
RETURNS TABLE(input_sha256 text, meaning jsonb)
LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  PERFORM 1 FROM public.words WHERE user_id=p_user AND word_id=p_word FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  PERFORM 1 FROM public.word_content_state WHERE user_id=p_user AND word_id=p_word FOR UPDATE;
  RETURN QUERY SELECT * FROM private.word_cefr_input_v1(p_user,p_word);
END;
$$;

-- Read-only fallback for the current snapshot, never a link or a copied grade.
-- The caller must pin the reviewed batch configuration digest. A null digest
-- permits only an exact, locked editorial assessment. No client RPC or grants.
CREATE FUNCTION private.word_cefr_reuse_v1(p_user uuid,p_word uuid,p_batch_sha256 text)
RETURNS TABLE(level text,status text,confidence numeric,match_kind text,assessment_id uuid)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH personal AS MATERIALIZED (
    SELECT b.linguistic FROM private.word_cefr_basis_v1(p_user,p_word) b
    WHERE NOT b.disjoint_examples AND NOT EXISTS (
      SELECT FROM private.word_cefr_jobs j
      WHERE j.user_id=p_user AND j.word_id=p_word AND j.input_sha256=b.input_sha256
        AND (j.state IN ('reviewed','estimated','pending')
          OR (j.state='needs_review' AND (b.meaning IS NOT NULL OR j.pass='consensus')))
    )
  ), candidates AS MATERIALIZED (
    -- Check uniqueness before filtering by provenance or available grade.
    SELECT r.entry_id,r.revision_id,r.cefr_input_sha256,r.content,
      r.content - ARRAY['image_url','tts_url'] AS shared, p.linguistic,
      count(*) OVER () AS matches
    FROM personal p
    JOIN public.dictionary_entries e ON e.language_code='nl' AND e.state='published'
      AND lower(btrim(e.lemma))=lower(btrim(p.linguistic->>'dutch_lemma'))
      AND e.part_of_speech IS NOT DISTINCT FROM p.linguistic->>'part_of_speech'
      AND e.article IS NOT DISTINCT FROM p.linguistic->>'article'
    JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id
    JOIN public.dictionary_revisions r ON r.entry_id=h.entry_id AND r.revision_id=h.revision_id
    WHERE r.review_status='published' AND NOT EXISTS (
      SELECT FROM unnest(ARRAY['dutch_lemma','dutch_original','part_of_speech','article',
        'expression_type','translations','examples']) k
      WHERE r.content->k IS DISTINCT FROM p.linguistic->k
    )
  )
  SELECT a.cefr_level,a.status,a.confidence::numeric,
    CASE WHEN c.shared=c.linguistic THEN 'exact' ELSE 'default_register' END,
    a.assessment_id
  FROM candidates c
  JOIN public.dictionary_cefr_heads ch ON ch.entry_id=c.entry_id
    AND ch.input_sha256=c.cefr_input_sha256
  JOIN public.dictionary_cefr_assessments a ON a.assessment_id=ch.assessment_id
    AND a.entry_id=ch.entry_id AND a.input_sha256=ch.input_sha256
  JOIN private.dictionary_sources s ON s.source_id=a.source_id AND s.review_state='approved'
  WHERE c.matches=1 AND octet_length(c.content::text)<=8192
    AND private.dictionary_cefr_revision_eligible_v1(c.revision_id)
    AND (
      (c.shared=c.linguistic AND a.status='reviewed' AND a.locked
        AND a.method='editorial' AND s.source_kind='editorial')
      OR (
        a.status='estimated' AND a.confidence BETWEEN 0.75 AND 1
        AND a.method='gemini-batch' AND a.method_version='gemini-3.6-flash/cefr-estimate-v1'
        AND s.approved_content_sha256=p_batch_sha256
        AND private.dictionary_cefr_batch_source_eligible(a.source_id)
        AND EXISTS (SELECT FROM private.dictionary_cefr_batch_settings cfg
          WHERE cfg.enabled AND cfg.source_id=a.source_id AND cfg.pilot_entry_ids IS NULL)
        AND EXISTS (
          SELECT FROM private.dictionary_cefr_batch_items i
          JOIN private.dictionary_cefr_batches b USING(batch_id)
          WHERE i.entry_id=c.entry_id AND i.input_sha256=c.cefr_input_sha256
            AND i.outcome='estimated' AND b.source_id=a.source_id AND b.finished_at IS NOT NULL
        )
        AND (c.shared=c.linguistic OR (
          c.linguistic->'register'='null'::jsonb AND c.shared->>'register'='neutral'
          AND c.shared - 'register'=c.linguistic - 'register'
          AND NOT EXISTS (SELECT FROM public.word_content_state st
            WHERE st.user_id=p_user AND st.word_id=p_word)
        ))
      )
    );
$$;

CREATE FUNCTION private.prepare_word_cefr_v1(p_user uuid,p_word uuid,p_method text,
  p_batch_sha256 text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE current_input record; result uuid;
BEGIN
  SELECT * INTO current_input FROM private.lock_word_cefr_input_v1(p_user,p_word);
  UPDATE private.word_cefr_jobs SET state='obsolete',finished_at=clock_timestamp()
    WHERE user_id=p_user AND word_id=p_word AND state='pending'
      AND input_sha256 IS DISTINCT FROM current_input.input_sha256;
  IF current_input.input_sha256 IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT FROM private.word_cefr_reuse_v1(p_user,p_word,p_batch_sha256)) THEN
    RETURN NULL;
  END IF;
  INSERT INTO private.word_cefr_jobs(user_id,word_id,input_sha256,method_sha256,state,finished_at)
    VALUES(p_user,p_word,current_input.input_sha256,p_method,
      CASE WHEN current_input.meaning IS NULL THEN 'needs_review' ELSE 'pending' END,
      CASE WHEN current_input.meaning IS NULL THEN clock_timestamp() END)
    ON CONFLICT (word_id,user_id,input_sha256) WHERE state <> 'obsolete' DO NOTHING
    RETURNING job_id INTO result;
  RETURN result;
END;
$$;

-- Single terminal write. A delayed or replayed response cannot change a
-- different owner, revision, method, or an already adjudicated level.
CREATE FUNCTION private.finish_word_cefr_v1(p_user uuid,p_job uuid,p_method text,
  p_level text,p_confidence numeric)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE job private.word_cefr_jobs%ROWTYPE; current_input record; disposition text;
BEGIN
  SELECT * INTO job FROM private.word_cefr_jobs
    WHERE job_id=p_job AND user_id=p_user AND method_sha256=p_method AND state='pending' AND pass='single';
  IF NOT FOUND THEN RETURN 'ignored'; END IF;
  SELECT * INTO current_input FROM private.lock_word_cefr_input_v1(p_user,job.word_id);
  IF current_input.input_sha256 IS DISTINCT FROM job.input_sha256 OR current_input.meaning IS NULL THEN
    disposition := 'obsolete';
  ELSIF p_level IN ('A1','A2','B1','B2','C1','C2') AND p_confidence BETWEEN 0.75 AND 1 THEN
    disposition := 'estimated';
  ELSE
    disposition := 'needs_review';
  END IF;
  UPDATE private.word_cefr_jobs SET state=disposition,finished_at=clock_timestamp(),
    level=CASE WHEN disposition='estimated' THEN p_level END,
    confidence=CASE WHEN disposition='estimated' THEN p_confidence END
    WHERE job_id=p_job AND user_id=p_user AND method_sha256=p_method AND state='pending';
  IF NOT FOUND THEN RETURN 'ignored'; END IF;
  RETURN disposition;
END;
$$;

-- Opt-in second pass only for a locally deferred input. Do not retry a low
-- confidence result, relabel the original job, or reuse its method digest.
CREATE FUNCTION private.prepare_word_cefr_consensus_v1(p_user uuid,p_word uuid,p_method text,
  p_batch_sha256 text DEFAULT NULL)
RETURNS uuid LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE basis record; result uuid;
BEGIN
  PERFORM private.lock_word_cefr_input_v1(p_user,p_word);
  SELECT * INTO basis FROM private.word_cefr_basis_v1(p_user,p_word);
  IF basis.alternatives IS NULL OR basis.meaning IS NOT NULL
    OR EXISTS (SELECT FROM private.word_cefr_reuse_v1(p_user,p_word,p_batch_sha256))
  THEN RETURN NULL; END IF;
  UPDATE private.word_cefr_jobs SET state='obsolete'
    WHERE user_id=p_user AND word_id=p_word AND input_sha256=basis.input_sha256
      AND pass='single' AND state='needs_review' AND method_sha256<>p_method;
  IF NOT FOUND THEN RETURN NULL; END IF;
  INSERT INTO private.word_cefr_jobs(user_id,word_id,input_sha256,method_sha256,pass,state)
    VALUES(p_user,p_word,basis.input_sha256,p_method,'consensus','pending')
    RETURNING job_id INTO result;
  RETURN result;
END;
$$;

-- IDs are local to the two translation lists. Neither card identifiers nor
-- examples, images, notes or the original input are part of this projection.
CREATE FUNCTION private.word_cefr_consensus_input_v1(p_user uuid,p_job uuid,p_method text)
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT (b.alternatives - 'translations') || jsonb_build_object('glosses',(
    SELECT jsonb_object_agg(lang || idx::text, gloss)
    FROM (VALUES ('en'),('ru')) languages(lang)
    CROSS JOIN LATERAL jsonb_array_elements(b.alternatives->'translations'->lang)
      WITH ORDINALITY t(gloss,idx)
  ))
  FROM private.word_cefr_jobs j
  CROSS JOIN LATERAL private.word_cefr_basis_v1(j.user_id,j.word_id) b
  WHERE j.user_id=p_user AND j.job_id=p_job AND j.method_sha256=p_method
    AND j.pass='consensus' AND j.state='pending' AND j.input_sha256=b.input_sha256
    AND b.meaning IS NULL AND b.alternatives IS NOT NULL;
$$;

CREATE FUNCTION private.finish_word_cefr_consensus_v1(p_user uuid,p_job uuid,p_method text,
  p_result jsonb)
RETURNS text LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE job private.word_cefr_jobs%ROWTYPE; payload jsonb; disposition text;
  grade text; weakest numeric; expected integer;
BEGIN
  SELECT * INTO job FROM private.word_cefr_jobs
    WHERE job_id=p_job AND user_id=p_user AND method_sha256=p_method
      AND state='pending' AND pass='consensus';
  IF NOT FOUND THEN RETURN 'ignored'; END IF;
  PERFORM private.lock_word_cefr_input_v1(p_user,job.word_id);
  payload := private.word_cefr_consensus_input_v1(p_user,p_job,p_method);
  IF payload IS NULL THEN
    disposition := 'obsolete';
  ELSE
    SELECT count(*) INTO expected FROM jsonb_object_keys(payload->'glosses');
    IF p_result->'same_sense'='true'::jsonb AND jsonb_typeof(p_result->'ratings')='array' THEN
      SELECT min(r->>'level'),min(CASE WHEN jsonb_typeof(r->'confidence')='number'
        THEN (r->>'confidence')::numeric END) INTO grade,weakest
      FROM jsonb_array_elements(p_result->'ratings') r
      HAVING count(*)=expected AND count(DISTINCT r->>'id')=expected
        AND count(DISTINCT r->>'level')=1
        AND bool_and(coalesce((payload->'glosses' ? (r->>'id'))
          AND r->>'level' IN ('A1','A2','B1','B2','C1','C2')
          AND CASE WHEN jsonb_typeof(r->'confidence')='number'
            THEN (r->>'confidence')::numeric BETWEEN 0.75 AND 1 ELSE false END,false));
    END IF;
    disposition := CASE WHEN grade IS NULL THEN 'needs_review' ELSE 'estimated' END;
  END IF;
  UPDATE private.word_cefr_jobs SET state=disposition,finished_at=clock_timestamp(),
    level=grade,confidence=weakest
    WHERE job_id=p_job AND user_id=p_user AND method_sha256=p_method AND state='pending'
      AND pass='consensus';
  IF NOT FOUND THEN RETURN 'ignored'; END IF;
  RETURN disposition;
END;
$$;

-- Only current assessments may be used for future delivery. No access for clients.
CREATE FUNCTION private.current_word_cefr_v1(p_user uuid,p_word uuid,p_batch_sha256 text DEFAULT NULL)
RETURNS TABLE(level text,status text,confidence numeric,match_kind text,result_id uuid)
LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT j.level,j.state,j.confidence,'personal',j.job_id
  FROM private.word_cefr_input_v1(p_user,p_word) i
  JOIN private.word_cefr_jobs j USING (input_sha256)
  WHERE j.user_id=p_user AND j.word_id=p_word AND j.state IN ('estimated','reviewed')
  UNION ALL
  SELECT r.level,r.status,r.confidence,r.match_kind,r.assessment_id
  FROM private.word_cefr_reuse_v1(p_user,p_word,p_batch_sha256) r;
$$;
REVOKE ALL ON FUNCTION private.word_cefr_basis_v1(uuid,uuid),
  private.prepare_word_cefr_consensus_v1(uuid,uuid,text,text),
  private.word_cefr_consensus_input_v1(uuid,uuid,text),
  private.finish_word_cefr_consensus_v1(uuid,uuid,text,jsonb),
  private.word_cefr_reuse_v1(uuid,uuid,text),private.word_cefr_input_v1(uuid,uuid),
  private.lock_word_cefr_input_v1(uuid,uuid),private.prepare_word_cefr_v1(uuid,uuid,text,text),
  private.finish_word_cefr_v1(uuid,uuid,text,text,numeric),private.current_word_cefr_v1(uuid,uuid,text)
  FROM PUBLIC,anon,authenticated,service_role;

COMMIT;
