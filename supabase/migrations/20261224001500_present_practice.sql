BEGIN;
CREATE TABLE private.present_attempts_v1 (
 owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 session_id uuid NOT NULL,
 goal text NOT NULL CHECK (goal IN ('wait','listen','think','like','travel','cat','forest','clock','have','read','work','live','waitverb')),
 stage text NOT NULL CHECK (stage IN ('learn','repeat','reserve')),
 result text NOT NULL CHECK (result IN ('opened','hint','right','wrong','corrected','revealed')),
 platform text NOT NULL CHECK (platform IN ('web','ios','android')),
 day date NOT NULL,
 received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(owner_id,id)
);
ALTER TABLE private.present_attempts_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.present_attempts_v1 FROM PUBLIC,anon,authenticated;

-- The v1 endpoint pins the reviewed 5.2 bank. Never accept learner input text.
CREATE FUNCTION public.sync_present_practice_v1(p_user_id uuid, p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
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
   IF jsonb_typeof(e)<>'object' OR e-ARRAY['id','session','day','goal','stage','result','platform']<>'{}'::jsonb
      OR e->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR (e->>'day')::date NOT BETWEEN date '2026-01-01' AND current_date+1 THEN
     RAISE EXCEPTION 'Invalid practice event' USING ERRCODE='23514';
   END IF;
   INSERT INTO private.present_attempts_v1(owner_id,id,session_id,goal,stage,result,platform,day)
    VALUES(actor,(e->>'id')::uuid,(e->>'session')::uuid,e->>'goal',e->>'stage',e->>'result',e->>'platform',(e->>'day')::date)
    ON CONFLICT(owner_id,id) DO NOTHING;
 END LOOP;
 -- Return bounded scheduling facts, retaining first study and the latest visit.
 RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('goal',goal,'stage',stage,'result',result,'day',day)), '[]'::jsonb)
   FROM (
     SELECT goal,stage,result,min(day) AS day FROM private.present_attempts_v1 WHERE owner_id=actor GROUP BY goal,stage,result
     UNION
     SELECT goal,stage,result,max(day) AS day FROM private.present_attempts_v1 WHERE owner_id=actor GROUP BY goal,stage,result
   ) facts);
END;
$$;
REVOKE ALL ON FUNCTION public.sync_present_practice_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_present_practice_v1(uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
