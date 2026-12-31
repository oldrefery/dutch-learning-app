-- Run only once, on production after both catalog reads and the worker access check.
BEGIN;
SET LOCAL lock_timeout='5s';
DO $ops$
BEGIN
 PERFORM pg_advisory_xact_lock(7520261229);
 IF NOT EXISTS (SELECT FROM private.graded_ops_v1 WHERE opened IS NOT NULL AND endpoint IS NULL AND NOT enabled)
    OR (SELECT count(*) FROM private.graded_live_v2)<>160
    OR EXISTS (SELECT FROM private.graded_live_v2 GROUP BY goal HAVING count(*)<>2)
    OR EXISTS (SELECT FROM cron.job WHERE jobname IN ('woordenaar-graded-refill','woordenaar-graded-daily'))
    OR now()>=timestamptz '2027-02-01 00:00:00+00'
 THEN RAISE EXCEPTION 'Check delivery, schedule and prices before activation'; END IF;
 PERFORM private.graded_reconcile_v1();
 UPDATE private.graded_queue_v1 q SET priority=9 FROM private.graded_inputs_v1 i
 WHERE i.entry_id=q.entry_id AND i.revision_id=q.revision_id AND status='queued'
   AND i.step='A1.1' AND i.lemma='hoed' AND i.article='de' AND i.en='hat' AND i.ru='шляпа';
 IF NOT FOUND THEN RAISE EXCEPTION 'Starter meaning changed'; END IF;
 UPDATE private.graded_ops_v1 SET endpoint='https://josxavjbcjbcjgulwcyy.supabase.co/functions/v1/graded-refill',
   enabled=true,autopublish=false,prices_until=timestamptz '2027-02-01 00:00:00+00' WHERE singleton;
 PERFORM cron.schedule('woordenaar-graded-daily','17 3 * * *',
   'select private.graded_monitor_v1(); select private.graded_reconcile_v1()');
 PERFORM cron.schedule('woordenaar-graded-refill','*/2 * * * *','select private.graded_tick_v1()');
 PERFORM private.graded_tick_v1();
END $ops$;
COMMIT;
SELECT * FROM private.graded_health_v1;
