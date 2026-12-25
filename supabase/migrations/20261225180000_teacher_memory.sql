BEGIN;
SET LOCAL lock_timeout='3s';

-- Learning evidence is not a second review ledger. No prompts or submitted text.
CREATE TABLE private.teacher_attempts_v1 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id uuid NOT NULL,
  word_id uuid NOT NULL REFERENCES public.words(word_id) ON DELETE CASCADE,
  task uuid NOT NULL,
  day date NOT NULL,
  occurred bigint NOT NULL,
  fact jsonb NOT NULL,
  PRIMARY KEY(owner_id,id)
);
CREATE INDEX teacher_word_days ON private.teacher_attempts_v1(owner_id,word_id,day);
-- Recognition has no revision on legacy clients. Keep a conservative lower
-- bound, even for an edit that restores a previous meaning. No backfill.
CREATE TABLE private.teacher_changes_v1 (
  word_id uuid PRIMARY KEY REFERENCES public.words(word_id) ON DELETE CASCADE,
  changed_at timestamptz NOT NULL
);
ALTER TABLE private.teacher_attempts_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.teacher_changes_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.teacher_attempts_v1, private.teacher_changes_v1 FROM PUBLIC,anon,authenticated;

CREATE FUNCTION private.teacher_changed_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
  INSERT INTO private.teacher_changes_v1 AS c VALUES (NEW.word_id, clock_timestamp())
    ON CONFLICT(word_id) DO UPDATE SET changed_at=greatest(c.changed_at,excluded.changed_at);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.teacher_changed_v1() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER teacher_word_change AFTER UPDATE ON public.words
FOR EACH ROW WHEN (
  (OLD.user_id,OLD.deleted_at,OLD.dictionary_entry_id,OLD.dictionary_revision_id,
   OLD.dutch_lemma,OLD.article,OLD.preposition,OLD.part_of_speech,OLD.translations::jsonb)
  IS DISTINCT FROM
  (NEW.user_id,NEW.deleted_at,NEW.dictionary_entry_id,NEW.dictionary_revision_id,
   NEW.dutch_lemma,NEW.article,NEW.preposition,NEW.part_of_speech,NEW.translations::jsonb))
EXECUTE FUNCTION private.teacher_changed_v1();

CREATE TRIGGER teacher_initial_override AFTER INSERT ON public.word_content_state
FOR EACH ROW WHEN (NEW.overrides ?| ARRAY['translations','dutch_lemma','article','preposition','part_of_speech'])
EXECUTE FUNCTION private.teacher_changed_v1();

CREATE TRIGGER teacher_override_change AFTER UPDATE OF overrides ON public.word_content_state
FOR EACH ROW WHEN (
  (OLD.overrides->'translations',OLD.overrides->'dutch_lemma',OLD.overrides->'article',
   OLD.overrides->'preposition',OLD.overrides->'part_of_speech') IS DISTINCT FROM
  (NEW.overrides->'translations',NEW.overrides->'dutch_lemma',NEW.overrides->'article',
   NEW.overrides->'preposition',NEW.overrides->'part_of_speech'))
EXECUTE FUNCTION private.teacher_changed_v1();

CREATE FUNCTION public.sync_teacher_memory_v1(p_user_id uuid,p_events jsonb) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); e jsonb; w uuid; t uuid; d date; ms bigint;
  uuid_pattern constant text:='^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$';
  fields constant text[]:=ARRAY['id','task','word','meaning','context','day','at','attempt',
    'platform','source','skill','format','language','result'];
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Invalid teacher owner' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events)>50
     OR octet_length(p_events::text)>65536 THEN
    RAISE EXCEPTION 'Invalid teacher batch' USING ERRCODE='23514';
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_events) LOOP
    IF jsonb_typeof(e)<>'object' OR NOT (e ?& fields) OR e-fields<>'{}'::jsonb
      OR jsonb_strip_nulls(e)<>e OR jsonb_typeof(e->'at')<>'number'
      OR jsonb_typeof(e->'attempt')<>'number'
      OR EXISTS(SELECT FROM jsonb_each(e) a WHERE a.key NOT IN ('at','attempt') AND jsonb_typeof(a.value)<>'string')
      OR e->>'id' !~ uuid_pattern OR e->>'task' !~ uuid_pattern OR e->>'word' !~ uuid_pattern
      OR e->>'meaning' !~ '^[0-9a-f]{64}$' OR e->>'context' !~ '^[0-9a-f]{64}$'
      OR e->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR e->>'at' !~ '^[0-9]{13}$'
      OR e->>'attempt' !~ '^[1-9]$'
      OR e->>'platform' NOT IN ('web','ios','android')
      OR e->>'source' NOT IN ('teacher','personal','spelling')
      OR e->>'skill' NOT IN ('recall','spelling','article','preposition','usage')
      OR e->>'format' NOT IN ('choice','typed','gap','writing')
      OR e->>'language' NOT IN ('ru','en','mixed','nl')
      OR e->>'result' NOT IN ('right','wrong','typo','hint','helped','hinted_miss','revealed','seen','corrected',
        'skipped','target','disputed','unchecked','void')
    THEN RAISE EXCEPTION 'Invalid teacher fact' USING ERRCODE='23514'; END IF;
    w:=(e->>'word')::uuid; t:=(e->>'task')::uuid; d:=(e->>'day')::date; ms:=(e->>'at')::bigint;
    IF d NOT BETWEEN date '2026-01-01' AND current_date+1
        OR abs(d-(to_timestamp(ms/1000.0) AT TIME ZONE 'UTC')::date)>1 THEN
      RAISE EXCEPTION 'Invalid exercise day' USING ERRCODE='23514';
    END IF;
    -- A deleted or inaccessible word must not block other offline answers.
    PERFORM FROM public.words WHERE word_id=w AND user_id=actor AND deleted_at IS NULL FOR KEY SHARE;
    IF NOT FOUND THEN CONTINUE; END IF;
    INSERT INTO private.teacher_attempts_v1 VALUES (actor,(e->>'id')::uuid,w,t,d,ms,e)
      ON CONFLICT(owner_id,id) DO NOTHING;
    IF NOT FOUND AND NOT EXISTS (SELECT FROM private.teacher_attempts_v1 a
        WHERE a.owner_id=actor AND a.id=(e->>'id')::uuid AND a.fact=e) THEN
      RAISE EXCEPTION 'Conflicting teacher fact' USING ERRCODE='23514';
    END IF;
  END LOOP;
  RETURN true;
END $$;

-- Bounded, all-or-nothing snapshots. A missing first answer must never be
-- replaced by a later attempt. Review corrections remain authoritative.
CREATE FUNCTION public.teacher_memory_v1(p_user_id uuid,p_day date,p_words uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE actor uuid:=auth.uid(); facts jsonb; reviews jsonb; cards uuid[];
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Invalid teacher owner' USING ERRCODE='42501';
  END IF;
  IF p_day IS NULL OR abs(p_day-current_date)>1 OR p_words IS NULL OR cardinality(p_words)>25 THEN
    RAISE EXCEPTION 'Invalid teacher window' USING ERRCODE='23514';
  END IF;
  SELECT ARRAY(SELECT word_id FROM public.words WHERE user_id=actor AND word_id=ANY(p_words)
    AND deleted_at IS NULL ORDER BY word_id) INTO cards;
  WITH bounds AS (
    SELECT w.word_id,greatest(c.changed_at,(SELECT max(r.reset_at) FROM public.learning_resets r
      WHERE r.word_id=w.word_id AND r.user_id=actor),'-infinity'::timestamptz) AS since
    FROM unnest(cards) w(word_id) LEFT JOIN private.teacher_changes_v1 c USING(word_id)
  ), attempts AS (
    SELECT a.fact FROM bounds b JOIN private.teacher_attempts_v1 a USING(word_id)
    WHERE a.owner_id=actor AND a.day BETWEEN p_day-89 AND p_day+1
      AND to_timestamp(a.occurred/1000.0)>b.since LIMIT 1001
  ), ledger AS (
    SELECT e.event_id AS id,e.word_id AS word,e.review_date AS day,
      floor(extract(epoch FROM e.reviewed_at)*1000)::bigint AS at,
      (e.review_mode='recognition' AND e.answered_correctly IS TRUE AND e.assessment<>'again') AS recognized
    FROM bounds b JOIN public.effective_review_events e USING(word_id)
    WHERE e.user_id=actor AND e.review_date BETWEEN p_day-29 AND p_day
      AND e.reviewed_at>b.since LIMIT 1001
  )
  SELECT coalesce((SELECT jsonb_agg(fact) FROM attempts),'[]'::jsonb),
    coalesce((SELECT jsonb_agg(l) FROM ledger l),'[]'::jsonb) INTO facts,reviews;
  IF jsonb_array_length(facts)>1000 OR jsonb_array_length(reviews)>1000 THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('owner',actor,'day',p_day,'words',cards,'events',facts,'reviews',reviews);
END $$;
REVOKE ALL ON FUNCTION public.sync_teacher_memory_v1(uuid,jsonb),
  public.teacher_memory_v1(uuid,date,uuid[]) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_teacher_memory_v1(uuid,jsonb),
  public.teacher_memory_v1(uuid,date,uuid[]) TO authenticated;
COMMIT;
