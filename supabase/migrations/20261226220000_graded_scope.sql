BEGIN;
-- v1 clients keep their exact 19-key payload and cannot overwrite course preferences.
ALTER TABLE private.learning_scopes ADD COLUMN course jsonb;

CREATE FUNCTION public.learning_scope_v2(
  p_user_id uuid, p_expected integer DEFAULT NULL, p_profile jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  steps constant text[] := ARRAY['A1.1','A1.2','A2.1','A2.2','B1.1','B1.2','B1.3','B2.1','B2.2','B2.3'];
  skills constant text[] := ARRAY['comparison','superlative','diminutive','imperative','infinitiveTe','ordinal','necessity','quantityEr','temporal','indefinite','relative','erPrep','formal','tenseContrast','nuance'];
  incoming jsonb := p_profile->'course';
  saved private.learning_scopes;
  result jsonb;
BEGIN
  IF auth.uid() IS NULL OR auth.uid() IS DISTINCT FROM p_user_id OR
    coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid profile owner' USING ERRCODE='42501';
  END IF;
  IF p_profile IS NOT NULL AND jsonb_typeof(p_profile)<>'object' THEN
    RAISE EXCEPTION 'Invalid profile' USING ERRCODE='23514';
  END IF;
  IF incoming IS NOT NULL THEN
    IF jsonb_typeof(incoming)<>'object' OR octet_length(incoming::text)>1024 OR
      NOT (incoming ?& ARRAY['current','completed','skills']) OR
      incoming - ARRAY['current','completed','skills'] <> '{}'::jsonb OR
      (incoming->>'current' IS NOT NULL AND NOT (incoming->>'current'=ANY(steps))) OR
      (incoming->>'completed' IS NOT NULL AND NOT (incoming->>'completed'=ANY(steps))) OR
      array_position(steps,incoming->>'completed')>=array_position(steps,incoming->>'current') OR
      jsonb_typeof(incoming->'skills') <> 'object' THEN
      RAISE EXCEPTION 'Invalid course' USING ERRCODE='23514';
    END IF;
    IF (incoming->'skills') - skills <> '{}'::jsonb OR EXISTS (
      SELECT FROM jsonb_each(incoming->'skills') s WHERE s.value NOT IN ('1'::jsonb,'2'::jsonb)
    ) THEN
      RAISE EXCEPTION 'Invalid construction' USING ERRCODE='23514';
    END IF;
  END IF;
  -- Same transaction lock as v1, review and transfer. An edit touching both
  -- parts advances the revision once. Pure reads never create a profile.
  PERFORM pg_advisory_xact_lock(hashtextextended(p_user_id::text,851));
  result := public.learning_scope_v1(p_user_id,p_expected,p_profile - 'course');
  IF p_profile IS NOT NULL AND result->>'conflict'='false' THEN
    UPDATE private.learning_scopes SET course=incoming,revision=p_expected+1,updated_at=now()
      WHERE owner_id=p_user_id AND course IS DISTINCT FROM incoming;
  END IF;
  SELECT * INTO saved FROM private.learning_scopes WHERE owner_id=p_user_id;
  IF NOT FOUND THEN RETURN result; END IF;
  RETURN result || jsonb_build_object('revision',saved.revision,'profile',
    CASE WHEN saved.course IS NULL THEN saved.profile
      ELSE saved.profile || jsonb_build_object('course',saved.course) END);
END;
$$;
REVOKE ALL ON FUNCTION public.learning_scope_v2(uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.learning_scope_v2(uuid,integer,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
