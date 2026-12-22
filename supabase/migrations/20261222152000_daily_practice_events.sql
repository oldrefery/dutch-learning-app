BEGIN;
-- One observation per learner, local day, platform and action. Never store
-- answers, device identifiers, notification endpoints or card identifiers here.
CREATE TABLE private.daily_practice_events (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  day date NOT NULL,
  platform text NOT NULL CHECK (platform IN ('web','ios','android')),
  action text NOT NULL CHECK (action IN (
    'plan_started','skills_finished','review_finished','goal_changed',
    'reminder_enabled','reminder_disabled','reminder_opened'
  )),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  target smallint NOT NULL CHECK (target IN (5,10,20)),
  PRIMARY KEY(owner_id,day,platform,action)
);
ALTER TABLE private.daily_practice_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.daily_practice_events FROM PUBLIC, anon, authenticated;
CREATE FUNCTION public.record_daily_practice_v1(p_user_id uuid, p_day date, p_platform text, p_action text)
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
 INSERT INTO private.daily_practice_events(owner_id,day,platform,action,target)
 VALUES(actor,p_day,p_platform,p_action,coalesce((SELECT target FROM private.daily_review_goals WHERE owner_id=actor),5))
 ON CONFLICT DO NOTHING;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.record_daily_practice_v1(uuid,date,text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_daily_practice_v1(uuid,date,text,text) TO authenticated;
COMMIT;
