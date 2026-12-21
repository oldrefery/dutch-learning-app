BEGIN;
SET LOCAL lock_timeout='3s';

-- Only short-lived, owner-scoped fingerprints. Never store learner input or provider output.
CREATE TABLE private.analysis_flights (
  fingerprint text PRIMARY KEY CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  ticket uuid NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX analysis_flight_expiry ON private.analysis_flights(expires_at);
CREATE TABLE private.analysis_usage (
  ticket uuid PRIMARY KEY,
  stage text NOT NULL CHECK (stage IN ('discovery','analysis')),
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending','denied','failed','received')),
  estimated_nanousd bigint CHECK (estimated_nanousd >= 0)
);
CREATE INDEX analysis_usage_month ON private.analysis_usage(started_at);
REVOKE ALL ON private.analysis_flights,private.analysis_usage FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.claim_word_analysis_v1(p_fingerprint text,p_stage text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
DECLARE token uuid := gen_random_uuid();
BEGIN
  DELETE FROM private.analysis_flights WHERE expires_at <= clock_timestamp();
  INSERT INTO private.analysis_flights(fingerprint,ticket,expires_at)
  VALUES (p_fingerprint,token,clock_timestamp()+interval '3 minutes')
  ON CONFLICT DO NOTHING;
  IF NOT FOUND THEN RETURN jsonb_build_object('busy',true); END IF;
  INSERT INTO private.analysis_usage(ticket,stage) VALUES (token,p_stage);
  RETURN jsonb_build_object('ticket',token);
END;
$$;

CREATE FUNCTION public.finish_word_analysis_v1(p_ticket uuid,p_state text,p_estimate bigint)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path=''
AS $$
BEGIN
  IF p_state NOT IN ('denied','failed','received') OR
     (p_estimate IS NOT NULL AND p_state <> 'received') THEN
    RAISE EXCEPTION 'invalid-analysis-result';
  END IF;
  UPDATE private.analysis_usage SET state=p_state,estimated_nanousd=p_estimate
    WHERE ticket=p_ticket AND state='pending';
  IF NOT FOUND THEN RETURN false; END IF;
  -- Fence late responses. Leave a short grace period for overlapping cache misses.
  IF p_state='denied' THEN
    DELETE FROM private.analysis_flights WHERE ticket=p_ticket;
  ELSE
    UPDATE private.analysis_flights SET expires_at=clock_timestamp()+interval '10 seconds'
      WHERE ticket=p_ticket;
  END IF;
  RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.claim_word_analysis_v1(text,text),
  public.finish_word_analysis_v1(uuid,text,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.claim_word_analysis_v1(text,text),
  public.finish_word_analysis_v1(uuid,text,bigint) TO service_role;

-- Observability only. Keep the existing shared dictionary budget enforcement unchanged.
CREATE VIEW private.word_analysis_spend AS
WITH month AS (
  SELECT date_trunc('month',now() AT TIME ZONE 'Europe/Amsterdam') AT TIME ZONE 'Europe/Amsterdam' AS start_at
), usage AS (
  SELECT count(*) FILTER (WHERE state='received') AS received,
    count(*) FILTER (WHERE state='failed') AS failed,
    count(*) FILTER (WHERE (state='received' AND estimated_nanousd IS NULL)
        OR (state='pending' AND started_at < now()-interval '3 minutes')) AS unpriced,
    coalesce(sum(estimated_nanousd),0) AS legacy
    FROM private.analysis_usage,month WHERE started_at >= start_at
), shared AS (
  SELECT coalesce(sum(coalesce(actual_nanousd,reserved_nanousd)),0) AS committed
    FROM private.dictionary_paid_attempts,month
    WHERE workflow='analysis' AND state<>'closed' AND coalesce(dispatched_at,created_at)>=start_at
)
SELECT month.start_at,usage.*,shared.committed,
  (legacy+committed)/1000000000 AS estimated_usd,
  (legacy+committed)>=16000000000 AS warn_80_percent,
  (legacy+committed)>=20000000000 AS warn_100_percent
FROM month,usage,shared;
REVOKE ALL ON private.word_analysis_spend FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION private.warn_word_analysis_spend() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE report record;
BEGIN
  SELECT * INTO report FROM private.word_analysis_spend;
  IF report.warn_80_percent OR report.unpriced>0 THEN
    RAISE WARNING 'word_analysis_spend usd=% limit_reached=% unpriced=%',
      round(report.estimated_usd,2),report.warn_100_percent,report.unpriced;
  END IF;
  RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION private.warn_word_analysis_spend() FROM PUBLIC,anon,authenticated,service_role;
CREATE TRIGGER monitor_word_analysis AFTER UPDATE OF state ON private.analysis_usage
  FOR EACH STATEMENT EXECUTE FUNCTION private.warn_word_analysis_spend();
CREATE TRIGGER monitor_shared_analysis AFTER INSERT OR UPDATE OF state,actual_nanousd ON private.dictionary_paid_attempts
  FOR EACH ROW WHEN (NEW.workflow='analysis') EXECUTE FUNCTION private.warn_word_analysis_spend();
CREATE OR REPLACE FUNCTION public.get_web_search_candidates_v1(p_query text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = '' SET jit = off AS $$
DECLARE
  actor uuid := auth.uid();
  needle text := lower(btrim(p_query));
  bare text;
  candidates jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  IF coalesce(needle,'')='' THEN RETURN '[]'::jsonb; END IF;
  IF length(needle)>80 THEN RAISE EXCEPTION 'Search query too long'; END IF;
  IF NOT EXISTS (SELECT FROM private.dictionary_content_runtime
    WHERE singleton AND reads_enabled AND following_reads_enabled)
    THEN RAISE EXCEPTION 'unsupported-protocol'; END IF;

  -- Include the bare lemma as a candidate. The client checks the article and POS.
  bare := CASE WHEN needle ~ ' [(](de|het)[)]$' THEN regexp_replace(needle,' [(](de|het)[)]$','')
    ELSE regexp_replace(needle,'^(de|het) ','') END;
  PERFORM private.require_following_dependencies(actor,NULL);
  -- Extract search fields once per revision. Materializing full effective cards
  -- here spills examples, images and notes to temporary files on large accounts.
  WITH owned AS MATERIALIZED (
    SELECT w.word_id,w.collection_id,w.dutch_lemma AS sort_key,
      fields.article, fields.dutch_lemma, fields.dutch_original,
      fields.part_of_speech, fields.translations
    FROM public.words w
    LEFT JOIN public.word_content_state s USING(user_id,word_id)
    LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=w.dictionary_entry_id
    LEFT JOIN public.dictionary_revisions r ON r.entry_id=w.dictionary_entry_id
      AND r.revision_id=CASE WHEN w.dictionary_content_mode='follow' THEN h.revision_id ELSE w.dictionary_revision_id END
    CROSS JOIN LATERAL jsonb_to_record(
      CASE WHEN w.dictionary_content_mode='follow' THEN r.content
      ELSE private.apply_dictionary_overrides(
        CASE WHEN r.review_status IN ('published','retired') THEN r.content
          WHEN s.fallback_content IS NOT NULL THEN s.fallback_content
          ELSE jsonb_build_object('article',w.article,'dutch_lemma',w.dutch_lemma,
            'dutch_original',w.dutch_original,'part_of_speech',w.part_of_speech,'translations',w.translations)
        END, coalesce(s.overrides,'{}'::jsonb))
      END
    ) AS fields(article text,dutch_lemma text,dutch_original text,part_of_speech text,translations jsonb)
    WHERE w.user_id=actor AND w.deleted_at IS NULL AND w.collection_id IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(to_jsonb(owned)-'sort_key' ORDER BY sort_key,word_id),'[]'::jsonb)
  INTO candidates FROM owned
  WHERE lower(dutch_lemma)=bare
    OR strpos(lower(dutch_lemma),needle)>0
    OR strpos(lower(dutch_original),needle)>0
    OR EXISTS (
      SELECT FROM jsonb_each(CASE WHEN jsonb_typeof(translations)='object'
        THEN translations ELSE '{}'::jsonb END) lang(k,items)
      CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(items)='array'
        THEN items ELSE '[]'::jsonb END) AS gloss(t)
      WHERE strpos(lower(t),needle)>0
    );
  RETURN candidates;
END;
$$;
COMMIT;
