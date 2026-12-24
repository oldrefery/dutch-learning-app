BEGIN;
-- Nullable for old installations. A legacy row is never upgraded to an
-- unassisted first answer just because its result happened to be right.
ALTER TABLE private.mini_attempts_v1
 ADD COLUMN channel text CHECK(channel IN ('choice','gap','repair','blocks','writing')),
 ADD COLUMN skill text CHECK(skill IN ('article','preposition','form','meaning','order','spelling','free')),
 ADD COLUMN diagnostic boolean NOT NULL DEFAULT false,
 ADD COLUMN spans jsonb,
 DROP CONSTRAINT mini_attempts_v1_step_check,
 ADD CONSTRAINT mini_attempts_v1_step_check CHECK(step BETWEEN 1 AND CASE WHEN diagnostic THEN 15 ELSE 4 END),
 ADD CONSTRAINT progression_context CHECK(
   (channel IS NULL AND skill IS NULL AND NOT diagnostic AND spans IS NULL)
   OR (channel IS NOT NULL AND edition IS NOT NULL AND skill IS NOT NULL
       AND (channel='writing')=(kind IN ('translate','understand','targeted','compose'))
       AND (NOT diagnostic OR (phase<>'transfer' AND channel<>'writing'))
       AND (phase<>'transfer' OR channel='gap'))
 );
CREATE INDEX mini_progress_days ON private.mini_attempts_v1(owner_id,day DESC) WHERE edition IS NOT NULL;

CREATE TABLE private.grammar_opened_v1 (
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 edition text NOT NULL REFERENCES private.grammar_editions_v1(edition),
 opened_on date NOT NULL,
 PRIMARY KEY(owner_id,edition)
);
ALTER TABLE private.grammar_opened_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.grammar_opened_v1 FROM PUBLIC,anon,authenticated;

-- Only bounded epoch millisecond ranges and the local offset in minutes.
CREATE FUNCTION private.grammar_spans_ok(value jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 s jsonb;
 a bigint;
 b bigint;
 prev bigint := 0;
BEGIN
 IF jsonb_typeof(value) IS DISTINCT FROM 'array' OR jsonb_array_length(value)>32 THEN RETURN false; END IF;
 FOR s IN SELECT * FROM jsonb_array_elements(value) LOOP
   IF s::text !~ '^\[[0-9]{13}, [0-9]{13}, -?[0-9]{1,3}\]$' THEN RETURN false; END IF;
   a := (s->>0)::bigint;
   b := (s->>1)::bigint;
   IF a<prev OR a<1767225600000 OR b-a NOT BETWEEN 1 AND 3600000
      OR b>extract(epoch FROM now())*1000+300000 OR (s->>2)::int NOT BETWEEN -720 AND 840 THEN
     RETURN false;
   END IF;
   prev := b;
 END LOOP;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION private.grammar_spans_ok(jsonb) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.sync_mini_lessons_v1(p_user_id uuid, p_events jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 actor uuid := auth.uid();
 e jsonb;
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
   coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
   RAISE EXCEPTION 'Invalid practice owner' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR octet_length(p_events::text)>128000 OR jsonb_array_length(p_events)>100 THEN
   RAISE EXCEPTION 'Invalid practice batch' USING ERRCODE='23514';
 END IF;
 FOR e IN SELECT value FROM jsonb_array_elements(p_events) LOOP
   IF jsonb_typeof(e)<>'object'
      OR (e ? 'edition') IS DISTINCT FROM (e ? 'phase')
      OR (e ? 'edition' AND (jsonb_typeof(e->'edition') <> 'string' OR jsonb_typeof(e->'phase') <> 'string')) OR (e ? 'spans' AND NOT private.grammar_spans_ok(e->'spans'))
      OR (e ? 'diagnostic' AND jsonb_typeof(e->'diagnostic')<>'boolean')
      OR e-ARRAY['id','session','day','version','step','kind','attempt','help','matched','result','platform','edition','phase','channel','skill','diagnostic','spans']<>'{}'::jsonb
      OR e->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR (e->>'day')::date NOT BETWEEN date '2026-01-01' AND current_date+1 THEN
     RAISE EXCEPTION 'Invalid practice event' USING ERRCODE='23514';
   END IF;
   INSERT INTO private.mini_attempts_v1(owner_id,id,session_id,version,step,kind,attempt,help,matched,result,platform,day,edition,phase,channel,skill,diagnostic,spans)
    VALUES(actor,(e->>'id')::uuid,(e->>'session')::uuid,(e->>'version')::smallint,(e->>'step')::smallint,e->>'kind',
      (e->>'attempt')::smallint,(e->>'help')::smallint,(e->>'matched')::smallint,e->>'result',e->>'platform',(e->>'day')::date,e->>'edition',e->>'phase',
      e->>'channel',e->>'skill',coalesce((e->>'diagnostic')::boolean,false),e->'spans')
    ON CONFLICT(owner_id,id) DO NOTHING;
 END LOOP;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_mini_lessons_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_mini_lessons_v1(uuid,jsonb) TO authenticated;


-- The only write during a read is an explicit reservation, immediately
-- before opening one transfer. Serialize against profile changes, including
-- revision zero. An interrupted or duplicated launch cannot reissue it.
CREATE FUNCTION public.grammar_progress_v1(p_user_id uuid,p_day date,p_revision integer,p_claim text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := auth.uid();
 live text[];
 history jsonb;
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
   coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
   RAISE EXCEPTION 'Invalid practice owner' USING ERRCODE='42501';
 END IF;
 IF p_day IS NULL OR abs(p_day-current_date)>1 THEN
   RAISE EXCEPTION 'Invalid local day' USING ERRCODE='23514';
 END IF;
 IF p_claim IS NOT NULL THEN
   PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,851));
 END IF;
 IF coalesce((SELECT revision FROM private.learning_scopes WHERE owner_id=actor),0) IS DISTINCT FROM p_revision THEN
   RETURN NULL;
 END IF;
 live := public.grammar_catalog_v1();
 IF p_claim IS NOT NULL THEN
   INSERT INTO private.grammar_opened_v1(owner_id,edition,opened_on)
    SELECT actor,p_claim,p_day WHERE p_claim=ANY(live)
     AND NOT EXISTS(SELECT FROM private.mini_attempts_v1
       WHERE owner_id=actor AND edition=p_claim AND phase='transfer')
     AND EXISTS(SELECT FROM private.mini_attempts_v1 m
       WHERE m.owner_id=actor AND m.edition=p_claim AND m.channel IS NOT NULL
         AND m.day BETWEEN p_day-120 AND p_day-7 AND m.phase<>'transfer'
         AND m.result IN ('wrong','right','revealed','helped','target')
         AND NOT EXISTS(SELECT FROM private.mini_attempts_v1 d WHERE d.owner_id=actor
            AND d.session_id=m.session_id AND d.step=m.step AND d.result='disputed'))
    ON CONFLICT DO NOTHING;
   RETURN to_jsonb(FOUND);
 END IF;
 SELECT coalesce(jsonb_agg(r),'[]') INTO history FROM (
   SELECT id,session_id AS session,step,day,kind,phase,edition,help,attempt,result,channel,skill,diagnostic,spans
   FROM private.mini_attempts_v1 WHERE owner_id=actor AND edition=ANY(live)
     AND day BETWEEN p_day-120 AND p_day+1
   ORDER BY day DESC,received_at DESC,id LIMIT 1601
 ) r;
 RETURN jsonb_build_object('version',1,'owner',actor,'day',p_day,'revision',p_revision,
   'opened',ARRAY(SELECT edition FROM private.grammar_opened_v1 WHERE owner_id=actor AND edition=ANY(live)
      UNION SELECT edition FROM private.mini_attempts_v1 WHERE owner_id=actor AND edition=ANY(live) AND phase='transfer'),
   -- Existing schedules are read-only signals. Never infer a first answer
   -- from the daily rollups or include card identifiers or examples.
   'recent',(SELECT coalesce(jsonb_object_agg(goal,last_day),'{}') FROM (
     SELECT goal,max(day) last_day FROM (
       SELECT goal,day FROM private.present_attempts_v1
        WHERE owner_id=actor AND day BETWEEN p_day-6 AND p_day AND result<>'opened'
       UNION ALL
       SELECT 'listen',day FROM private.skill_practice_days
        WHERE user_id=actor AND skill_id='prepositions:luisteren-naar' AND day BETWEEN p_day-6 AND p_day
       UNION ALL
       SELECT 'listen',last_day FROM private.preposition_goals_v2
        WHERE owner_id=actor AND goal='luisteren-naar' AND last_day BETWEEN p_day-6 AND p_day
     ) visits GROUP BY goal
   ) activity),
   'events',CASE WHEN jsonb_array_length(history)<=1600 THEN history END);
END;
$$;
REVOKE ALL ON FUNCTION public.grammar_progress_v1(uuid,date,integer,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.grammar_progress_v1(uuid,date,integer,text) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
