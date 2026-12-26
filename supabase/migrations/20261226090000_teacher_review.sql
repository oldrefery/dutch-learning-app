BEGIN;
SET LOCAL lock_timeout='3s';

-- Only provenance. Review events, checkpoints and effective corrections remain
-- the sole ledger. There is no second counter or Teacher copy of a grade.
CREATE TABLE private.teacher_reviews_v1 (
  event_id uuid PRIMARY KEY REFERENCES public.review_events(event_id) ON DELETE CASCADE
);
ALTER TABLE private.teacher_reviews_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.teacher_reviews_v1 FROM PUBLIC,anon,authenticated;

-- prepare_review_event has already locked this owner's live word. An ordinary
-- Review session may have opened BEFORE Teacher committed on another device.
-- Preserve immutable retries, intentional repeats after Again and reset heads.
CREATE FUNCTION private.guard_teacher_credit_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  IF EXISTS (
    SELECT FROM public.review_progress_heads h
    JOIN private.teacher_reviews_v1 t USING(event_id)
    JOIN public.effective_review_events e USING(event_id)
    WHERE h.word_id=NEW.word_id AND h.user_id=NEW.user_id
      AND e.review_date=NEW.review_date AND e.assessment<>'again'
  ) AND NOT EXISTS (SELECT FROM public.review_events WHERE event_id=NEW.event_id) THEN
    RAISE EXCEPTION 'Review already credited by Teacher'
      USING ERRCODE='PT409',DETAIL=NEW.event_id::text;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_teacher_credit_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER teacher_review_guard BEFORE INSERT ON public.review_events
FOR EACH ROW EXECUTE FUNCTION private.guard_teacher_credit_v1();

CREATE FUNCTION public.teacher_review_v1(p_user_id uuid,p_command jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid();
  card public.words;
  target uuid:=(p_command->>'word')::uuid;
  eid uuid:=(p_command->>'event')::uuid;
  cid uuid:=(p_command->>'correction')::uuid;
  grade text:=p_command->>'assessment';
  d date:=(p_command->>'day')::date;
  instant timestamptz:=(p_command->>'at')::timestamptz;
  elapsed integer:=(p_command->>'ms')::integer;
  rev integer:=(p_command->>'revision')::integer;
  result record;
  stale constant jsonb:='{"status":"stale"}';
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
     coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid review owner' USING ERRCODE='42501';
  END IF;
  IF eid IS NULL OR target IS NULL OR grade IS NULL OR grade NOT IN ('again','hard','good','easy')
    OR d IS NULL OR instant IS NULL OR NOT isfinite(instant) OR NOT isfinite(d)
    OR elapsed IS NULL OR elapsed NOT BETWEEN 0 AND 3600000
    OR abs(d-(instant AT TIME ZONE 'UTC')::date)>1
    OR (cid IS NULL)<>(rev IS NULL) OR rev<0
    OR NOT (p_command ?& ARRAY['last','due','collection','profile','opened'])
    OR p_command - ARRAY['word','event','assessment','day','at','ms','revision','correction',
      'last','due','collection','profile','opened'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'Invalid review command' USING ERRCODE='23514';
  END IF;

  SELECT * INTO card FROM public.words WHERE user_id=actor AND word_id=target AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN RETURN stale; END IF;
  IF EXISTS (SELECT FROM private.teacher_reviews_v1 WHERE event_id=eid) THEN
    -- A lost acknowledgement can be replayed after midnight, a correction,
    -- a profile change or another review. Never score the card again.
    IF NOT EXISTS (SELECT FROM public.review_events e WHERE e.event_id=eid AND e.user_id=actor
      AND e.word_id=target AND e.review_date=d AND e.reviewed_at=instant
      AND e.response_time_ms=elapsed AND (cid IS NOT NULL OR e.assessment=grade)) THEN RETURN stale; END IF;
    IF cid IS NOT NULL THEN
      BEGIN
        PERFORM public.correct_review_assessment(target,eid,cid,rev,grade);
      EXCEPTION WHEN SQLSTATE 'PT409' THEN RETURN stale;
      END;
    END IF;
  ELSE
    IF cid IS NOT NULL OR EXISTS (SELECT FROM public.review_events WHERE event_id=eid)
      OR (p_command->>'opened')::timestamptz IS NULL OR (p_command->>'opened')::timestamptz>instant
      OR instant>clock_timestamp()+interval '10 minutes'
      OR instant<clock_timestamp()-interval '7 days'
      OR card.collection_id IS DISTINCT FROM (p_command->>'collection')::uuid
      OR card.next_review_date IS DISTINCT FROM (p_command->>'due')::date
      OR card.next_review_date IS NULL OR card.next_review_date>d
      OR date_trunc('milliseconds',card.last_reviewed_at) IS DISTINCT FROM
         date_trunc('milliseconds',(p_command->>'last')::timestamptz)
      OR card.last_reviewed_at>=instant
      OR coalesce((SELECT revision FROM private.learning_scopes WHERE owner_id=actor),0)
         IS DISTINCT FROM (p_command->>'profile')::integer
      OR EXISTS (SELECT FROM private.teacher_changes_v1 c WHERE c.word_id=target
          AND c.changed_at>(p_command->>'opened')::timestamptz)
      OR EXISTS (SELECT FROM public.review_events e WHERE e.user_id=actor AND e.word_id=target AND e.review_date=d)
      THEN RETURN stale;
    END IF;
    PERFORM public.record_review_assessment(target,eid,grade,'dutch-production',NULL,elapsed,instant,d);
    INSERT INTO private.teacher_reviews_v1 VALUES (eid);
  END IF;

  SELECT e.assessment,e.revision,w.next_review_date INTO STRICT result
    FROM public.effective_review_events e JOIN public.words w USING(word_id)
    WHERE e.event_id=eid AND e.user_id=actor;
  RETURN jsonb_build_object('status','saved','event',eid,'word',target,
    'assessment',result.assessment,'revision',result.revision,'next',result.next_review_date,
    'remaining',(SELECT count(*) FROM public.words w WHERE w.user_id=actor AND w.deleted_at IS NULL
      AND w.next_review_date<=d));
END $$;
REVOKE ALL ON FUNCTION public.teacher_review_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.teacher_review_v1(uuid,jsonb) TO authenticated;
COMMIT;
