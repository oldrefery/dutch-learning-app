BEGIN;

-- One row per round in My mistakes. A finish can arrive before its start
-- after a reconnect. Never store individual cards, answers or device IDs.
CREATE TABLE private.personal_practice_sessions_v1 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  round_id uuid NOT NULL,
  platform text NOT NULL CHECK (platform IN ('web','ios','android')),
  retry boolean NOT NULL,
  started_at timestamptz NOT NULL,
  finished_at timestamptz CHECK (finished_at >= started_at),
  received_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_id, round_id)
);
ALTER TABLE private.personal_practice_sessions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.personal_practice_sessions_v1 FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.sync_personal_practice_v1(p_user_id uuid, p_events jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Invalid practice owner' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events) NOT BETWEEN 1 AND 32 THEN
    RAISE EXCEPTION 'Invalid practice batch';
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(p_events) e
    WHERE jsonb_typeof(e) <> 'object'
      OR e - ARRAY['round_id','platform','retry','started_at','finished_at'] <> '{}'::jsonb
      OR jsonb_typeof(e->'retry') IS DISTINCT FROM 'boolean'
      OR coalesce(e->>'platform','') NOT IN ('web','ios','android')
      OR coalesce(e->>'round_id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
      OR coalesce(e->>'started_at','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
      OR (e->>'finished_at') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
      OR (e->>'started_at')::timestamptz NOT BETWEEN '2026-01-01' AND now()+interval '1 day'
      OR (e->>'finished_at')::timestamptz > now()+interval '1 day'
  ) THEN
    RAISE EXCEPTION 'Invalid practice event';
  END IF;

  INSERT INTO private.personal_practice_sessions_v1 AS saved
    (owner_id, round_id, platform, retry, started_at, finished_at)
  SELECT actor, round_id, platform, retry, started_at, finished_at
  FROM jsonb_to_recordset(p_events) e(round_id uuid, platform text, retry boolean,
    started_at timestamptz, finished_at timestamptz)
  ORDER BY round_id
  ON CONFLICT (owner_id, round_id) DO UPDATE SET finished_at = excluded.finished_at
    WHERE saved.finished_at IS NULL AND excluded.finished_at IS NOT NULL
      AND saved.started_at = excluded.started_at AND saved.platform = excluded.platform
      AND saved.retry = excluded.retry;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.sync_personal_practice_v1(uuid,jsonb) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.sync_personal_practice_v1(uuid,jsonb) TO authenticated;
COMMIT;
