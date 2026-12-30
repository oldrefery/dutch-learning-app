BEGIN;
SET LOCAL lock_timeout='3s';

-- Only successful previews use the existing fixed 24-hour counter. Brief
-- holds prevent spend races, and disappear even if the Edge worker exits.
CREATE TABLE private.illustration_holds_v1 (
 owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 ticket uuid NOT NULL,
 expires timestamptz NOT NULL,
 PRIMARY KEY(owner,ticket)
);
ALTER TABLE private.illustration_holds_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.illustration_holds_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE INDEX illustration_holds_expiry ON private.illustration_holds_v1(expires);

CREATE FUNCTION private.illustration_balance_v1(actor uuid) RETURNS jsonb
 LANGUAGE sql STABLE SET search_path='' AS $$
 WITH used AS (
  SELECT request_count,window_started_at + interval '24 hours' AS resets
  FROM public.edge_function_rate_limits WHERE user_id=actor
    AND capability='word-illustration' AND window_started_at + interval '24 hours'>now()
 ), holds AS (
  SELECT count(*) n,min(expires) AS next FROM private.illustration_holds_v1
    WHERE owner=actor AND expires>now()
 )
 SELECT jsonb_build_object('remaining',greatest(0,30-coalesce(request_count,0)-n),
   'retryAfterSeconds',greatest(1,ceil(extract(epoch FROM least(resets,next)-now()))::integer))
 FROM holds LEFT JOIN used ON true
$$;
REVOKE ALL ON FUNCTION private.illustration_balance_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;

CREATE FUNCTION public.illustration_remaining_v1() RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT private.illustration_balance_v1(auth.uid())
 WHERE EXISTS (SELECT FROM public.user_access_levels
   WHERE user_id=auth.uid() AND access_level='full_access')
$$;
REVOKE ALL ON FUNCTION public.illustration_remaining_v1() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.illustration_remaining_v1() TO authenticated;

CREATE FUNCTION public.illustration_budget_v1(p_user_id uuid,p_ticket uuid,p_action text)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 status jsonb;
BEGIN
 IF p_action IS NULL OR p_action NOT IN ('reserve','commit','release') OR p_ticket IS NULL
   OR NOT EXISTS (SELECT FROM public.user_access_levels WHERE user_id=p_user_id AND access_level='full_access')
 THEN RAISE EXCEPTION 'Invalid illustration reservation' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text,79501));
 DELETE FROM private.illustration_holds_v1 WHERE expires<=now();
 IF p_action='reserve' THEN
   status:=private.illustration_balance_v1(p_user_id);
   IF (status->>'remaining')::int=0 THEN
     RETURN status||'{"allowed":false}'::jsonb;
   END IF;
   INSERT INTO private.illustration_holds_v1 VALUES(p_user_id,p_ticket,now()+interval '2 minutes');
 ELSE
   DELETE FROM private.illustration_holds_v1 WHERE owner=p_user_id AND ticket=p_ticket;
   IF NOT FOUND THEN RETURN NULL; END IF;
   IF p_action='commit' AND NOT (SELECT allowed FROM public.consume_edge_function_quota(
       p_user_id,'word-illustration',30,86400)) THEN RETURN NULL; END IF;
 END IF;
 RETURN private.illustration_balance_v1(p_user_id)||'{"allowed":true}'::jsonb;
END $$;
REVOKE ALL ON FUNCTION public.illustration_budget_v1(uuid,uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.illustration_budget_v1(uuid,uuid,text) TO service_role;
COMMIT;
