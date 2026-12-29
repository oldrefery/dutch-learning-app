BEGIN;
-- The first bank and previous repairs share the same cumulative editorial budget.
CREATE OR REPLACE FUNCTION private.graded_reserve_v1(label text, phase text, work jsonb)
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
  -- Previous waves retain their narrower authorization. All receipts, held
  -- amounts and retries count together, including those from previous waves.
  IF used+amount > (CASE WHEN left(label,9) IN ('wd74-744a','wd74-745a','wd74-760a')
                         THEN 5000000000::bigint ELSE 500000000 END)
    THEN RAISE EXCEPTION 'Trial budget exceeded'; END IF;
  INSERT INTO private.graded_batch_v1(job,attempt,stage,display,ceiling)
  SELECT w.job,w.attempt,phase,label,w.ceiling
  FROM jsonb_to_recordset(work) w(job text,attempt int,ceiling bigint);
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION private.graded_reserve_v1(text,text,jsonb) FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
