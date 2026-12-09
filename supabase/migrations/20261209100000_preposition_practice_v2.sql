BEGIN;

-- Private learning data, including masked contexts the owner has already seen.
CREATE TABLE private.preposition_goals_v2 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  goal text NOT NULL CHECK (goal IN ('wachten-op','clock-time','luisteren-naar','houden-van',
    'denken-aan','rekenen-op','transport-met','thanks-voor')),
  seen text[] NOT NULL,
  first_answer jsonb,
  last_day date,
  transfer jsonb,
  PRIMARY KEY (owner_id, goal)
);

-- Analytics deliberately has no columns for a prompt, word, or entered answer.
CREATE TABLE private.preposition_observations_v2 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id text NOT NULL,
  kind text NOT NULL,
  day date NOT NULL,
  opened timestamptz NOT NULL,
  personal boolean,
  source text,
  finished boolean,
  goal text,
  hinted boolean,
  correct boolean,
  finished_day date,
  hinted_day date,
  answered_day date,
  CHECK ((finished IS TRUE) = (finished_day IS NOT NULL)),
  CHECK ((hinted IS TRUE) = (hinted_day IS NOT NULL)),
  CHECK ((correct IS NOT NULL) = (answered_day IS NOT NULL)),
  PRIMARY KEY (owner_id,id),
  CHECK (abs(day - (opened AT TIME ZONE 'UTC')::date) <= 1),
  CHECK (CASE kind
    WHEN 'visit' THEN id = 'visit/' || to_char(day,'YYYY-MM-DD') AND personal IS NOT NULL
      AND source IS NULL AND finished IS NULL AND goal IS NULL AND hinted IS NULL AND correct IS NULL
    WHEN 'session' THEN id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
      AND source IS NOT NULL AND source IN ('personal','topic') AND finished IS NOT NULL
      AND personal IS NULL AND goal IS NULL AND hinted IS NULL AND correct IS NULL
    WHEN 'recall' THEN id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-4]$'
      AND goal IS NOT NULL AND goal IN ('wachten-op','clock-time','luisteren-naar','houden-van',
        'denken-aan','rekenen-op','transport-met','thanks-voor')
      AND hinted IS NOT NULL AND personal IS NULL AND source IS NULL AND finished IS NULL
    ELSE false END)
);

CREATE TABLE private.preposition_cohorts_v2 (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  cohort text NOT NULL CHECK (cohort IN ('demo','test'))
);
ALTER TABLE private.preposition_goals_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.preposition_observations_v2 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.preposition_cohorts_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.preposition_goals_v2, private.preposition_observations_v2,
  private.preposition_cohorts_v2 FROM PUBLIC, anon, authenticated;

CREATE FUNCTION private.preposition_answer_v2(a jsonb)
RETURNS jsonb LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
BEGIN
  IF a IS NULL THEN RETURN NULL; END IF;
  IF jsonb_typeof(a) <> 'object' OR NOT a ?& ARRAY['day','method','material','correct']
     OR (a - ARRAY['day','method','material','correct','opened','id']) <> '{}'::jsonb
     OR (a->>'day') IS NULL OR (a->>'day') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
     OR (a->>'method') IS NULL OR (a->>'method') NOT IN ('choice','typed','hint')
     OR (a->>'material') IS NULL OR (a->>'material') NOT IN ('personal','theme')
     OR ((a ? 'opened') <> (a ? 'id'))
     OR (a ? 'opened' AND (coalesce(a->>'opened','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
         OR coalesce(a->>'id','') !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-4]$'))
     OR jsonb_typeof(a->'correct') <> 'boolean' THEN
    RAISE EXCEPTION 'Invalid practice result' USING ERRCODE='22023';
  END IF;
  PERFORM (a->>'day')::date;
  PERFORM (a->>'opened')::timestamptz;
  RETURN a;
END $$;

-- Legacy history has only a local date. Timestamped observations use UTC
-- and the stable attempt ID, including when both devices deliver out of order.
CREATE FUNCTION private.earliest_preposition_answer_v2(a jsonb,b jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN a IS NULL THEN b WHEN b IS NULL THEN a
    WHEN a ? 'opened' AND b ? 'opened' THEN
      CASE WHEN (a->>'opened',a->>'id') <= (b->>'opened',b->>'id') THEN a ELSE b END
    WHEN b->>'day' < a->>'day' THEN b ELSE a END
$$;

CREATE FUNCTION public.sync_preposition_practice_v2(p_user_id uuid, p_goals jsonb, p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  g record;
  e record;
  contexts text[];
  history jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Invalid practice account' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_goals) IS DISTINCT FROM 'object' OR jsonb_typeof(p_events) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_events) > 64 THEN
    RAISE EXCEPTION 'Invalid practice batch' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('prepositions-v2/' || p_user_id::text,0));
  FOR g IN SELECT * FROM jsonb_each(p_goals) LOOP
    IF jsonb_typeof(g.value->'seen') IS DISTINCT FROM 'array' OR EXISTS (
      SELECT 1 FROM jsonb_array_elements(g.value->'seen') x WHERE jsonb_typeof(x) <> 'string'
      OR length(x #>> '{}') NOT BETWEEN 1 AND 512
    ) THEN RAISE EXCEPTION 'Invalid context history' USING ERRCODE='22023'; END IF;
    contexts := ARRAY(SELECT DISTINCT x FROM jsonb_array_elements_text(g.value->'seen') x ORDER BY x);
    INSERT INTO private.preposition_goals_v2 AS old (owner_id,goal,seen,first_answer,last_day,transfer)
      VALUES (p_user_id,g.key,contexts,private.preposition_answer_v2(g.value->'first'),
        (g.value->>'latestDay')::date,private.preposition_answer_v2(g.value->'transfer'))
    ON CONFLICT (owner_id,goal) DO UPDATE SET
      seen=ARRAY(SELECT DISTINCT x FROM unnest(old.seen || EXCLUDED.seen) x ORDER BY x),
      first_answer=private.earliest_preposition_answer_v2(old.first_answer,EXCLUDED.first_answer),
      last_day=greatest(old.last_day,EXCLUDED.last_day),
      transfer=private.earliest_preposition_answer_v2(old.transfer,EXCLUDED.transfer);
  END LOOP;
  FOR e IN SELECT * FROM jsonb_to_recordset(p_events) AS x(id text, kind text, day date,
    opened timestamptz, personal boolean, source text, finished boolean, goal text, hinted boolean, correct boolean,
    "finishedDay" date, "hintedDay" date, "answeredDay" date)
  LOOP
    INSERT INTO private.preposition_observations_v2 AS old VALUES
      (p_user_id,e.id,e.kind,e.day,e.opened,e.personal,e.source,e.finished,e.goal,e.hinted,e.correct,e."finishedDay",e."hintedDay",e."answeredDay")
    ON CONFLICT (owner_id,id) DO UPDATE SET
      opened=least(old.opened,EXCLUDED.opened),
      personal=old.personal OR EXCLUDED.personal, finished=old.finished OR EXCLUDED.finished,
      hinted=CASE WHEN old.correct IS NULL THEN old.hinted OR EXCLUDED.hinted ELSE old.hinted END,
      finished_day=least(old.finished_day,EXCLUDED.finished_day),
      hinted_day=CASE WHEN old.correct IS NULL THEN least(old.hinted_day,EXCLUDED.hinted_day) ELSE old.hinted_day END,
      answered_day=coalesce(old.answered_day,EXCLUDED.answered_day),
      correct=coalesce(old.correct,EXCLUDED.correct)
    WHERE old.kind=EXCLUDED.kind AND old.day=EXCLUDED.day AND old.source IS NOT DISTINCT FROM EXCLUDED.source
      AND old.goal IS NOT DISTINCT FROM EXCLUDED.goal AND (old.kind='visit' OR old.opened=EXCLUDED.opened);
    IF NOT FOUND THEN RAISE EXCEPTION 'Conflicting practice observation' USING ERRCODE='22023'; END IF;
  END LOOP;
  SELECT coalesce(jsonb_object_agg(goal,jsonb_strip_nulls(jsonb_build_object(
    'seen',seen,'first',first_answer,'latestDay',last_day,'transfer',transfer))), '{}'::jsonb)
    INTO history FROM private.preposition_goals_v2 WHERE owner_id=p_user_id;
  RETURN history;
END $$;
REVOKE ALL ON FUNCTION private.earliest_preposition_answer_v2(jsonb,jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.preposition_answer_v2(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.sync_preposition_practice_v2(uuid,jsonb,jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sync_preposition_practice_v2(uuid,jsonb,jsonb) TO authenticated;

-- The acquisition cohort is defined by the first visit to the V2 practice screen.
CREATE FUNCTION private.preposition_report_v2(p_from date, p_through date, p_as_of date)
RETURNS TABLE(cohort text, metric text, numerator bigint, denominator bigint)
LANGUAGE sql STABLE SET search_path = '' AS $$
  WITH users AS (
    SELECT o.owner_id, coalesce(c.cohort,'learner') AS cohort, min(o.day) AS entered
    FROM private.preposition_observations_v2 o LEFT JOIN private.preposition_cohorts_v2 c USING(owner_id)
    WHERE o.kind='visit' AND o.day<=p_as_of GROUP BY 1,2
    HAVING min(o.day) BETWEEN p_from AND p_through
  ), observations AS (
    SELECT u.cohort,u.entered,o.* FROM users u JOIN private.preposition_observations_v2 o USING(owner_id)
    WHERE o.day BETWEEN u.entered AND p_as_of
  ), recall AS (
    SELECT DISTINCT ON (owner_id,goal) * FROM observations WHERE kind='recall' ORDER BY owner_id,goal,opened,id
  ), counts AS (
    SELECT cohort,'personal_material' AS metric,count(DISTINCT owner_id) FILTER(WHERE personal) AS n,
      count(DISTINCT owner_id) AS d FROM observations WHERE kind='visit' GROUP BY cohort
    UNION ALL SELECT cohort,'received_exercise',count(DISTINCT owner_id) FILTER(WHERE kind='session'),
      count(DISTINCT owner_id) FROM observations GROUP BY cohort
    UNION ALL SELECT cohort,'completion_'||source,count(DISTINCT owner_id) FILTER(WHERE finished_day<=p_as_of),
      count(DISTINCT owner_id) FROM observations WHERE kind='session' GROUP BY cohort,source
    UNION ALL SELECT cohort,'return_day_7_13',count(DISTINCT owner_id) FILTER(WHERE day-entered BETWEEN 7 AND 13),
      count(DISTINCT owner_id) FROM observations WHERE kind='visit' AND entered+13<=p_as_of GROUP BY cohort
    UNION ALL SELECT cohort,'recall_typed_correct',count(*) FILTER(WHERE correct AND answered_day<=p_as_of AND NOT hinted),
      count(*) FILTER(WHERE answered_day<=p_as_of AND NOT hinted) FROM recall GROUP BY cohort
    UNION ALL SELECT cohort,'recall_hint_used',count(*) FILTER(WHERE hinted_day<=p_as_of),count(*) FROM recall GROUP BY cohort
  )
  SELECT c.name,m.name,coalesce(counts.n,0),coalesce(counts.d,0)
  FROM (VALUES ('learner'),('demo'),('test')) c(name)
  CROSS JOIN (VALUES ('personal_material'),('received_exercise'),('completion_personal'),('completion_topic'),('return_day_7_13'),
    ('recall_typed_correct'),('recall_hint_used')) m(name)
  LEFT JOIN counts ON counts.cohort=c.name AND counts.metric=m.name ORDER BY 1,2
$$;
REVOKE ALL ON FUNCTION private.preposition_report_v2(date,date,date) FROM PUBLIC, anon, authenticated;
COMMIT;
