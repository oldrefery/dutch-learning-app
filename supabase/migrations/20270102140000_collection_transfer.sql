-- A retry after a lost response must not create another collection. Retain
-- only a digest of the confirmed selection, never labels or word contents.
CREATE TABLE private.collection_resolutions_v1 (
  owner_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  source_id uuid NOT NULL,
  fingerprint bytea NOT NULL,
  destination uuid,
  PRIMARY KEY (owner_id, source_id)
);

-- Old mobile versions could turn a missing collection into ID-only word
-- tombstones before downloading the new placement. Protect only moved cards.
CREATE TABLE private.transferred_words_v1 (
  word_id uuid PRIMARY KEY REFERENCES public.words(word_id) ON DELETE CASCADE
);
ALTER TABLE private.collection_resolutions_v1 ENABLE ROW LEVEL SECURITY;
ALTER TABLE private.transferred_words_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.collection_resolutions_v1, private.transferred_words_v1
  FROM PUBLIC, anon, authenticated, service_role;

CREATE FUNCTION private.guard_transferred_word_v1() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF EXISTS (SELECT FROM private.transferred_words_v1 WHERE word_id = OLD.word_id)
    AND (nullif(current_setting('request.headers',true),'')::jsonb ->> 'x-woordenaar-collection')
      IS DISTINCT FROM OLD.collection_id::text THEN
    RAISE EXCEPTION 'collection_changed';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.guard_transferred_word_v1() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER guard_transferred_word_v1 BEFORE UPDATE OF deleted_at ON public.words
FOR EACH ROW WHEN (current_user = 'authenticated' AND OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL)
EXECUTE FUNCTION private.guard_transferred_word_v1();

CREATE FUNCTION public.resolve_collection_v1(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  source uuid := (p_request->>'sourceId')::uuid;
  dest uuid := (p_request->>'targetId')::uuid;
  action text := p_request->>'mode';
  label text := p_request->>'targetName';
  expected uuid[];
  actual uuid[];
  signature bytea;
  receipt private.collection_resolutions_v1%ROWTYPE;
  affected integer;
BEGIN
  IF actor IS NULL OR actor IS DISTINCT FROM (p_request->>'ownerId')::uuid THEN
    RAISE EXCEPTION 'collection_forbidden';
  END IF;
  IF source IS NULL OR action IS NULL OR action NOT IN ('move','create','delete')
     OR (action = 'move') <> (dest IS NOT NULL) OR dest = source
     OR jsonb_typeof(p_request->'wordIds') IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'collection_invalid';
  END IF;

  SELECT ARRAY(SELECT value::uuid FROM jsonb_array_elements_text(p_request->'wordIds')
    ORDER BY value::uuid) INTO expected;
  signature := sha256(convert_to(((p_request - 'wordIds') ||
    jsonb_build_object('wordIds',expected))::text,'UTF8'));
  PERFORM pg_advisory_xact_lock(hashtextextended('collection:' || actor::text,0));
  SELECT * INTO receipt FROM private.collection_resolutions_v1
    WHERE owner_id = actor AND source_id = source;
  IF FOUND THEN
    IF receipt.fingerprint <> signature THEN RAISE EXCEPTION 'collection_changed'; END IF;
    RETURN jsonb_build_object('targetId',receipt.destination,'count',cardinality(expected));
  END IF;

  -- Parent locks also fence concurrent FK inserts. Lock both parents in a
  -- stable order before inspecting the exact set of active cards.
  PERFORM 1 FROM public.collections WHERE user_id = actor AND collection_id IN (source,dest)
    ORDER BY collection_id FOR UPDATE;
  IF NOT EXISTS (SELECT FROM public.collections WHERE user_id = actor AND collection_id = source
     AND name = p_request->>'sourceName' AND to_jsonb(coalesce(is_shared,false)) = p_request->'sourceShared')
  THEN RAISE EXCEPTION 'collection_changed'; END IF;
  IF public.get_user_access_level(actor) IS DISTINCT FROM 'full_access' AND
     (action <> 'delete' OR NOT EXISTS (SELECT FROM public.collections WHERE user_id = actor AND collection_id <> source))
  THEN RAISE EXCEPTION 'collection_forbidden'; END IF;

  PERFORM 1 FROM public.words WHERE collection_id = source ORDER BY word_id FOR UPDATE;
  IF EXISTS (SELECT FROM public.words WHERE collection_id = source AND user_id <> actor)
    THEN RAISE EXCEPTION 'collection_changed'; END IF;
  SELECT ARRAY(SELECT word_id FROM public.words WHERE collection_id = source
    AND user_id = actor AND deleted_at IS NULL ORDER BY word_id) INTO actual;
  IF actual IS DISTINCT FROM expected OR (action <> 'delete' AND cardinality(actual) = 0)
    THEN RAISE EXCEPTION 'collection_changed'; END IF;

  IF action = 'move' THEN
    IF NOT EXISTS (SELECT FROM public.collections WHERE collection_id = dest AND user_id = actor
      AND name = label AND to_jsonb(coalesce(is_shared,false)) = p_request->'targetShared')
    THEN RAISE EXCEPTION 'collection_changed'; END IF;
  ELSIF action = 'create' THEN
    label := btrim(label);
    IF label IS NULL OR length(label) NOT BETWEEN 1 AND 50 OR label !~ '[^[:space:]]'
      THEN RAISE EXCEPTION 'collection_invalid'; END IF;
    IF EXISTS (SELECT FROM public.collections WHERE user_id = actor AND lower(btrim(name)) = lower(label))
      THEN RAISE EXCEPTION 'collection_duplicate'; END IF;
    INSERT INTO public.collections(user_id,name,is_shared) VALUES (actor,label,false)
      RETURNING collection_id INTO dest;
  END IF;
  IF action = 'delete' THEN
    UPDATE public.words SET deleted_at = clock_timestamp()
      WHERE user_id = actor AND collection_id = source AND deleted_at IS NULL;
  ELSE
    INSERT INTO private.transferred_words_v1(word_id) SELECT unnest(actual) ON CONFLICT DO NOTHING;
    UPDATE public.words SET collection_id = dest
      WHERE user_id = actor AND collection_id = source AND deleted_at IS NULL;
  END IF;
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> cardinality(expected) THEN RAISE EXCEPTION 'collection_changed'; END IF;
  DELETE FROM public.collections WHERE collection_id = source AND user_id = actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'collection_changed'; END IF;
  INSERT INTO private.collection_resolutions_v1(owner_id,source_id,fingerprint,destination)
    VALUES (actor,source,signature,dest);
  RETURN jsonb_build_object('targetId',dest,'count',affected);
END $$;
REVOKE ALL ON FUNCTION public.resolve_collection_v1(jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_collection_v1(jsonb) TO authenticated;
