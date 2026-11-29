BEGIN;

CREATE TABLE private.shared_collection_import_targets (
  owner_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_collection_id UUID NOT NULL REFERENCES public.collections(collection_id) ON DELETE CASCADE,
  target_collection_id UUID NOT NULL UNIQUE REFERENCES public.collections(collection_id) ON DELETE CASCADE,
  PRIMARY KEY (owner_id, source_collection_id)
);

ALTER TABLE private.shared_collection_import_targets ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.shared_collection_import_targets FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_shared_collection_import_target_v1(p_share_token UUID)
RETURNS UUID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  actor UUID := auth.uid();
  source public.collections%ROWTYPE;
  target UUID;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'authentication-required' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO source FROM public.collections
  WHERE share_token = p_share_token AND is_shared
  FOR SHARE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM public.words
    WHERE collection_id = source.collection_id AND user_id = source.user_id
      AND deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'shared-collection-unavailable' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries from the same recipient for the same source collection.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended(actor::TEXT || ':' || source.collection_id::TEXT, 0)
  );

  SELECT c.collection_id INTO target
  FROM private.shared_collection_import_targets t
  JOIN public.collections c ON c.collection_id = t.target_collection_id
  WHERE t.owner_id = actor AND t.source_collection_id = source.collection_id
    AND c.user_id = actor
  FOR KEY SHARE OF c;
  IF FOUND THEN RETURN target; END IF;

  INSERT INTO public.collections (name, user_id, is_shared)
  VALUES (source.name, actor, FALSE)
  RETURNING collection_id INTO target;

  INSERT INTO private.shared_collection_import_targets
    (owner_id, source_collection_id, target_collection_id)
  VALUES (actor, source.collection_id, target);

  RETURN target;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.create_shared_collection_import_target_v1(UUID)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_shared_collection_import_target_v1(UUID)
  TO authenticated;

COMMIT;
