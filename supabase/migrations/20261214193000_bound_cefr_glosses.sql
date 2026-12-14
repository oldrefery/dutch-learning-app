-- A long list of short synonyms still fits the compact request. Reject the
-- entire input when the limit is exceeded. Never silently drop a translation.
BEGIN;

CREATE OR REPLACE FUNCTION private.cefr_card_meaning_v1(c jsonb)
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
    IF jsonb_array_length(items)>12 OR EXISTS (SELECT FROM jsonb_array_elements(items) i
        WHERE jsonb_typeof(i)<>'string' OR i#>>'{}' !~ '[a-zA-ZÀ-öø-ÿа-яёА-ЯЁ]'
          OR i#>>'{}' ~ '([[:alpha:]]\.[[:alpha:]]|[/][/]|[.][.])'
          OR i#>>'{}' !~ '^[a-zA-ZÀ-öø-ÿа-яёА-ЯЁ ,()''’!?./-]{1,100}$') THEN RETURN NULL; END IF;
    translations:=translations||jsonb_build_object(lang,items);
    n:=n+jsonb_array_length(items);
  END LOOP;
  IF n=0 OR length(translations::text)>512 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('lemma',c->>'dutch_lemma','part_of_speech',c->>'part_of_speech',
    'article',CASE WHEN c->>'article' IN ('de','het') THEN c->>'article' END,
    'translations',translations);
END;
$$;

-- Avoid full recursive JSON canonicalization of every completed job on every
-- tick. This is only a local queue filter. Completion and reads always verify
-- the canonical owner-bound v1 digest, including on earlier jobs.
ALTER TABLE private.word_cefr_jobs ADD COLUMN snapshot_sha256 bytea;

CREATE OR REPLACE FUNCTION private.reserve_card_cefr_v1(batch uuid,method text,capacity integer)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE item record; job uuid; transport uuid; payload jsonb; requests jsonb:='[]';
BEGIN
  IF capacity<=0 THEN RETURN requests; END IF;
  FOR item IN
    WITH waiting AS MATERIALIZED (
      SELECT i.user_id,i.word_id,i.created_at,j.job_id
      FROM private.cefr_card_inputs i
      LEFT JOIN private.word_cefr_jobs j ON j.word_id=i.word_id AND j.user_id=i.user_id
        AND j.state<>'obsolete' AND CASE WHEN j.snapshot_sha256 IS NULL THEN
          j.input_sha256=private.card_cefr_digest_v1(i.user_id,i.word_id,i.content)
        ELSE j.snapshot_sha256=extensions.digest(
          convert_to((i.content-ARRAY['image_url','tts_url'])::text,'UTF8'),'sha256') END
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
      INSERT INTO private.word_cefr_jobs(user_id,word_id,input_sha256,method_sha256,state,finished_at,snapshot_sha256)
        VALUES(item.user_id,item.word_id,private.card_cefr_digest_v1(item.user_id,item.word_id,item.content),method,
          CASE WHEN payload IS NULL THEN 'needs_review' ELSE 'pending' END,
          CASE WHEN payload IS NULL THEN clock_timestamp() END,
          extensions.digest(convert_to((item.content-ARRAY['image_url','tts_url'])::text,'UTF8'),'sha256'))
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

COMMIT;
