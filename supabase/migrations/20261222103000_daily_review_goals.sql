BEGIN;

CREATE TABLE private.daily_review_goals (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  target smallint NOT NULL CHECK (target IN (5,10,20))
);

-- A push endpoint is a capability. Never expose the list to a client.
CREATE TABLE private.web_review_reminders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE CHECK (octet_length(endpoint) BETWEEN 24 AND 1800),
  local_time time NOT NULL,
  zone text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  sent_day date,
  lease_until timestamptz,
  lease_id uuid,
  failures integer NOT NULL DEFAULT 0
);
CREATE INDEX web_review_reminders_owner ON private.web_review_reminders(owner_id);
ALTER TABLE private.daily_review_goals ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.web_review_reminders ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.daily_review_goals, private.web_review_reminders FROM PUBLIC, anon, authenticated;
CREATE INDEX review_events_owner_day_card ON public.review_events(user_id,review_date,word_id);

-- review_date is the learner's calendar day at assessment, including offline
-- uploads. Return IDs only to the same owner to union with a device's SQLite.
CREATE FUNCTION public.daily_review_goal_v1(p_user_id uuid, p_day date, p_target integer DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id
    OR coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid goal owner' USING ERRCODE='42501';
  END IF;
  IF p_day IS NULL OR NOT isfinite(p_day) THEN RAISE EXCEPTION 'Invalid day'; END IF;
  IF p_target IS NOT NULL THEN
    INSERT INTO private.daily_review_goals(owner_id,target) VALUES (actor,p_target)
      ON CONFLICT(owner_id) DO UPDATE SET target=excluded.target;
  END IF;
  RETURN jsonb_build_object(
    'target',coalesce((SELECT target FROM private.daily_review_goals WHERE owner_id=actor),5),
    'days',coalesce((SELECT jsonb_object_agg(d,ids) FROM (
      SELECT coalesce(review_date,(reviewed_at AT TIME ZONE 'UTC')::date) d,
        jsonb_agg(DISTINCT word_id) ids
      FROM public.review_events
      WHERE user_id=actor AND (review_date BETWEEN p_day-6 AND p_day
        OR (review_date IS NULL AND (reviewed_at AT TIME ZONE 'UTC')::date BETWEEN p_day-6 AND p_day))
      GROUP BY 1
    ) grouped),'{}'::jsonb));
END $$;

CREATE FUNCTION public.web_reminder_v1(p_user_id uuid, p_action text, p_settings jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  url text := p_settings->>'endpoint';
  tz text := p_settings->>'zone';
  hhmm text := p_settings->>'time';
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid reminder owner' USING ERRCODE='42501';
  END IF;
  IF url IS NULL OR octet_length(url)>1800 OR url !~ '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|web[.]push[.]apple[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/[a-zA-Z0-9._~:/%+=?-]+$' THEN
    RAISE EXCEPTION 'Unsupported push endpoint';
  END IF;
  IF p_action='disable' THEN
    DELETE FROM private.web_review_reminders WHERE owner_id=actor AND endpoint=url;
  ELSIF p_action='enable' THEN
    IF hhmm IS NULL OR hhmm !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      OR NOT EXISTS (SELECT FROM pg_timezone_names WHERE name=tz) THEN
      RAISE EXCEPTION 'Invalid reminder time';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(actor::text, 73));
    IF (SELECT count(*) FROM private.web_review_reminders WHERE owner_id=actor AND endpoint<>url)>=8 THEN
      RAISE EXCEPTION 'Too many reminders';
    END IF;
    INSERT INTO private.web_review_reminders(owner_id,endpoint,local_time,zone)
    VALUES (actor,url,hhmm::time,tz)
    ON CONFLICT(endpoint) DO UPDATE SET local_time=excluded.local_time,zone=excluded.zone,
      updated_at=now(), failures=0, lease_until=NULL, lease_id=NULL
    WHERE web_review_reminders.owner_id=actor;
    IF NOT FOUND THEN RAISE EXCEPTION 'Subscription unavailable'; END IF;
  ELSIF p_action IS DISTINCT FROM 'read' THEN
    RAISE EXCEPTION 'Invalid reminder action';
  END IF;
  RETURN coalesce((SELECT jsonb_build_object('time',to_char(local_time,'HH24:MI'),'zone',zone)
    FROM private.web_review_reminders WHERE owner_id=actor AND endpoint=url),'{}'::jsonb);
END $$;

-- A short catch-up window covers a late cron tick and spring DST gaps.
-- Comparing the local day also prevents two sends during the autumn overlap.
CREATE VIEW private.due_review_reminders AS
SELECT r.id, clock.local_now::date AS day
FROM private.web_review_reminders r
CROSS JOIN LATERAL (SELECT now() AT TIME ZONE r.zone AS local_now) clock
WHERE (lease_until IS NULL OR lease_until<=now())
  AND sent_day IS DISTINCT FROM clock.local_now::date
  AND clock.local_now-(clock.local_now::date+r.local_time) BETWEEN interval '0' AND interval '65 minutes'
  AND date_trunc('minute',r.updated_at AT TIME ZONE r.zone)<=clock.local_now::date+r.local_time
  AND (SELECT count(DISTINCT e.word_id) FROM public.review_events e
    WHERE e.user_id=r.owner_id AND e.review_date=clock.local_now::date)
    < coalesce((SELECT target FROM private.daily_review_goals g WHERE g.owner_id=r.owner_id),5);
REVOKE ALL ON private.due_review_reminders FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.dispatch_review_reminders_v1(p_receipts jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE batch jsonb;
BEGIN
  IF p_receipts IS NOT NULL AND p_receipts <> 'null'::jsonb THEN
    DELETE FROM private.web_review_reminders r USING jsonb_to_recordset(p_receipts) a(lease uuid,status integer)
      WHERE r.lease_id=a.lease AND a.status IN (404,410);
    UPDATE private.web_review_reminders r SET
      sent_day=CASE WHEN a.status BETWEEN 200 AND 299 THEN a.day ELSE r.sent_day END,
      failures=CASE WHEN a.status BETWEEN 200 AND 299 THEN 0 ELSE failures+1 END,
      lease_until=CASE WHEN a.status BETWEEN 200 AND 299 THEN NULL
        WHEN failures>=2 THEN now()+interval '2 hours' ELSE now()+interval '5 minutes' END,
      lease_id=NULL
    FROM jsonb_to_recordset(p_receipts) a(lease uuid,status integer,day date) WHERE r.lease_id=a.lease;
    RETURN '[]'::jsonb;
  END IF;
  WITH due AS (
    SELECT r.id,d.day FROM private.web_review_reminders r JOIN private.due_review_reminders d USING(id)
    WHERE r.lease_until IS NULL OR r.lease_until<=now()
    ORDER BY r.updated_at LIMIT 24 FOR UPDATE OF r SKIP LOCKED
  ), claimed AS (
    UPDATE private.web_review_reminders r SET lease_until=now()+interval '3 minutes',lease_id=gen_random_uuid()
    FROM due WHERE r.id=due.id RETURNING r.lease_id AS lease,r.endpoint,due.day
  ) SELECT coalesce(jsonb_agg(claimed),'[]'::jsonb) INTO batch FROM claimed;
  RETURN batch;
END $$;
REVOKE ALL ON FUNCTION public.daily_review_goal_v1(uuid,date,integer), public.web_reminder_v1(uuid,text,jsonb),
  public.dispatch_review_reminders_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.daily_review_goal_v1(uuid,date,integer),public.web_reminder_v1(uuid,text,jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dispatch_review_reminders_v1(jsonb) TO service_role;
COMMIT;
