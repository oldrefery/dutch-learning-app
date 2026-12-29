BEGIN;

-- No changes to the release state. v2 callers retain their exact wire shape.
ALTER TABLE private.graded_attempts_v2
 ADD COLUMN channel text NOT NULL DEFAULT 'gap' CHECK(channel IN ('gap','choice','writing')),
 ADD COLUMN seq bigint GENERATED ALWAYS AS IDENTITY,
 DROP CONSTRAINT graded_attempts_v2_result_check,
 ADD CHECK(result IN ('right','wrong','corrected','helped','revealed','skipped',
                       'disputed','target','unchecked','seen'));

CREATE OR REPLACE FUNCTION public.grammar_catalog_v2(
 p_user_id uuid, p_version integer, p_language text, p_known uuid[], p_events jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := auth.uid();
 response jsonb;
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
    coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true'
 THEN RAISE EXCEPTION 'Catalog owner required' USING ERRCODE='42501'; END IF;
 IF (p_version IS NULL OR p_version NOT IN (2,3)) OR p_language IS NULL OR p_language NOT IN ('ru','en')
    OR p_known IS NULL OR cardinality(p_known)>2000 OR array_ndims(p_known)>1
    OR array_position(p_known,NULL) IS NOT NULL OR p_events IS NULL
    OR jsonb_typeof(p_events)<>'array' OR jsonb_array_length(p_events)>50
    OR octet_length(p_events::text)> (CASE WHEN p_version=2 THEN 24000 ELSE 128000 END)
 THEN RAISE EXCEPTION 'Invalid catalog request' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT FROM jsonb_array_elements(p_events) AS e
   WHERE jsonb_typeof(e)<>'object' OR NOT (e ?& ARRAY['id','edition','scene','session','platform','attempt','help','result'])
   OR (e - CASE WHEN p_version=3 THEN ARRAY['spans','channel'] ELSE ARRAY[]::text[] END) - ARRAY['id','edition','scene','session','platform','attempt','help','result'] <> '{}'
   OR jsonb_strip_nulls(e)<>e
   OR (p_version=2 AND e->>'result' IN ('target','unchecked','seen'))
   OR (e ? 'spans' AND NOT private.grammar_spans_ok(e->'spans')))
 THEN RAISE EXCEPTION 'Invalid attempt' USING ERRCODE='22023'; END IF;

 -- Unissued, withdrawn or obsolete references are terminal skips. Do not turn
 -- a late offline answer into an error, a new review, or evidence for D7.
 IF jsonb_array_length(p_events)>0 THEN
   -- Serialize the grade against source edits and withdrawal. After a wait
   -- re-read the live view in a fresh statement, not the pre-lock snapshot.
   PERFORM p.edition FROM private.graded_releases_v2 p
   JOIN private.graded_editions_v2 e USING(edition)
   JOIN public.dictionary_entries d USING(entry_id)
   WHERE p.language=p_language AND p.edition IN
     (SELECT a.edition FROM jsonb_to_recordset(p_events) a(edition uuid))
   ORDER BY e.entry_id,p.edition FOR SHARE OF d,p;

   INSERT INTO private.graded_skips_v2(owner,id)
   SELECT actor,a.id FROM jsonb_to_recordset(p_events) a(id uuid,edition uuid,scene text)
   JOIN private.graded_editions_v2 e ON e.edition=a.edition AND e.language=p_language
   WHERE e.scenes @> jsonb_build_array(jsonb_build_object('id',a.scene))
     AND EXISTS (SELECT FROM private.graded_actions_v2 h WHERE h.edition=a.edition AND h.action='publish')
     AND NOT EXISTS (SELECT FROM private.graded_live_v2 l WHERE l.edition=a.edition)
     AND NOT EXISTS (SELECT FROM private.graded_attempts_v2 t WHERE t.owner=actor AND t.id=a.id)
   ON CONFLICT DO NOTHING;

   WITH saved AS (
   INSERT INTO private.graded_attempts_v2(owner,id,edition,scene,session_id,platform,attempt,help,result,channel)
   SELECT actor,a.id,a.edition,a.scene,a.session,a.platform,a.attempt,a.help,a.result,
     CASE WHEN l.scenes @> jsonb_build_array(jsonb_build_object('id',a.scene,'format','choice'))
       THEN 'choice' ELSE coalesce(a.channel,'gap') END
   FROM jsonb_to_recordset(p_events) a(id uuid,edition uuid,scene text,session uuid,
                                      platform text,attempt integer,help integer,result text,channel text)
   JOIN private.graded_live_v2 l ON l.edition=a.edition AND l.language=p_language
   WHERE NOT EXISTS (SELECT FROM private.graded_skips_v2 k WHERE k.owner=actor AND k.id=a.id)
     AND l.scenes @> jsonb_build_array(jsonb_build_object('id',a.scene))
   ON CONFLICT (owner,id) DO NOTHING RETURNING id
   )
   INSERT INTO private.study_intervals(owner_id,a,b,z)
   SELECT actor,(v->>0)::bigint,(v->>1)::bigint,(v->>2)::smallint
   FROM saved JOIN jsonb_to_recordset(p_events) r(id uuid,spans jsonb) USING(id)
   CROSS JOIN LATERAL jsonb_array_elements(r.spans) v
   ON CONFLICT DO NOTHING;
 END IF;

 WITH live AS MATERIALIZED (
   SELECT * FROM private.graded_live_v2 WHERE language=p_language ORDER BY goal LIMIT 2000
 ), mapped AS (
   -- Family links survive reviewed editorial changes. Across languages require
   -- the identical pinned sense and Dutch situation, never just the lemma.
   SELECT l.edition,a.scene,a.session_id,a.seq,a.result,a.channel
   FROM private.graded_attempts_v2 a
   JOIN private.graded_editions_v2 src ON src.edition=a.edition
   LEFT JOIN private.graded_submissions_v2 old ON old.edition=a.edition
   JOIN live l ON l.goal=src.goal
   JOIN private.graded_submissions_v2 current_copy ON l.edition=current_copy.edition
   WHERE a.owner=actor AND (
     current_copy.family=coalesce(old.family,a.edition)
     OR (p_version=3 AND l.language<>src.language AND l.entry_id=src.entry_id
       AND l.revision_id=src.revision_id AND EXISTS (
         SELECT FROM jsonb_array_elements(src.scenes) s, jsonb_array_elements(l.scenes) t
         WHERE s->>'id'=a.scene AND t->>'id'=a.scene AND s->'role'=t->'role'
           AND s->'prompt'=t->'prompt' AND s->'answers'=t->'answers'
       )))
 ), sessions AS (
   SELECT edition,scene,session_id,
     CASE WHEN NOT bool_or(result='disputed') THEN
       max(seq) FILTER (WHERE result='wrong') END AS failed,
     CASE WHEN NOT bool_or(result='disputed') THEN
       max(seq) FILTER (WHERE result='right' AND channel<>'choice') END AS passed
   FROM mapped GROUP BY edition,scene,session_id
 ), counts AS (
   SELECT edition,scene,count(*) AS visits,
     coalesce(max(failed)>coalesce(max(passed),0),false) AS mistake
   FROM sessions GROUP BY edition,scene
 ), helpers AS (
   SELECT DISTINCT h FROM live CROSS JOIN LATERAL jsonb_array_elements(scenes) s
     CROSS JOIN LATERAL jsonb_array_elements_text(s->'helpers') h WHERE p_version=3
 ), studied AS (
   SELECT DISTINCT lower(trim(form)) AS h FROM public.words w
   CROSS JOIN LATERAL unnest(ARRAY[w.dutch_lemma,w.plural,w.conjugation->>'present',
     w.conjugation->>'simple_past',w.conjugation->>'simple_past_plural',
     w.conjugation->>'past_participle']) form
   WHERE w.user_id=actor AND w.deleted_at IS NULL AND w.repetition_count>0
     AND EXISTS (SELECT FROM helpers)
 ), changed AS (
   SELECT l.goal,to_jsonb(l) || CASE WHEN p_version=3 THEN jsonb_build_object('pin',
     jsonb_build_object('lemma',r.content->>'dutch_lemma',
       'ru',r.content#>>'{translations,ru,0}','en',r.content#>>'{translations,en,0}'))
     ELSE '{}'::jsonb END AS body
   FROM live l JOIN public.dictionary_revisions r USING(entry_id,revision_id)
   WHERE NOT (l.edition=ANY(p_known))
 )
 SELECT jsonb_build_object(
   'version',2,'owner',actor,'language',p_language,'ttl',86400,
   'active',coalesce((SELECT jsonb_agg(edition ORDER BY goal) FROM live),'[]'),
   'changed',coalesce((SELECT jsonb_agg(body ORDER BY goal) FROM changed),'[]'),
   'progress',coalesce((SELECT jsonb_agg(CASE WHEN p_version=2
      THEN to_jsonb(c)-'mistake' ELSE to_jsonb(c) END) FROM counts c),'[]')
 ) || CASE WHEN p_version=3 THEN jsonb_build_object('familiar',
    coalesce((SELECT jsonb_agg(h ORDER BY h) FROM helpers JOIN studied USING(h)),'[]'))
    ELSE '{}'::jsonb END INTO response;
 RETURN response;
END;
$$;

-- Reuse the same rolling quota and owner/attempt uniqueness as the static bank.
CREATE OR REPLACE FUNCTION public.reserve_sentence_check_v1(
  p_owner uuid, p_attempt uuid, p_revision integer, p_edition text
) RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  instant timestamptz;
  daily bigint;
  personal bigint;
  recent bigint;
BEGIN
  IF NOT EXISTS (SELECT FROM public.user_access_levels
      WHERE user_id=p_owner AND access_level='full_access') THEN
    RETURN 'forbidden';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_owner::text,851));
  IF coalesce((SELECT revision FROM private.learning_scopes WHERE owner_id=p_owner),0)
       IS DISTINCT FROM p_revision OR NOT EXISTS (
    SELECT FROM private.graded_live_v2 l WHERE p_edition='graded:'||l.edition::text
    UNION ALL
    SELECT FROM private.grammar_editions_v1 g
    JOIN public.dictionary_entries d ON d.entry_id=g.entry_id
    JOIN public.dictionary_entry_heads h ON h.entry_id=g.entry_id AND h.revision_id=g.revision_id
    JOIN public.dictionary_revisions r ON r.entry_id=g.entry_id AND r.revision_id=g.revision_id
    WHERE g.edition=p_edition AND g.withdrawn_at IS NULL
      AND d.language_code='nl' AND d.state='published'
      AND r.review_status='published' AND r.content_sha256=g.content_hash
  ) THEN RETURN 'expired'; END IF;
  IF EXISTS (SELECT FROM private.sentence_attempts_v1
      WHERE owner_id=p_owner AND attempt_id=p_attempt) THEN RETURN 'duplicate'; END IF;

  -- One short critical section across accounts. Rolling limits include failed calls.
  PERFORM pg_advisory_xact_lock(5624001, 1);
  instant := clock_timestamp();
  SELECT count(*), count(*) FILTER(WHERE owner_id=p_owner),
         count(*) FILTER(WHERE owner_id=p_owner AND reserved_at>instant-interval '1 minute')
    INTO daily, personal, recent FROM private.sentence_attempts_v1
    WHERE reserved_at>instant-interval '24 hours';
  IF daily>=200 OR personal>=20 OR recent>=5 THEN RETURN 'limit'; END IF;
  INSERT INTO private.sentence_attempts_v1(owner_id,attempt_id,reserved_at)
    VALUES(p_owner,p_attempt,instant);
  RETURN 'reserved';
END;
$$;
-- Short-lived, service-only retry receipts. No answer, cue, reference sentence
-- or feedback text. The keyed binding includes the entire request and revision.
CREATE TABLE private.graded_receipts (
 owner_id uuid NOT NULL, attempt_id uuid NOT NULL,
 binding text NOT NULL CHECK(binding ~ '^[0-9a-f]{64}$'),
 verdict jsonb,
 expires timestamptz NOT NULL DEFAULT now()+interval '20 minutes',
 PRIMARY KEY(owner_id,attempt_id),
 FOREIGN KEY(owner_id,attempt_id) REFERENCES private.sentence_attempts_v1 ON DELETE CASCADE
);
ALTER TABLE private.graded_receipts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.graded_receipts FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX graded_receipts_expiry ON private.graded_receipts(expires);

CREATE FUNCTION public.graded_sentence_v2(
 p_owner uuid,p_attempt uuid,p_revision integer,p_edition uuid,p_binding text,p_result jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 status text;
 saved jsonb;
BEGIN
 IF p_result IS NOT NULL AND (jsonb_typeof(p_result)<>'object'
    OR p_result - ARRAY['verdict','note','skill','start','end','reason'] <> '{}'
    OR octet_length(p_result::text)>256) THEN RAISE EXCEPTION 'Invalid receipt'; END IF;
 DELETE FROM private.graded_receipts WHERE expires<=now();
 status := public.reserve_sentence_check_v1(p_owner,p_attempt,p_revision,'graded:'||p_edition::text);
 IF status='reserved' THEN
   IF p_result IS NOT NULL THEN RAISE EXCEPTION 'Missing reservation'; END IF;
   INSERT INTO private.graded_receipts(owner_id,attempt_id,binding) VALUES(p_owner,p_attempt,p_binding);
 ELSIF status='duplicate' THEN
   IF p_result IS NOT NULL THEN
     UPDATE private.graded_receipts SET verdict=p_result
       WHERE owner_id=p_owner AND attempt_id=p_attempt AND binding=p_binding AND verdict IS NULL;
   END IF;
   SELECT verdict INTO saved FROM private.graded_receipts
     WHERE owner_id=p_owner AND attempt_id=p_attempt AND binding=p_binding AND expires>now();
 END IF;
 RETURN coalesce(saved,to_jsonb(status));
END $$;
REVOKE ALL ON FUNCTION public.graded_sentence_v2(uuid,uuid,integer,uuid,text,jsonb)
 FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.graded_sentence_v2(uuid,uuid,integer,uuid,text,jsonb) TO service_role;
COMMIT;
