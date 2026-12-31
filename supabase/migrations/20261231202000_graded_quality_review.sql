BEGIN;
SET LOCAL lock_timeout='5s';
-- Only a deliberate operator review starts a fresh failure window.
-- A success, unsettled batch or unknown provider charge is never reset.
ALTER TABLE private.graded_queue_v1 ADD COLUMN reviewed_at timestamptz,
 ADD CONSTRAINT graded_reviewed_failure CHECK(reviewed_at IS NULL OR
    (status='rejected' AND finished IS NOT NULL AND reason IS NOT NULL AND
     reason NOT IN ('usage','provider','cost','model','metadata','malformed','incomplete')));
DO $migration$
DECLARE routine regprocedure; def text; original text;
BEGIN
 FOREACH routine IN ARRAY ARRAY['public.graded_refill_v1(jsonb)'::regprocedure,'private.graded_tick_v1()'::regprocedure] LOOP
  original:=pg_get_functiondef(routine);
  def:=replace(original,'WHERE started>now()-interval ''24 hours''','WHERE reviewed_at IS NULL AND started>now()-interval ''24 hours''');
  IF def=original THEN RAISE EXCEPTION 'Unknown cadence guard'; END IF;
  IF routine='public.graded_refill_v1(jsonb)'::regprocedure THEN
   original:=def;
   def:=replace(original,'WHERE finished IS NOT NULL AND started IS NOT NULL',
      'WHERE reviewed_at IS NULL AND finished IS NOT NULL AND started IS NOT NULL');
   IF def=original THEN RAISE EXCEPTION 'Unknown quality guard'; END IF;
  END IF;
  EXECUTE def;
 END LOOP;
END $migration$;

CREATE FUNCTION private.graded_resume_v1(failures uuid[], next_entry uuid)
 RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cfg private.graded_ops_v1;
BEGIN
 SELECT * INTO STRICT cfg FROM private.graded_ops_v1 FOR UPDATE;
 IF cfg.enabled OR cfg.autopublish OR cfg.opened IS NULL OR cfg.prices_until IS NULL OR cfg.prices_until<=now()
    OR coalesce(cardinality(failures),0) NOT BETWEEN 1 AND 5
    OR EXISTS(SELECT FROM private.graded_queue_v1 WHERE status IN ('active','ready'))
    OR NOT EXISTS(SELECT FROM private.graded_health_v1 WHERE unpaired=0 AND held=0 AND alerts=0 AND reserved+85000000<=5000000000)
 THEN RAISE EXCEPTION 'Review unavailable' USING ERRCODE='23514'; END IF;
 UPDATE private.graded_queue_v1 SET reviewed_at=now() WHERE id=ANY(failures) AND status='rejected'
   AND reviewed_at IS NULL AND reason IN ('solve','key','scope','frame','repeat','finite','determiner','language','format','catalog',
      'review_grammar','review_natural','review_en','review_ru','review_meaning','review_level','review_distinct','review_unique','review_explanations');
 IF (SELECT count(*) FROM private.graded_queue_v1 WHERE id=ANY(failures) AND reviewed_at=now())<>cardinality(failures)
   OR EXISTS(SELECT FROM private.graded_queue_v1 WHERE status='rejected' AND reviewed_at IS NULL)
 THEN RAISE EXCEPTION 'Review set changed' USING ERRCODE='23514'; END IF;
 UPDATE private.graded_queue_v1 q SET priority=10 FROM private.graded_inputs_v1 i WHERE i.entry_id=q.entry_id
   AND i.revision_id=q.revision_id AND i.entry_id=next_entry AND i.step IS NOT NULL
   AND q.status='queued' AND q.started IS NULL;
 IF NOT FOUND THEN RAISE EXCEPTION 'No fresh meaning' USING ERRCODE='23514'; END IF;
 UPDATE private.graded_ops_v1 SET enabled=true WHERE singleton;
 PERFORM private.graded_tick_v1();
END $$;
REVOKE ALL ON FUNCTION private.graded_resume_v1(uuid[],uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
