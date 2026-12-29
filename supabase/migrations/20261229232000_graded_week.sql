BEGIN;
SET LOCAL lock_timeout='3s';

-- Only a newly delivered, timestamped v3 event can seed a week. Older
-- clients still contribute exposures, never retroactive baselines.
ALTER TABLE private.graded_attempts_v2 ADD COLUMN study_zone text,
 ADD COLUMN answered_at timestamptz;
CREATE INDEX graded_history_day ON private.graded_attempts_v2(owner,received_at);

CREATE TABLE private.graded_week_v1 (
 owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 baseline uuid NOT NULL,
 edition uuid NOT NULL REFERENCES private.graded_editions_v2,
 ticket uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
 profile_revision integer NOT NULL,
 issued timestamptz NOT NULL DEFAULT clock_timestamp(),
 submitted timestamptz,
 result text CHECK(result IN ('right','wrong','assisted','skipped','disputed')),
 platform text CHECK(platform IN ('web','ios','android')),
 PRIMARY KEY(owner,edition),
 FOREIGN KEY(owner,baseline) REFERENCES private.graded_attempts_v2(owner,id) ON DELETE CASCADE
);
ALTER TABLE private.graded_week_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.graded_week_v1 FROM PUBLIC,anon,authenticated,service_role;

CREATE VIEW private.graded_start_v1 AS
 SELECT DISTINCT ON (a.owner,a.edition)
 a.owner,a.id AS baseline,a.edition,e.goal,e.language,e.target,e.entry_id,e.revision_id,
 a.scene,a.channel,a.result AS initial,a.study_zone AS zone,
 timezone(a.study_zone,a.answered_at)::date AS d0
 FROM private.graded_attempts_v2 a JOIN private.graded_editions_v2 e USING(edition)
 WHERE a.answered_at IS NOT NULL AND a.help=0 AND a.attempt=1
   AND a.channel='gap' AND a.result IN ('right','wrong')
   AND e.scenes @> jsonb_build_array(jsonb_build_object('id',a.scene,'format','word'))
   AND NOT EXISTS (SELECT FROM private.graded_attempts_v2 b WHERE b.owner=a.owner
     AND b.edition=a.edition AND b.scene=a.scene AND b.session_id=a.session_id
     AND (b.result='disputed' OR (b.seq<a.seq AND
        (b.result<>'seen' OR b.attempt>0 OR b.help>0))))
 ORDER BY a.owner,a.edition,a.answered_at,a.seq;

-- Derive the calendar day from an instant, including the two DST transitions.
CREATE FUNCTION private.graded_day_v1(z text,instant timestamptz) RETURNS date
 LANGUAGE sql STABLE SET search_path='' AS $$ SELECT timezone(z,instant)::date $$;

-- Use the same sense and goal across clients, including ordinary Review.
-- If an older mini session cannot be attributed, defer the test that day.
CREATE FUNCTION private.graded_exposed_v1(b private.graded_start_v1, until_at timestamptz)
 RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 WITH d AS (SELECT private.graded_day_v1(b.zone,until_at) AS today),
 cards AS (SELECT w.word_id,w.last_reviewed_at FROM public.words w
   WHERE w.user_id=b.owner AND w.dictionary_entry_id=b.entry_id)
 SELECT EXISTS (
   SELECT FROM private.graded_attempts_v2 a JOIN private.graded_editions_v2 e USING(edition),d
    WHERE a.owner=b.owner AND (e.goal=b.goal OR e.entry_id=b.entry_id)
    AND a.received_at>=timezone(b.zone,d.today::timestamp) AND a.received_at<=until_at
   UNION ALL SELECT FROM cards c,d WHERE c.last_reviewed_at<=until_at
    AND private.graded_day_v1(b.zone,c.last_reviewed_at)=today
   UNION ALL SELECT FROM cards c JOIN private.teacher_attempts_v1 t USING(word_id),d
    WHERE t.owner_id=b.owner AND to_timestamp(t.occurred/1000.0)<=until_at
      AND private.graded_day_v1(b.zone,to_timestamp(t.occurred/1000.0))=today
   UNION ALL SELECT FROM cards JOIN private.spelling_practice_days s USING(word_id),d
    WHERE s.user_id=b.owner AND s.day=today
   UNION ALL SELECT FROM private.skill_practice_days s,d WHERE s.user_id=b.owner AND s.day=today
    AND (s.article_word IN (SELECT word_id FROM cards) OR s.skill_id=b.goal OR s.skill_id LIKE '%:'||b.goal)
   UNION ALL SELECT FROM private.preposition_observations_v2 p,d
    WHERE p.owner_id=b.owner AND p.goal=b.goal AND p.day=today
   UNION ALL SELECT FROM private.present_attempts_v1 p,d WHERE p.owner_id=b.owner
    AND (p.goal=b.goal OR b.target='present') AND p.received_at<=until_at
    AND private.graded_day_v1(b.zone,p.received_at)=today
   UNION ALL SELECT FROM private.mini_attempts_v1 m LEFT JOIN private.grammar_editions_v1 g USING(edition),d
    WHERE m.owner_id=b.owner AND (g.goal=b.goal OR g.entry_id=b.entry_id OR g.edition IS NULL)
    AND m.received_at<=until_at AND private.graded_day_v1(b.zone,m.received_at)=today
 )
$$;

-- No data from a reservation crosses to the client during discovery.
CREATE FUNCTION private.graded_admit_v1(actor uuid,lang text,skill text,s jsonb)
 RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 WITH scope AS (
 SELECT coalesce(l.profile,'{"mode":"guided","language":"ru","topics":{"present":2,"articles":2,"spelling":2,"prepositions":2}}'::jsonb) p,
   l.course c FROM (SELECT 1) x LEFT JOIN private.learning_scopes l ON l.owner_id=actor
 )
 SELECT lang=p->>'language' AND s->>'format'='word' AND
  (p->>'mode'='open' OR NOT EXISTS (
   SELECT FROM (SELECT jsonb_array_elements_text(s->'requires') k UNION SELECT skill UNION SELECT 'spelling') keys
    WHERE coalesce(p->'topics'->>k,c->'skills'->>k,'0')<>'2'))
 AND NOT EXISTS (
    SELECT FROM jsonb_array_elements_text(s->'helpers') h
    WHERE NOT (coalesce(p#>>'{topics,articles}','0')='2' AND lower(h) IN ('de','het','een'))
      AND NOT (coalesce(p#>>'{topics,present}','0')='2' AND lower(h)=ANY(string_to_array(
        'ik jij je u hij zij ze we wij jullie ben bent is zijn heb hebt heeft hebben',' ')))
      AND NOT EXISTS (
       SELECT FROM public.words w CROSS JOIN LATERAL unnest(ARRAY[w.dutch_lemma,w.plural,
        w.conjugation->>'present',w.conjugation->>'simple_past',w.conjugation->>'simple_past_plural',
        w.conjugation->>'past_participle']) form
       WHERE w.user_id=actor AND w.deleted_at IS NULL AND w.repetition_count>0
         AND lower(trim(form))=lower(trim(h))))
 FROM scope
$$;

-- Catch reused masks, equivalent filled variants and high token overlap,
-- including earlier editions and the other support language.
CREATE FUNCTION private.graded_fresh_v1(actor uuid,s jsonb)
 RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 WITH prior AS (
  SELECT x AS scene FROM private.graded_week_v1 w JOIN private.graded_editions_v2 e USING(edition)
    JOIN private.graded_reserves_v2 r USING(reserve_id) CROSS JOIN LATERAL jsonb_array_elements(r.scenes) x
    WHERE w.owner=actor
  UNION SELECT x FROM private.graded_attempts_v2 a JOIN private.graded_editions_v2 e USING(edition)
    CROSS JOIN LATERAL jsonb_array_elements(e.scenes) x WHERE a.owner=actor AND x->>'id'=a.scene
 ), masks AS (
   SELECT scene,regexp_split_to_array(lower(trim(scene->>'prompt')),'[^[:alnum:]]+') old_tokens,
     regexp_split_to_array(lower(trim(s->>'prompt')),'[^[:alnum:]]+') new_tokens FROM prior
 )
 SELECT NOT EXISTS (SELECT FROM masks m WHERE EXISTS (
   SELECT FROM private.graded_keys_v2(jsonb_build_array(m.scene)) a
     JOIN private.graded_keys_v2(jsonb_build_array(s)) b USING(phrase))
   OR (SELECT count(*) FROM (SELECT unnest(old_tokens) INTERSECT SELECT unnest(new_tokens)) t
       WHERE unnest<>'') >= 0.8 * greatest(cardinality(array_remove(old_tokens,'')),cardinality(array_remove(new_tokens,''))))
$$;

CREATE VIEW private.graded_weekly_metrics_v1 AS
 WITH paired AS (
 SELECT b.*,w.issued,w.submitted,w.platform,
  CASE WHEN w.submitted IS NULL THEN 'unanswered'
       WHEN NOT EXISTS (SELECT FROM private.graded_live_v2 l WHERE l.edition=b.edition)
         OR w.baseline<>b.baseline THEN 'expired'
       WHEN w.result NOT IN ('right','wrong') THEN w.result
       WHEN private.graded_day_v1(b.zone,w.submitted)-b.d0=7 THEN 'd7'
       ELSE 'late' END AS cohort,
  w.result AS first_result,
  w.result='wrong' AND (SELECT count(DISTINCT private.graded_day_v1(b.zone,a.received_at))>=2
    FROM private.graded_attempts_v2 a WHERE a.owner=b.owner AND a.edition=b.edition
     AND a.channel='choice' AND a.result='right' AND a.received_at<w.issued
     AND NOT EXISTS (SELECT FROM private.graded_attempts_v2 x WHERE x.owner=b.owner
       AND x.session_id=a.session_id AND x.edition=a.edition AND x.scene=a.scene AND x.result='disputed'))
    AS recognized_before_miss
 FROM private.graded_start_v1 b LEFT JOIN private.graded_week_v1 w USING(owner,edition))
 SELECT paired.*,CASE WHEN cohort IN ('d7','late') THEN first_result='right' END AS correct,
   cohort IN ('d7','late') AND recognized_before_miss AS recognition_gap FROM paired;
REVOKE ALL ON private.graded_start_v1, private.graded_weekly_metrics_v1 FROM PUBLIC,anon,authenticated,service_role;
REVOKE ALL ON FUNCTION private.graded_exposed_v1(private.graded_start_v1,timestamptz),
 private.graded_day_v1(text,timestamptz),private.graded_admit_v1(uuid,text,text,jsonb),
 private.graded_fresh_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.graded_week_v1(p_user_id uuid,p_request jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := auth.uid();
 op text := p_request->>'op';
 lang text := p_request->>'language';
 rev integer;
 stamp text := p_request->>'zone';
 response jsonb;
 last_seq bigint;
 candidate record;
 w private.graded_week_v1;
 now_at timestamptz;
 outcome text;
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
   coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true'
 THEN RAISE EXCEPTION 'Invalid learner' USING ERRCODE='42501'; END IF;
 IF op IS NULL OR op NOT IN ('sync','offer','claim','validate','submit')
    OR lang IS NULL OR lang NOT IN ('ru','en') OR octet_length(p_request::text)>260000
 THEN RAISE EXCEPTION 'Invalid weekly request' USING ERRCODE='22023'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,851));
 IF op='sync' THEN
   SELECT coalesce(max(seq),0) INTO last_seq FROM private.graded_attempts_v2 WHERE owner=actor;
   response := public.grammar_catalog_v2(actor,3,lang,
    ARRAY(SELECT jsonb_array_elements_text(p_request->'known')::uuid),p_request->'events');
   IF EXISTS (SELECT FROM pg_catalog.pg_timezone_names WHERE name=stamp) THEN
     UPDATE private.graded_attempts_v2 a SET study_zone=stamp,
       answered_at=to_timestamp((p_request->'times'->>a.id::text)::bigint/1000.0)
       WHERE a.owner=actor AND a.seq>last_seq AND a.channel='gap'
        AND EXISTS (SELECT FROM private.graded_live_v2 l, jsonb_array_elements(l.scenes) s
          WHERE l.edition=a.edition AND s->>'id'=a.scene
            AND private.graded_admit_v1(actor,lang,l.target,s))
        AND a.id IN (SELECT (e->>'id')::uuid FROM jsonb_array_elements(p_request->'events') e)
        AND (p_request->'times'->>a.id::text) ~ '^[0-9]{13}$'
        AND (p_request->'times'->>a.id::text)::bigint
            BETWEEN extract(epoch FROM now()-interval '5 minutes')*1000
                AND extract(epoch FROM now()+interval '10 seconds')*1000;
   END IF;
   RETURN response;
 END IF;
 SELECT coalesce((SELECT revision FROM private.learning_scopes WHERE owner_id=actor),0) INTO rev;
 IF rev IS DISTINCT FROM (p_request->>'revision')::integer THEN RETURN NULL; END IF;
 IF op<>'offer' THEN
   PERFORM p.edition FROM private.graded_releases_v2 p
    JOIN private.graded_editions_v2 e USING(edition) JOIN public.dictionary_entries d USING(entry_id)
    WHERE p.edition=(p_request->>'edition')::uuid FOR SHARE OF d,p;
 END IF;
 now_at:=clock_timestamp();
 IF op IN ('validate','submit') THEN
   SELECT * INTO w FROM private.graded_week_v1 t WHERE t.owner=actor AND t.ticket=(p_request->>'ticket')::uuid
     AND t.edition=(p_request->>'edition')::uuid AND t.profile_revision=rev;
   IF NOT FOUND OR NOT EXISTS (
     SELECT FROM private.graded_start_v1 b JOIN private.graded_live_v2 l USING(edition)
      WHERE b.owner=actor AND b.baseline=w.baseline AND b.language=lang
      AND private.graded_day_v1(b.zone,now_at)=private.graded_day_v1(b.zone,w.issued)
      AND EXISTS (SELECT FROM private.graded_editions_v2 e JOIN private.graded_reserves_v2 r USING(reserve_id)
        WHERE e.edition=b.edition AND private.graded_admit_v1(actor,lang,l.target,r.scenes->0))
      AND (w.submitted IS NOT NULL OR NOT private.graded_exposed_v1(b,now_at)))
   THEN RETURN NULL; END IF;
   IF op='validate' THEN RETURN 'true'; END IF;
   outcome:=p_request->>'result';
   IF outcome IS NULL OR outcome NOT IN ('right','wrong','helped','revealed','skipped','disputed','corrected')
      OR NOT private.grammar_spans_ok(coalesce(p_request->'spans','[]'))
   THEN RETURN NULL; END IF;
   IF w.result IS NULL OR outcome='disputed' THEN
     UPDATE private.graded_week_v1 SET submitted=coalesce(submitted,now_at),
       platform=coalesce(platform,p_request->>'platform'),result=CASE
         WHEN outcome IN ('disputed','skipped') THEN outcome
         WHEN outcome IN ('right','wrong') AND p_request->>'attempt'='1'
           AND p_request->>'help'='0' THEN outcome ELSE 'assisted' END
       WHERE ticket=w.ticket;
   END IF;
   INSERT INTO private.study_intervals(owner_id,a,b,z)
   SELECT actor,(v->>0)::bigint,(v->>1)::bigint,(v->>2)::smallint
   FROM jsonb_array_elements(p_request->'spans') v ON CONFLICT DO NOTHING;
   RETURN 'true';
 END IF;

 FOR candidate IN
   SELECT b.*,r.scenes->0 AS reserve,l.scenes,prior.result,prior.submitted,
     private.graded_day_v1(b.zone,now_at)-b.d0 AS age
   FROM private.graded_start_v1 b JOIN private.graded_live_v2 l USING(edition)
     JOIN private.graded_editions_v2 e USING(edition) JOIN private.graded_reserves_v2 r USING(reserve_id)
     LEFT JOIN private.graded_week_v1 prior ON prior.owner=b.owner AND prior.edition=b.edition
   WHERE b.owner=actor AND b.language=lang
      AND (op='offer' OR b.edition=(p_request->>'edition')::uuid)
      AND ((prior.ticket IS NULL AND (private.graded_day_v1(b.zone,now_at)-b.d0 IN (1,3)
        OR private.graded_day_v1(b.zone,now_at)-b.d0>=7))
        OR (prior.result='wrong' AND NOT EXISTS (SELECT FROM private.graded_attempts_v2 a
          WHERE a.owner=actor AND a.edition=b.edition AND a.received_at>prior.submitted
           AND a.result IN ('right','corrected','helped','skipped','revealed'))))
      AND NOT private.graded_exposed_v1(b,now_at)
   ORDER BY (private.graded_day_v1(b.zone,now_at)-b.d0=7) DESC, b.d0,b.edition
 LOOP
   response:=jsonb_build_object('edition',candidate.edition,'day',candidate.age,
    'kind',CASE WHEN candidate.result='wrong' THEN 'retry'
                WHEN candidate.age>=7 THEN 'transfer' ELSE 'review' END);
   IF op='claim' AND (p_request->'offer') IS DISTINCT FROM response THEN RETURN NULL; END IF;
   IF response->>'kind'<>'transfer' THEN
     SELECT x->>'id' AS id INTO stamp FROM jsonb_array_elements(candidate.scenes) x
      WHERE private.graded_admit_v1(actor,lang,candidate.target,x)
      ORDER BY (x->>'id'=candidate.scene)=(candidate.age=3) DESC LIMIT 1;
     IF stamp IS NULL THEN CONTINUE; END IF;
     IF op='offer' THEN RETURN response; END IF;
     RETURN response || jsonb_build_object('scene',stamp);
   END IF;
   IF NOT private.graded_admit_v1(actor,lang,candidate.target,candidate.reserve)
      OR NOT private.graded_fresh_v1(actor,candidate.reserve) THEN CONTINUE; END IF;
   IF op='offer' THEN RETURN response; END IF;
   INSERT INTO private.graded_week_v1(owner,baseline,edition,profile_revision,issued)
    VALUES(actor,candidate.baseline,candidate.edition,rev,now_at)
    ON CONFLICT DO NOTHING RETURNING * INTO w;
   IF NOT FOUND THEN RETURN NULL; END IF;
   RETURN response || jsonb_build_object('ticket',w.ticket,'scene',candidate.reserve);
 END LOOP;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.graded_week_v1(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.graded_week_v1(uuid,jsonb) TO authenticated;
COMMIT;
