BEGIN;
SET LOCAL lock_timeout='5s';
-- Hosted PostgREST rejects all unqualified UPDATEs, even on a table
-- constrained to one row. Keep safe updates enabled on every path.
DO $migration$
DECLARE
 routine regprocedure;
 source text;
 scoped text;
 pattern constant text:='(UPDATE private[.]graded_ops_v1 SET [^;]+);';
BEGIN
 FOREACH routine IN ARRAY ARRAY[
  'public.graded_refill_v1(jsonb)'::regprocedure,
  'private.graded_tick_v1()'::regprocedure,
  'private.graded_monitor_v1()'::regprocedure,
  'private.graded_reconcile_v1()'::regprocedure
 ] LOOP
  source:=pg_get_functiondef(routine);
  IF regexp_count(source,pattern)<>(CASE routine
    WHEN 'public.graded_refill_v1(jsonb)'::regprocedure THEN 5
    WHEN 'private.graded_tick_v1()'::regprocedure THEN 2
    ELSE 1 END) OR source ~* 'UPDATE private[.]graded_ops_v1 SET [^;]+ WHERE '
   THEN RAISE EXCEPTION 'Unexpected settings writes in %',routine; END IF;
  scoped:=regexp_replace(source,pattern,'\1 WHERE singleton;','g');
  EXECUTE scoped;
 END LOOP;
END $migration$;
COMMIT;
