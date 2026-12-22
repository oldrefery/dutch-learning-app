BEGIN;

-- At most sixty aggregate rows, including the comparison month. No card
-- identifiers or answer contents are exposed, even for the requesting owner.
CREATE FUNCTION public.learning_insights_v1(p_user_id uuid, p_day date)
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
      'activity',coalesce(jsonb_agg(jsonb_build_object(
        'day',a.day,'reviews',a.reviews,'started',a.started,
        'checked',coalesce(c.checked,0),'remembered',coalesce(c.remembered,0)
      ) ORDER BY a.day),'[]'::jsonb)
    ) FROM activity a LEFT JOIN checks c USING (day)
  );
END;
$$;
REVOKE ALL ON FUNCTION public.learning_insights_v1(uuid,date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.learning_insights_v1(uuid,date) TO authenticated;
COMMIT;
