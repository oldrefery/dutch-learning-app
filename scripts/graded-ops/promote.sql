-- After inspecting the first bilingual pair. No automatic release on install.
BEGIN;
DO $gate$
DECLARE r record; q private.graded_queue_v1;
BEGIN
 PERFORM 1 FROM private.graded_ops_v1 WHERE enabled AND NOT autopublish AND prices_until>now() FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'Generation on hold'; END IF;
 PERFORM pg_advisory_xact_lock(7520261229);
 SELECT * INTO STRICT q FROM private.graded_queue_v1 WHERE status='ready';
 IF (SELECT count(*) FROM private.graded_status_v2 s WHERE state='ready' AND entry_id=q.entry_id
      AND revision_id=q.revision_id AND goal LIKE 'auto-%')<>2 OR
    NOT EXISTS (SELECT FROM private.graded_health_v1 WHERE unpaired=0 AND held=0 AND alerts=0 AND overdue=0)
 THEN RAISE EXCEPTION 'Check release gates'; END IF;
 FOR r IN SELECT * FROM private.graded_status_v2 WHERE state='ready' AND entry_id=q.entry_id
    AND revision_id=q.revision_id AND goal LIKE 'auto-%' LOOP
   PERFORM private.graded_change_v2(r.edition,'publish',private.graded_generation_v2(r.goal,r.language),
     '7.11 first automatic pair inspected');
 END LOOP;
 UPDATE private.graded_queue_v1 SET status='published' WHERE id=q.id;
 UPDATE private.graded_ops_v1 SET autopublish=true WHERE singleton;
END $gate$;
COMMIT;
SELECT * FROM private.graded_health_v1;
