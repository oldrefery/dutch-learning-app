BEGIN;
SET LOCAL lock_timeout='3s';

-- One cumulative row per proposed lesson. Neither responses nor words nor
-- ticket identifiers are retained here. The assessment ledger is unchanged.
CREATE TABLE private.teacher_lessons_v1 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  lesson uuid NOT NULL,
  day date NOT NULL,
  platform text NOT NULL,
  suggested boolean NOT NULL,
  planned integer NOT NULL,
  started boolean NOT NULL,
  finished boolean NOT NULL,
  skipped integer NOT NULL,
  online integer NOT NULL,
  tickets integer NOT NULL,
  reserved integer NOT NULL,
  unresolved integer NOT NULL,
  PRIMARY KEY(owner_id,lesson)
);
ALTER TABLE private.teacher_lessons_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.teacher_lessons_v1 FROM PUBLIC,anon,authenticated;
CREATE INDEX teacher_lesson_days ON private.teacher_lessons_v1(day,owner_id);

CREATE FUNCTION public.teacher_lesson_v1(p_user_id uuid,p_stats jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
  actor uuid:=auth.uid();
  fields constant text[]:=ARRAY['lesson','day','platform','suggested','planned','started','finished',
    'skipped','online','tickets','unresolved'];
  d date; n integer; used integer; calls integer; missed integer; tickets_count integer;
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
    coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid owner' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_stats) IS DISTINCT FROM 'object' OR octet_length(p_stats::text)>8192
    OR NOT (p_stats ?& fields) OR p_stats-fields <> '{}'::jsonb
    OR EXISTS (SELECT FROM jsonb_each(p_stats) f WHERE jsonb_typeof(f.value) <>
      CASE WHEN f.key='tickets' THEN 'array'
           WHEN f.key IN ('started','finished','suggested') THEN 'boolean'
           WHEN f.key IN ('planned','skipped','online','unresolved') THEN 'number'
           ELSE 'string' END)
    OR p_stats->>'lesson' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
    OR p_stats->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    OR p_stats->>'platform' NOT IN ('ios','android','web')
    OR jsonb_array_length(p_stats->'tickets')>96
    OR EXISTS (SELECT FROM jsonb_array_elements_text(p_stats->'tickets') t(id)
      WHERE id IS NULL OR id !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'Invalid lesson' USING ERRCODE='23514';
  END IF;
  d:=(p_stats->>'day')::date;
  n:=(p_stats->>'planned')::integer;
  used:=(p_stats->>'online')::integer;
  missed:=(p_stats->>'skipped')::integer;
  SELECT count(DISTINCT value) INTO tickets_count FROM jsonb_array_elements_text(p_stats->'tickets');
  IF abs(d-current_date)>1 OR n NOT BETWEEN 1 AND 24 OR used NOT BETWEEN 0 AND n
     OR missed NOT BETWEEN 0 AND n OR (p_stats->>'unresolved')::integer NOT BETWEEN 0 AND tickets_count
     OR (NOT (p_stats->>'started')::boolean AND ((p_stats->>'finished')::boolean OR used+missed>0))
     OR (used=0)<>(jsonb_array_length(p_stats->'tickets')=0) THEN
    RAISE EXCEPTION 'Invalid lesson totals' USING ERRCODE='23514';
  END IF;
  -- Match actual reservations, including timeouts. Manual resubmission of
  -- the same ticket cannot increase the count. Never query another owner.
  SELECT count(*) INTO calls FROM private.sentence_attempts_v1
    WHERE owner_id=actor AND attempt_id IN (
      SELECT value::uuid FROM jsonb_array_elements_text(p_stats->'tickets'))
    AND abs((reserved_at AT TIME ZONE 'UTC')::date-d)<=1;
  INSERT INTO private.teacher_lessons_v1 AS l VALUES (
    actor,(p_stats->>'lesson')::uuid,d,p_stats->>'platform',(p_stats->>'suggested')::boolean,
    n,(p_stats->>'started')::boolean,(p_stats->>'finished')::boolean,missed,used,tickets_count,calls,
    (p_stats->>'unresolved')::integer)
  ON CONFLICT(owner_id,lesson) DO UPDATE SET
    started=l.started OR excluded.started, finished=l.finished OR excluded.finished,
    skipped=greatest(l.skipped,excluded.skipped),online=greatest(l.online,excluded.online),
    tickets=greatest(l.tickets,excluded.tickets),reserved=greatest(l.reserved,excluded.reserved),unresolved=greatest(l.unresolved,excluded.unresolved)
  WHERE (l.day,l.platform,l.suggested,l.planned)=(excluded.day,excluded.platform,excluded.suggested,excluded.planned);
  RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.teacher_lesson_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.teacher_lesson_v1(uuid,jsonb) TO authenticated;
COMMIT;
