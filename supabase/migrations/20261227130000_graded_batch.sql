BEGIN;
-- Editorial experiment only. No relation to a user, an active edition or an attempt.
-- Costs are integer nano-USD. A missing receipt keeps its entire reservation.
CREATE TABLE private.graded_batch_v1 (
  job text NOT NULL CHECK (job ~ '^[0-9a-f]{64}$'),
  attempt smallint NOT NULL CHECK (attempt BETWEEN 1 AND 3),
  stage text NOT NULL CHECK (stage IN ('generate','solve','review','resolve')),
  display text NOT NULL CHECK (display ~ '^wd74-[0-9a-f]{40}$'),
  provider text CHECK (provider ~ '^batches/[A-Za-z0-9_-]+$'),
  ceiling bigint NOT NULL CHECK (ceiling BETWEEN 1 AND 500000000),
  charged bigint CHECK (charged >= 0),
  state text NOT NULL DEFAULT 'held' CHECK (state IN ('held','done','retry','bad')),
  result jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (job,attempt),
  CHECK ((state = 'held' AND charged IS NULL AND result IS NULL)
      OR (state <> 'held' AND provider IS NOT NULL AND charged IS NOT NULL AND result IS NOT NULL
          AND jsonb_typeof(result) = 'object' AND octet_length(result::text) < 32768))
);
ALTER TABLE private.graded_batch_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.graded_batch_v1 FROM PUBLIC, anon, authenticated, service_role;

-- Serialize the budget and duplicate check across machines. Only the transaction
-- that receives true may send a POST. No lease timeout can re-enable a lost POST.
CREATE FUNCTION private.graded_reserve_v1(label text, phase text, work jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  used bigint;
  amount bigint;
BEGIN
  IF jsonb_typeof(work) IS DISTINCT FROM 'array' OR jsonb_array_length(work) NOT BETWEEN 1 AND 100
    THEN RAISE EXCEPTION 'Invalid work list'; END IF;
  PERFORM pg_advisory_xact_lock(7420261227);
  IF EXISTS (
    SELECT 1 FROM private.graded_batch_v1 b WHERE b.display=label
  ) THEN RETURN false; END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_to_recordset(work) w(job text,attempt int)
    LEFT JOIN LATERAL (
     SELECT b.attempt,b.state,b.stage FROM private.graded_batch_v1 b
     WHERE b.job=w.job ORDER BY attempt DESC LIMIT 1
    ) prev ON true
    WHERE w.attempt <> COALESCE(prev.attempt,0)+1 OR
      (prev.attempt IS NOT NULL AND (prev.state <> 'retry' OR prev.stage <> phase))
  ) THEN RAISE EXCEPTION 'Stale or repeated work'; END IF;
  SELECT COALESCE(sum(COALESCE(charged,ceiling)),0) INTO used FROM private.graded_batch_v1;
  SELECT sum(w.ceiling) INTO amount FROM jsonb_to_recordset(work) w(ceiling bigint);
  IF used+amount > 500000000 THEN RAISE EXCEPTION 'Trial budget exceeded'; END IF;
  INSERT INTO private.graded_batch_v1(job,attempt,stage,display,ceiling)
  SELECT w.job,w.attempt,phase,label,w.ceiling
  FROM jsonb_to_recordset(work) w(job text,attempt int,ceiling bigint);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION private.graded_reserve_v1(text,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
