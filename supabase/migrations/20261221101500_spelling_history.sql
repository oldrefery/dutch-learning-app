-- A spelling day is independent of the review schedule. A reveal or miss on
-- either device wins over any number of correct retries on the same local day.
CREATE TABLE private.spelling_practice_days (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  word_id uuid NOT NULL REFERENCES public.words(word_id) ON DELETE CASCADE,
  day date NOT NULL,
  correct boolean NOT NULL,
  PRIMARY KEY (user_id, word_id, day)
);
CREATE INDEX spelling_days_by_word ON private.spelling_practice_days (word_id);
REVOKE ALL ON private.spelling_practice_days FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.sync_spelling_practice_v1(p_user_id uuid, p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Invalid spelling owner' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array'
    OR jsonb_array_length(p_events) > 200 THEN
    RAISE EXCEPTION 'Invalid spelling batch';
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(p_events) e
    WHERE jsonb_typeof(e) <> 'object'
      OR jsonb_typeof(e->'word_id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(e->'day') IS DISTINCT FROM 'string'
      OR jsonb_typeof(e->'correct') IS DISTINCT FROM 'boolean'
      OR e - 'word_id' - 'day' - 'correct' <> '{}'::jsonb
      OR e->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR (e->>'day')::date NOT BETWEEN DATE '2026-01-01' AND current_date + 1
  ) THEN
    RAISE EXCEPTION 'Invalid spelling day';
  END IF;

  INSERT INTO private.spelling_practice_days AS saved(user_id,word_id,day,correct)
  SELECT actor,w.word_id,e.day,bool_and(e.correct)
  FROM jsonb_to_recordset(p_events) AS e(word_id uuid,day date,correct boolean)
  JOIN public.words w ON w.word_id=e.word_id AND w.user_id=actor AND w.deleted_at IS NULL
  GROUP BY w.word_id,e.day ORDER BY w.word_id,e.day
  ON CONFLICT (user_id,word_id,day) DO UPDATE SET correct=false
    WHERE saved.correct AND NOT excluded.correct;

  RETURN (
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'word_id',s.word_id,'day',s.day,'correct',s.correct
    ) ORDER BY s.day,s.word_id),'[]'::jsonb)
    FROM private.spelling_practice_days s
    JOIN public.words w ON w.word_id=s.word_id AND w.user_id=actor AND w.deleted_at IS NULL
    WHERE s.user_id=actor
    -- Opening the screen pulls the history. An answer only needs its receipt.
    AND (p_events='[]'::jsonb OR (s.word_id,s.day) IN (
      SELECT e.word_id,e.day FROM jsonb_to_recordset(p_events) e(word_id uuid,day date)
    ))
  );
END;
$$;
REVOKE ALL ON FUNCTION public.sync_spelling_practice_v1(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sync_spelling_practice_v1(uuid,jsonb) TO authenticated;
