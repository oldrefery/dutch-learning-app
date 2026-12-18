BEGIN;

-- Client milestones are hints. Only server receipts and review_events count
-- as saved cards and assessments. Keep the first occurrence across devices.
CREATE TABLE private.onboarding_steps_v1 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  step text NOT NULL CHECK (step IN ('shown','started','failed','question')),
  platform text NOT NULL CHECK (platform IN ('web','ios','android')),
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (owner_id, step)
);
CREATE TABLE private.first_lessons_v1 (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  platform text NOT NULL CHECK (platform IN ('web','ios','android')),
  prepared_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  collection_id uuid NOT NULL,
  pack_id text NOT NULL,
  version text NOT NULL,
  entry_ids text[] NOT NULL CHECK (cardinality(entry_ids) = 3),
  word_ids uuid[] NOT NULL CHECK (cardinality(word_ids) = 3)
);
ALTER TABLE private.onboarding_steps_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.first_lessons_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.onboarding_steps_v1, private.first_lessons_v1 FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.record_onboarding_step_v1(p_user_id uuid, p_step text, p_platform text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'authentication-required' USING ERRCODE = '42501';
  END IF;
  IF p_step = 'question' AND NOT EXISTS (
    SELECT FROM private.first_lessons_v1 WHERE owner_id = p_user_id
  ) THEN RETURN false; END IF;
  INSERT INTO private.onboarding_steps_v1(owner_id, step, platform)
    VALUES(p_user_id, p_step, p_platform) ON CONFLICT DO NOTHING;
  RETURN FOUND;
END;
$$;

-- One explicit tap, one transaction. No client-supplied content, destination
-- or pack ids. A lost response must never recreate a deleted or moved card.
CREATE FUNCTION public.start_first_lesson_v1(p_user_id uuid, p_day date, p_platform text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' SET timezone = 'UTC' AS $$
DECLARE
  lesson private.first_lessons_v1;
  fresh_count integer;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id THEN
    RAISE EXCEPTION 'authentication-required' USING ERRCODE = '42501';
  END IF;
  IF p_platform IS NULL OR p_platform NOT IN ('web','ios','android')
    OR p_day IS NULL OR abs(p_day - current_date) > 1 THEN
    RAISE EXCEPTION 'invalid-lesson-request';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('first-lesson:' || p_user_id::text, 0));
  IF EXISTS (SELECT FROM public.review_events WHERE user_id = p_user_id) THEN
    RAISE EXCEPTION 'already-reviewed';
  END IF;
  SELECT * INTO lesson FROM private.first_lessons_v1 WHERE owner_id = p_user_id;
  IF NOT FOUND THEN
    IF EXISTS (SELECT FROM public.words WHERE user_id = p_user_id AND deleted_at IS NULL) THEN
      RAISE EXCEPTION 'vocabulary-not-empty';
    END IF;
    lesson.pack_id := 'dutch-a1-01';
    SELECT p.current_version INTO STRICT lesson.version
    FROM public.official_content_packs p JOIN public.official_content_pack_versions v
      ON p.pack_id = v.pack_id AND p.current_version = v.version
    WHERE p.pack_id = lesson.pack_id AND p.published_at IS NOT NULL AND p.cefr_level = 'A1'
      AND v.review_status = 'published' AND v.manifest#>>'{content_review,status}' = 'approved'
    FOR SHARE OF p,v;

    SELECT array_agg(m.pack_entry_id ORDER BY t.n) INTO lesson.entry_ids
    FROM (VALUES (1,'de','kat'), (2,'het','bos'), (3,'de','klok')) t(n,article,lemma)
    JOIN private.official_dictionary_mappings m ON m.pack_id = lesson.pack_id AND m.version = lesson.version
    JOIN public.dictionary_revisions r ON r.revision_id = m.revision_id AND r.entry_id = m.entry_id
      AND r.content->>'article' = t.article AND r.content->>'dutch_lemma' = t.lemma
      AND r.content->>'part_of_speech' = 'noun' AND r.review_status = 'published'
    HAVING count(*) = 3 AND count(DISTINCT t.n) = 3;
    IF lesson.entry_ids IS NULL THEN RAISE EXCEPTION 'lesson-unavailable'; END IF;

    SELECT collection_id INTO lesson.collection_id FROM public.collections
    WHERE user_id = p_user_id AND is_shared IS NOT TRUE
    ORDER BY (name = 'My Words') DESC, created_at, collection_id LIMIT 1 FOR UPDATE;
    IF NOT FOUND THEN
      IF EXISTS (SELECT FROM public.collections WHERE user_id = p_user_id) THEN
        RAISE EXCEPTION 'private-collection-required';
      END IF;
      INSERT INTO public.collections(user_id, name) VALUES(p_user_id, 'My Words')
      RETURNING collection_id INTO lesson.collection_id;
    END IF;
    SELECT array_agg(w.word_id ORDER BY array_position(ARRAY['kat','bos','klok'], w.dutch_lemma::text))
    INTO lesson.word_ids
    FROM public.import_official_dictionary_pack_v1(
      lesson.collection_id, lesson.pack_id, lesson.version, lesson.entry_ids
    ) w WHERE w.user_id = p_user_id AND w.collection_id = lesson.collection_id
      AND w.dictionary_revision_id IS NOT NULL;
    -- Reject concurrent imports. Only change the due date on this transaction's own inserts.
    UPDATE public.words SET next_review_date = p_day
    WHERE word_id = ANY(lesson.word_ids) AND user_id = p_user_id
      AND last_reviewed_at IS NULL AND xmin = pg_current_xact_id()::xid;
    GET DIAGNOSTICS fresh_count = ROW_COUNT;
    IF fresh_count <> 3 THEN RAISE EXCEPTION 'lesson-import-conflict'; END IF;
    INSERT INTO private.first_lessons_v1(owner_id, platform, collection_id, pack_id, version, entry_ids, word_ids)
    VALUES(p_user_id, p_platform, lesson.collection_id, lesson.pack_id, lesson.version, lesson.entry_ids, lesson.word_ids);
  END IF;
  IF (SELECT count(*) FROM public.words WHERE user_id = p_user_id AND deleted_at IS NULL
      AND collection_id = lesson.collection_id AND word_id = ANY(lesson.word_ids)) <> 3 THEN
    RAISE EXCEPTION 'lesson-changed';
  END IF;
  RETURN jsonb_build_object('collectionId',lesson.collection_id,'packId',lesson.pack_id,
    'version',lesson.version,'entryIds',lesson.entry_ids,'wordIds',lesson.word_ids);
END;
$$;

REVOKE ALL ON FUNCTION public.start_first_lesson_v1(uuid,date,text),
  public.record_onboarding_step_v1(uuid,text,text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.start_first_lesson_v1(uuid,date,text),
  public.record_onboarding_step_v1(uuid,text,text) TO authenticated;
COMMIT;
