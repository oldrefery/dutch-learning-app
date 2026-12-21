BEGIN;

-- Separate from words, review scheduling and the weekly transfer experiment.
-- The client uses word_id as an opaque practice key, never free-form input.
CREATE TABLE private.skill_practice_days (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  skill_id text NOT NULL,
  article_word uuid REFERENCES public.words(word_id) ON DELETE CASCADE,
  day date NOT NULL,
  correct boolean NOT NULL,
  hinted boolean NOT NULL,
  CHECK (NOT (hinted AND correct)),
  CHECK ((article_word IS NOT NULL) = (skill_id LIKE 'articles:%')),
  PRIMARY KEY (user_id,skill_id,day)
);
CREATE INDEX skill_days_by_word ON private.skill_practice_days(article_word) WHERE article_word IS NOT NULL;
ALTER TABLE private.skill_practice_days ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.skill_practice_days FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.sync_skill_practice_v1(p_user_id uuid, p_events jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  actor uuid := auth.uid();
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'Invalid skill owner' USING ERRCODE='42501';
  END IF;
  IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR jsonb_array_length(p_events)>200 THEN
    RAISE EXCEPTION 'Invalid skill batch';
  END IF;
  IF EXISTS (
    SELECT FROM jsonb_array_elements(p_events) e
    WHERE jsonb_typeof(e) <> 'object'
      OR jsonb_typeof(e->'word_id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(e->'day') IS DISTINCT FROM 'string'
      OR jsonb_typeof(e->'correct') IS DISTINCT FROM 'boolean'
      OR (e ? 'hinted' AND jsonb_typeof(e->'hinted') <> 'boolean')
      OR e - ARRAY['word_id','day','correct','hinted'] <> '{}'::jsonb
      OR e->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      OR (e->>'day')::date NOT BETWEEN DATE '2026-01-01' AND current_date+1
      OR (e->>'word_id' !~ '^articles:[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}:(de|het)$'
        AND e->>'word_id' NOT IN (
          'prepositions:wachten-op','prepositions:clock-time','prepositions:luisteren-naar',
          'prepositions:houden-van','prepositions:denken-aan','prepositions:rekenen-op',
          'prepositions:transport-met','prepositions:thanks-voor',
          'prepositions:zich-ontfermen-over','prepositions:zich-kenmerken-door'))
  ) THEN
    RAISE EXCEPTION 'Invalid skill day';
  END IF;

  INSERT INTO private.skill_practice_days AS saved(user_id,skill_id,article_word,day,correct,hinted)
  SELECT actor,e.word_id,w.word_id,e.day,
    bool_and(e.correct AND NOT coalesce(e.hinted,false)),bool_or(coalesce(e.hinted,false))
  FROM jsonb_to_recordset(p_events) e(word_id text,day date,correct boolean,hinted boolean)
  LEFT JOIN public.words w ON w.user_id=actor AND w.deleted_at IS NULL
    AND w.word_id=CASE WHEN e.word_id LIKE 'articles:%' THEN split_part(e.word_id,':',2)::uuid END
  WHERE w.word_id IS NOT NULL OR e.word_id LIKE 'prepositions:%'
  GROUP BY e.word_id,w.word_id,e.day ORDER BY e.word_id,e.day
  ON CONFLICT (user_id,skill_id,day) DO UPDATE SET
    correct=saved.correct AND excluded.correct, hinted=saved.hinted OR excluded.hinted
  WHERE (saved.correct AND NOT excluded.correct) OR (excluded.hinted AND NOT saved.hinted);

  RETURN (
    WITH days AS (
      SELECT s.skill_id,s.day,s.correct,s.hinted
      FROM private.skill_practice_days s
      WHERE s.user_id=actor AND (s.article_word IS NULL OR EXISTS (
        SELECT FROM public.words w WHERE w.word_id=s.article_word AND w.user_id=actor AND w.deleted_at IS NULL
      )) AND (p_events='[]'::jsonb OR (s.skill_id,s.day) IN (
        SELECT e.word_id,e.day FROM jsonb_to_recordset(p_events) e(word_id text,day date)
      ))
      UNION ALL
      -- A new device can see prior measured answers even before the old client upgrades.
      SELECT 'prepositions:'||g.goal,(a->>'day')::date,
        (a->>'correct')::boolean AND a->>'method'<>'hint',a->>'method'='hint'
      FROM private.preposition_goals_v2 g
      CROSS JOIN LATERAL (VALUES(g.first_answer),(g.transfer)) AS answers(a)
      WHERE p_events='[]'::jsonb AND g.owner_id=actor AND a IS NOT NULL
    ), merged AS (
      SELECT skill_id,day,bool_and(correct) AS correct,bool_or(hinted) AS hinted
      FROM days GROUP BY skill_id,day
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object(
      'word_id',skill_id,'day',day,'correct',correct,'hinted',hinted
    ) ORDER BY day,skill_id),'[]'::jsonb) FROM merged
  );
END;
$$;
REVOKE ALL ON FUNCTION public.sync_skill_practice_v1(uuid,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.sync_skill_practice_v1(uuid,jsonb) TO authenticated;
COMMIT;
