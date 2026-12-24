BEGIN;
CREATE TABLE private.mini_attempts_v1 (
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 session_id uuid NOT NULL,
 version smallint NOT NULL CHECK (version=1),
 step smallint NOT NULL CHECK (step BETWEEN 1 AND 4),
 kind text NOT NULL CHECK (kind IN ('article','prep','word','verb','pair','phrase')),
 attempt smallint NOT NULL CHECK (attempt BETWEEN 0 AND 3),
 help smallint NOT NULL CHECK (help BETWEEN 0 AND 3),
 matched smallint NOT NULL CHECK (matched BETWEEN 0 AND CASE WHEN kind='pair' THEN 3 ELSE 1 END),
 result text NOT NULL CHECK (result IN ('wrong','right','corrected','helped','revealed','skipped','disputed')),
 CHECK (result<>'right' OR (attempt=1 AND help=0)),
 CHECK (result<>'corrected' OR (attempt>1 AND help=0)),
 CHECK (result<>'helped' OR (attempt>0 AND help>0)),
 CHECK (result NOT IN ('right','corrected','helped') OR matched=CASE WHEN kind='pair' THEN 3 ELSE 1 END),
 platform text NOT NULL CHECK (platform IN ('web','ios','android')),
 day date NOT NULL,
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,id)
);
ALTER TABLE private.mini_attempts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.mini_attempts_v1 FROM PUBLIC,anon,authenticated;

-- The v1 endpoint pins the 5.3 task format. Never accept learner input text.
CREATE FUNCTION public.sync_mini_lessons_v1(p_user_id uuid, p_events jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 actor uuid := auth.uid();
 e jsonb;
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
   coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
   RAISE EXCEPTION 'Invalid practice owner' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR octet_length(p_events::text)>32000 OR jsonb_array_length(p_events)>100 THEN
   RAISE EXCEPTION 'Invalid practice batch' USING ERRCODE='23514';
 END IF;
 FOR e IN SELECT value FROM jsonb_array_elements(p_events) LOOP
   IF jsonb_typeof(e)<>'object' OR e-ARRAY['id','session','day','version','step','kind','attempt','help','matched','result','platform']<>'{}'::jsonb
      OR e->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR (e->>'day')::date NOT BETWEEN date '2026-01-01' AND current_date+1 THEN
     RAISE EXCEPTION 'Invalid practice event' USING ERRCODE='23514';
   END IF;
   INSERT INTO private.mini_attempts_v1(owner_id,id,session_id,version,step,kind,attempt,help,matched,result,platform,day)
    VALUES(actor,(e->>'id')::uuid,(e->>'session')::uuid,(e->>'version')::smallint,(e->>'step')::smallint,e->>'kind',
      (e->>'attempt')::smallint,(e->>'help')::smallint,(e->>'matched')::smallint,e->>'result',e->>'platform',(e->>'day')::date)
    ON CONFLICT(owner_id,id) DO NOTHING;
 END LOOP;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_mini_lessons_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_mini_lessons_v1(uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
