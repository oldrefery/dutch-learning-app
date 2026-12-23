BEGIN;

-- No backfill. Existing clients retain their data and never call this endpoint.
CREATE TABLE private.learning_scopes (
  owner_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision > 0),
  profile jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE private.learning_scopes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.learning_scopes FROM PUBLIC, anon, authenticated;

-- Reads have neither optional argument. Compare under the same lock even
-- for the first insert. Stale devices must explicitly reconcile a conflict.
CREATE FUNCTION public.learning_scope_v1(
  p_user_id uuid, p_expected integer DEFAULT NULL, p_profile jsonb DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  saved private.learning_scopes;
  topics constant text[] := ARRAY[
    'present','articles','spelling','prepositions','plural','adjective','question','inversion','negative','modal','separable','reflexive','subordinate','past','perfect','pluperfect','future','conditional','passive'
  ];
  conflict boolean := false;
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
     coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
    RAISE EXCEPTION 'Invalid profile owner' USING ERRCODE='42501';
  END IF;
  IF p_profile IS NOT NULL OR p_expected IS NOT NULL THEN
    IF p_expected IS NULL OR p_expected < 0 OR p_profile IS NULL OR
       jsonb_typeof(p_profile) <> 'object' OR octet_length(p_profile::text)>2048 OR
       NOT (p_profile ?& ARRAY['language','topics','mode']) OR
       p_profile - ARRAY['language','topics','mode'] <> '{}'::jsonb OR
       coalesce(p_profile->>'language','') NOT IN ('ru','en') OR
       coalesce(p_profile->>'mode','') NOT IN ('guided','open') OR
       jsonb_typeof(p_profile->'topics') <> 'object' THEN
      RAISE EXCEPTION 'Invalid learning profile' USING ERRCODE='23514';
    END IF;
    IF NOT (p_profile->'topics' ?& topics) OR (p_profile->'topics') - topics <> '{}'::jsonb OR
       EXISTS (SELECT FROM jsonb_each(p_profile->'topics') t
        WHERE t.value NOT IN ('0'::jsonb,'1'::jsonb,'2'::jsonb)
           OR (p_profile->>'mode'='open' AND t.value <> '2'::jsonb)) THEN
      RAISE EXCEPTION 'Invalid learning topics' USING ERRCODE='23514';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(actor::text, 851));
  END IF;
  SELECT * INTO saved FROM private.learning_scopes WHERE owner_id=actor;
  IF p_profile IS NOT NULL THEN
    conflict := coalesce(saved.revision,0) <> p_expected;
    IF NOT conflict AND saved.profile IS DISTINCT FROM p_profile THEN
      INSERT INTO private.learning_scopes(owner_id,revision,profile)
      VALUES (actor,p_expected+1,p_profile)
      ON CONFLICT (owner_id) DO UPDATE SET profile=excluded.profile,
        revision=excluded.revision,updated_at=now() RETURNING * INTO saved;
    END IF;
  END IF;
  RETURN jsonb_build_object('owner',actor,'revision',coalesce(saved.revision,0),
    'profile',saved.profile,'conflict',conflict);
END;
$$;
REVOKE ALL ON FUNCTION public.learning_scope_v1(uuid,integer,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.learning_scope_v1(uuid,integer,jsonb) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
