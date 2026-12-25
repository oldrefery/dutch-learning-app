BEGIN;
-- Only a coarse group at receipt. Never infer historical settings from
-- today's profile. Offline uploads reflect settings when they arrive.
ALTER TABLE private.daily_practice_events
 ADD COLUMN scope_band text CHECK(scope_band IN ('present_only','guided','open')),
 DROP CONSTRAINT daily_practice_events_action_check,
 ADD CHECK(action IN ('plan_started','skills_finished','review_finished','goal_changed',
 'reminder_enabled','reminder_disabled','reminder_opened','quick_started','quick_finished',
 'theme_started','theme_finished','grammar_started','grammar_finished','quick_empty','quick_caught_up',
 'mini_started','mini_finished','mini_empty','grammar_excluded','writing_started',
 'writing_finished','writing_deferred'));
ALTER TABLE private.mini_attempts_v1
 ADD COLUMN scope_band text CHECK(scope_band IN ('present_only','guided','open'));
ALTER TABLE private.personal_practice_sessions_v1
 ADD COLUMN scope_band text CHECK(scope_band IN ('present_only','guided','open'));
CREATE FUNCTION private.capture_learning_band() RETURNS trigger
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE p jsonb;
BEGIN
 SELECT profile INTO p FROM private.learning_scopes WHERE owner_id=NEW.owner_id;
 NEW.scope_band:=CASE
   WHEN p IS NULL THEN 'present_only'
   WHEN p->>'mode'='open' THEN 'open'
   WHEN (p#>>'{topics,present}')::int>0 AND NOT EXISTS (
     SELECT FROM jsonb_each_text(p->'topics') t
     WHERE t.key NOT IN ('present','articles','prepositions','spelling') AND t.value<>'0'
   ) THEN 'present_only'
   ELSE 'guided' END;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.capture_learning_band() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER measure_profile BEFORE INSERT ON private.daily_practice_events
 FOR EACH ROW EXECUTE FUNCTION private.capture_learning_band();
CREATE TRIGGER measure_profile BEFORE INSERT ON private.mini_attempts_v1
 FOR EACH ROW EXECUTE FUNCTION private.capture_learning_band();

CREATE TRIGGER measure_profile BEFORE INSERT ON private.personal_practice_sessions_v1
 FOR EACH ROW EXECUTE FUNCTION private.capture_learning_band();

CREATE INDEX mini_attempt_task ON private.mini_attempts_v1(owner_id,session_id,step)
 WHERE channel IS NOT NULL;

-- Resolve the entire task, including events uploaded in a different order.
-- A correct paraphrase without the requested form is ungraded. A later
-- submission cannot turn it into a first try or a self-corrected mistake.
CREATE FUNCTION private.assessed_tasks(actor uuid,d date,n integer)
RETURNS TABLE(day date,platform text,scope_band text,skill text,edition text,phase text,
 solo boolean,correct boolean,helped boolean,corrected boolean,weekly boolean)
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH candidates AS (
  SELECT m.* FROM private.mini_attempts_v1 m
  WHERE m.owner_id=actor AND m.channel IS NOT NULL AND m.day BETWEEN d-n+1 AND d
   AND ((m.attempt=1 AND m.result IN ('right','wrong','helped')) OR (m.attempt=0 AND m.result='revealed'))
 )
 SELECT c.day,c.platform,c.scope_band,c.skill,c.edition,c.phase,
  c.channel IN ('writing','gap') AND c.help=0 AND c.result IN ('right','wrong'),
  c.result='right',r.used_help,c.result='wrong' AND r.recovered,
  c.phase='transfer' AND EXISTS (SELECT FROM private.grammar_opened_v1 o
   WHERE o.owner_id=actor AND o.edition=c.edition AND o.opened_on BETWEEN c.day-1 AND c.day)
 FROM candidates c CROSS JOIN LATERAL (
  SELECT bool_or(m.help>0 OR m.result IN ('revealed','helped')) AS used_help,
   bool_or(m.result='corrected') AS recovered,
   bool_or(m.result='disputed' OR (m.result='target' AND m.attempt=1)) AS ungraded,
   count(*) FILTER(WHERE (m.attempt=1 AND m.result IN ('right','wrong','helped'))
        OR (m.attempt=0 AND m.result='revealed')) AS firsts
  FROM private.mini_attempts_v1 m WHERE m.owner_id=actor AND m.session_id=c.session_id AND m.step=c.step AND m.channel IS NOT NULL
 ) r WHERE NOT r.ungraded AND r.firsts=1
$$;
REVOKE ALL ON FUNCTION private.assessed_tasks(uuid,date,integer) FROM PUBLIC,anon,authenticated;

CREATE OR REPLACE FUNCTION private.grammar_totals(actor uuid,d date,n integer) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH tasks AS (SELECT * FROM private.assessed_tasks(actor,d,n)), by_skill AS (
 SELECT skill,count(*) AS total,count(*) FILTER(WHERE solo) AS tries,count(*) FILTER(WHERE solo AND correct) AS right_first
 FROM tasks GROUP BY skill HAVING count(DISTINCT (edition,phase)) FILTER(WHERE solo)>=2
 )
 SELECT jsonb_build_object('total',count(*),'tries',count(*) FILTER(WHERE solo),
  'first',count(*) FILTER(WHERE solo AND correct),'help',count(*) FILTER(WHERE helped),
  'corrected',count(*) FILTER(WHERE corrected),'weekly',count(*) FILTER(WHERE weekly AND solo),
  'transfer',count(*) FILTER(WHERE weekly AND solo AND correct),
  'skills',coalesce((SELECT jsonb_agg(by_skill ORDER BY skill) FROM by_skill),'[]')) FROM tasks
$$;

-- The only write during a read is an explicit reservation, immediately
-- before opening one transfer. Serialize against profile changes, including
-- revision zero. An interrupted or duplicated launch cannot reissue it.
CREATE OR REPLACE FUNCTION public.grammar_progress_v1(p_user_id uuid,p_day date,p_revision integer,p_claim text DEFAULT NULL)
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
     AND EXISTS(SELECT FROM private.assessed_tasks(actor,p_day-7,114) m
       WHERE m.edition=p_claim AND m.phase<>'transfer')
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
