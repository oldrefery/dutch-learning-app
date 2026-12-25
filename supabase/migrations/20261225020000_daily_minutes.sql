BEGIN;
-- Keep the last card preference for old clients. Only an explicit edit
-- changes the unit. Day boundaries belong to the learner.
ALTER TABLE private.daily_review_goals ADD COLUMN minutes smallint CHECK(minutes IN (5,10,15,30));
CREATE TABLE private.study_goals (
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 day date NOT NULL,
 cards smallint NOT NULL CHECK(cards IN (5,10,20)),
 minutes smallint CHECK(minutes IN (5,10,15,30)),
 PRIMARY KEY(owner_id,day)
);
CREATE TABLE private.study_intervals (
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 a bigint NOT NULL, b bigint NOT NULL, z smallint NOT NULL,
 PRIMARY KEY(owner_id,a,b,z)
);
ALTER TABLE private.study_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.study_intervals ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.study_goals,private.study_intervals FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.track_study_v1(p_user_id uuid,p_spans jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid();
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
 coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
  RAISE EXCEPTION 'Invalid study owner' USING ERRCODE='42501';
 END IF;
 IF octet_length(p_spans::text)>4096 OR NOT private.grammar_spans_ok(p_spans) THEN
  RAISE EXCEPTION 'Invalid study time' USING ERRCODE='23514';
 END IF;
 INSERT INTO private.study_intervals SELECT actor,(v->>0)::bigint,(v->>1)::bigint,(v->>2)::smallint
  FROM jsonb_array_elements(p_spans) v ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.track_study_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.track_study_v1(uuid,jsonb) TO authenticated;

-- Union absolute intervals first. Earlier starts win ties across devices.
-- Split each surviving portion in the recorded local offset, including DST.
CREATE FUNCTION private.study_ms(actor uuid,d date,n integer) RETURNS TABLE(day date,ms bigint)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH bounds AS (
  SELECT (d-date '1970-01-01')::bigint*86400000 AS base
 ), spans AS (
  SELECT a,b,z FROM private.study_intervals,bounds
   WHERE owner_id=actor AND a BETWEEN base-(n+1)*86400000::bigint AND base+172800000
  UNION ALL
  SELECT (v->>0)::bigint,(v->>1)::bigint,(v->>2)::smallint
   FROM private.mini_attempts_v1 m CROSS JOIN LATERAL jsonb_array_elements(m.spans) v
   WHERE m.owner_id=actor AND m.edition IS NOT NULL AND m.day BETWEEN d-n-2 AND d+2
 ), distinct_spans AS (
  SELECT DISTINCT a,b,z FROM spans
 ), clipped AS (
  SELECT greatest(a,max(b) OVER (ORDER BY a,b,z ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING))+z*60000 AS lo,
   b+z*60000 AS hi FROM distinct_spans
 ), parts AS (
  SELECT date '1970-01-01'+i::int AS local_day,least(hi,(i+1)*86400000)-greatest(lo,i*86400000) AS duration
  FROM clipped CROSS JOIN LATERAL generate_series(lo/86400000,(hi-1)/86400000) i WHERE hi>lo
 )
 SELECT local_day,sum(duration)::bigint FROM parts WHERE local_day BETWEEN d-n+1 AND d GROUP BY local_day
$$;
REVOKE ALL ON FUNCTION private.study_ms(uuid,date,integer) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.study_summary(actor uuid,d date,n integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_object(
 'minutes',(SELECT minutes FROM private.daily_review_goals WHERE owner_id=actor),
 'time',coalesce((SELECT jsonb_object_agg(day,ms) FROM private.study_ms(actor,d,n)),'{}'),
 'goals',coalesce((SELECT jsonb_object_agg(day,jsonb_build_object('cards',cards,'minutes',minutes))
  FROM (SELECT * FROM private.study_goals WHERE owner_id=actor AND day<=d ORDER BY day DESC LIMIT n+1) g),'{}'),
 'grammarToday',EXISTS(SELECT FROM private.mini_attempts_v1 WHERE owner_id=actor AND day=d AND channel IS NOT NULL
   AND result IN ('wrong','right','helped','corrected','revealed','target')))
$$;
REVOKE ALL ON FUNCTION private.study_summary(uuid,date,integer) FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.save_study_goal(actor uuid,d date,c integer,m integer) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE old_cards smallint; old_minutes smallint;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended(actor::text,859));
 SELECT target,minutes INTO old_cards,old_minutes FROM private.daily_review_goals WHERE owner_id=actor;
 old_cards:=coalesce(old_cards,5);
 IF NOT EXISTS(SELECT FROM private.study_goals WHERE owner_id=actor) THEN
  INSERT INTO private.study_goals VALUES(actor,date '1970-01-01',old_cards,old_minutes);
 END IF;
 INSERT INTO private.daily_review_goals(owner_id,target,minutes) VALUES(actor,coalesce(c,old_cards),m)
  ON CONFLICT(owner_id) DO UPDATE SET target=excluded.target,minutes=excluded.minutes;
 INSERT INTO private.study_goals VALUES(actor,d,coalesce(c,old_cards),m)
  ON CONFLICT(owner_id,day) DO UPDATE SET cards=excluded.cards,minutes=excluded.minutes;
END $$;
REVOKE ALL ON FUNCTION private.save_study_goal(uuid,date,integer,integer) FROM PUBLIC,anon,authenticated;

-- The first attempt owns the denominator. A later dispute removes the task.
CREATE FUNCTION private.grammar_totals(actor uuid,d date,n integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH ranked AS (
 SELECT m.*,row_number() OVER w AS rn,
 EXISTS(SELECT FROM private.grammar_opened_v1 o WHERE o.owner_id=actor AND o.edition=m.edition AND o.opened_on=m.day) AS reserved,
 bool_or(result='disputed') OVER entire AS disputed,
 bool_or(result='corrected') OVER entire AS corrected,
 bool_or(help>0 OR result IN ('revealed','helped')) OVER entire AS helped
 FROM private.mini_attempts_v1 m
 WHERE owner_id=actor AND channel IS NOT NULL AND day BETWEEN d-n AND d+1
 WINDOW entire AS (PARTITION BY session_id,step), w AS (PARTITION BY session_id,step ORDER BY attempt,received_at,id)
 ), tasks AS (
 SELECT *,attempt=1 AND help=0 AND channel IN ('gap','writing') AND result IN ('right','wrong','target') AS solo
 FROM ranked WHERE rn=1 AND NOT disputed AND day BETWEEN d-n+1 AND d AND result NOT IN ('skipped','unchecked','corrected')
 ), by_skill AS (
 SELECT skill,count(*) AS total,count(*) FILTER(WHERE solo) AS tries,count(*) FILTER(WHERE solo AND result='right') AS right_first
 FROM tasks GROUP BY skill HAVING count(DISTINCT (edition,phase)) FILTER(WHERE solo)>=2
 )
 SELECT jsonb_build_object('total',count(*),'tries',count(*) FILTER(WHERE solo),
  'first',count(*) FILTER(WHERE solo AND result='right'),'help',count(*) FILTER(WHERE helped),
  'corrected',count(*) FILTER(WHERE corrected),'weekly',count(*) FILTER(WHERE phase='transfer' AND reserved AND solo),
  'transfer',count(*) FILTER(WHERE phase='transfer' AND reserved AND solo AND result='right'),
  'skills',coalesce((SELECT jsonb_agg(by_skill ORDER BY skill) FROM by_skill),'[]')) FROM tasks
$$;
REVOKE ALL ON FUNCTION private.grammar_totals(uuid,date,integer) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION public.daily_review_goal_v1(p_user_id uuid, p_day date, p_target integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id
    OR coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid goal owner' USING ERRCODE='42501';
  END IF;
  IF p_day IS NULL OR NOT isfinite(p_day) THEN RAISE EXCEPTION 'Invalid day'; END IF;
  IF p_target IS NOT NULL THEN
    PERFORM private.save_study_goal(actor,p_day,p_target,NULL);
  END IF;
  RETURN jsonb_build_object(
    'target',coalesce((SELECT target FROM private.daily_review_goals WHERE owner_id=actor),5),
    'study',private.study_summary(actor,p_day,7),
    'days',coalesce((SELECT jsonb_object_agg(d,ids) FROM (
      SELECT coalesce(review_date,(reviewed_at AT TIME ZONE 'UTC')::date) d,
        jsonb_agg(DISTINCT word_id) ids
      FROM public.review_events
      WHERE user_id=actor AND (review_date BETWEEN p_day-6 AND p_day
        OR (review_date IS NULL AND (reviewed_at AT TIME ZONE 'UTC')::date BETWEEN p_day-6 AND p_day))
      GROUP BY 1
    ) grouped),'{}'::jsonb));
END $$;



CREATE FUNCTION public.set_daily_minutes_v1(p_user_id uuid,p_day date,p_minutes integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF p_user_id IS NULL OR auth.uid() IS DISTINCT FROM p_user_id OR
 coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
  RAISE EXCEPTION 'Invalid goal owner' USING ERRCODE='42501';
 END IF;
 IF p_day IS NULL OR p_day NOT BETWEEN current_date-1 AND current_date+1 OR p_minutes IS NULL THEN
  RAISE EXCEPTION 'Invalid day or goal' USING ERRCODE='23514';
 END IF;
 PERFORM private.save_study_goal(p_user_id,p_day,NULL,p_minutes);
 RETURN public.daily_review_goal_v1(p_user_id,p_day);
END $$;
REVOKE ALL ON FUNCTION public.set_daily_minutes_v1(uuid,date,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.set_daily_minutes_v1(uuid,date,integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.learning_insights_v1(p_user_id uuid, p_day date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
     coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid insights owner' USING ERRCODE='42501';
  END IF;
  IF p_day IS NULL OR p_day NOT BETWEEN current_date-1 AND current_date+1 THEN
    RAISE EXCEPTION 'Invalid insights date';
  END IF;
  RETURN (
    WITH dated AS (
      SELECT e.word_id, e.event_id, e.reviewed_at, e.assessment, e.review_mode,
        coalesce(e.review_date,(e.reviewed_at AT TIME ZONE 'UTC')::date) AS day
      FROM public.effective_review_events e WHERE e.user_id=actor
    ), attempts AS (
      SELECT *,lag(day) OVER (PARTITION BY word_id ORDER BY day,reviewed_at,event_id) AS prior
      FROM dated WHERE day<=p_day
    ), recent AS MATERIALIZED (
      SELECT * FROM attempts WHERE day>=p_day-59
    ), activity AS (
      SELECT day,count(DISTINCT word_id) AS reviews,
        count(*) FILTER (WHERE prior IS NULL) AS started
      FROM recent GROUP BY day
    ), delayed AS (
      -- A later retry on the same day cannot erase a miss. Credit the most
      -- recent qualifying test per card in either trailing window (7 or 30).
      SELECT DISTINCT ON (word_id) word_id,day,assessment
      FROM recent WHERE day>=p_day-29 AND day-prior>=7
        AND review_mode IN ('meaning-recall','dutch-production')
      ORDER BY word_id,day DESC
    ), checks AS (
      SELECT day,count(*) AS checked,
        count(*) FILTER (WHERE assessment IN ('good','easy')) AS remembered
      FROM delayed GROUP BY day
    )
    SELECT jsonb_build_object(
      'target',coalesce((SELECT target FROM private.daily_review_goals WHERE owner_id=actor),5),
      'study',private.study_summary(actor,p_day,30),
      'grammar',jsonb_build_object('7',private.grammar_totals(actor,p_day,7),'30',private.grammar_totals(actor,p_day,30)),
      'activity',coalesce(jsonb_agg(jsonb_build_object(
        'day',a.day,'reviews',a.reviews,'started',a.started,
        'checked',coalesce(c.checked,0),'remembered',coalesce(c.remembered,0)
      ) ORDER BY a.day),'[]'::jsonb)
    ) FROM activity a LEFT JOIN checks c USING (day)
  );
END;
$$;

CREATE OR REPLACE VIEW private.due_review_reminders AS
SELECT r.id, clock.local_now::date AS day
FROM private.web_review_reminders r LEFT JOIN private.daily_review_goals pref ON pref.owner_id=r.owner_id
CROSS JOIN LATERAL (SELECT now() AT TIME ZONE r.zone AS local_now) clock
WHERE (lease_until IS NULL OR lease_until<=now())
  AND sent_day IS DISTINCT FROM clock.local_now::date
  AND clock.local_now-(clock.local_now::date+r.local_time) BETWEEN interval '0' AND interval '65 minutes'
  AND date_trunc('minute',r.updated_at AT TIME ZONE r.zone)<=clock.local_now::date+r.local_time
  AND CASE WHEN pref.minutes IS NOT NULL THEN
    coalesce((SELECT ms FROM private.study_ms(r.owner_id,clock.local_now::date,1)),0)<pref.minutes*60000
   ELSE (SELECT count(DISTINCT e.word_id) FROM public.review_events e
    WHERE e.user_id=r.owner_id AND e.review_date=clock.local_now::date)
    < coalesce(pref.target,5) END;

ALTER TABLE private.daily_practice_events
 ADD COLUMN minutes smallint CHECK(minutes IN (5,10,15,30)),
 DROP CONSTRAINT daily_practice_events_action_check,
 ADD CHECK(action IN ('plan_started','skills_finished','review_finished','goal_changed',
 'reminder_enabled','reminder_disabled','reminder_opened','quick_started','quick_finished',
 'theme_started','theme_finished','grammar_started','grammar_finished'));
CREATE OR REPLACE FUNCTION public.record_daily_practice_v1(p_user_id uuid, p_day date, p_platform text, p_action text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
   coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
   RAISE EXCEPTION 'Invalid daily practice owner' USING ERRCODE='42501';
 END IF;
 IF p_day IS NULL OR p_day NOT BETWEEN current_date-1 AND current_date+1 THEN
   RAISE EXCEPTION 'Invalid day';
 END IF;
 INSERT INTO private.daily_practice_events(owner_id,day,platform,action,target,minutes)
 VALUES(actor,p_day,p_platform,p_action,coalesce((SELECT target FROM private.daily_review_goals WHERE owner_id=actor),5),(SELECT minutes FROM private.daily_review_goals WHERE owner_id=actor))
 ON CONFLICT DO NOTHING;
 RETURN true;
END $$;

NOTIFY pgrst,'reload schema';
COMMIT;
