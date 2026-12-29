BEGIN;

-- A private display preference for one owner's card and one dictionary sense.
-- A cleared preference keeps its version so an old preview cannot overwrite it.
CREATE TABLE private.card_illustrations (
  word_id uuid NOT NULL REFERENCES public.words(word_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entry_id uuid NOT NULL REFERENCES public.dictionary_entries(entry_id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  object_name text CHECK (object_name ~ '^[0-9a-f]{64}[.](jpg|png|webp)$'),
  PRIMARY KEY (word_id, user_id, entry_id)
);
ALTER TABLE private.card_illustrations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.card_illustrations FROM PUBLIC, anon, authenticated, service_role;
CREATE INDEX card_illustrations_owner ON private.card_illustrations(user_id);

CREATE FUNCTION private.illustration_records(p_actor uuid, p_word_ids uuid[])
RETURNS jsonb LANGUAGE sql STABLE SET search_path = '' AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'wordId', t.word_id, 'entryId', t.entry_id, 'revisionId', t.revision_id,
    'version', t.version, 'objectName', t.object_name,
    'imageOverride', s.overrides #>> '{image_url,op}')
    || CASE WHEN c.version IS NULL THEN '{}'::jsonb ELSE
      jsonb_build_object('personalVersion', c.version, 'personalObjectName', c.object_name)
    END ORDER BY t.word_id), '[]'::jsonb)
  FROM private.dictionary_illustration_targets t
  LEFT JOIN public.word_content_state s ON s.word_id = t.word_id AND s.user_id = t.user_id
  LEFT JOIN private.card_illustrations c ON c.word_id = t.word_id
    AND c.user_id = t.user_id AND c.entry_id = t.entry_id
  WHERE t.user_id = p_actor AND t.word_id = ANY(p_word_ids);
$$;
REVOKE ALL ON FUNCTION private.illustration_records(uuid,uuid[]) FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_shared_illustrations_v1(p_word_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR p_word_ids IS NULL OR cardinality(p_word_ids) > 200 THEN
    RAISE EXCEPTION 'Invalid illustration request' USING ERRCODE = '22023';
  END IF;
  RETURN private.illustration_records(auth.uid(), p_word_ids);
END;
$$;

-- Only the verified Edge Function may apply a signed preview. A null name
-- restores the original card (including pre-existing image overrides).
CREATE FUNCTION public.set_card_illustration_v1(
  p_actor uuid, p_word_id uuid, p_entry_id uuid, p_revision_id uuid,
  p_expected_version integer, p_object_name text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  prior jsonb;
  v integer;
BEGIN
  IF p_expected_version IS NULL OR p_expected_version < 0 OR
     p_object_name !~ '^[0-9a-f]{64}[.](jpg|png|webp)$' THEN
    RAISE EXCEPTION 'Invalid illustration request' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.words w
    JOIN public.user_access_levels a ON a.user_id = w.user_id
    WHERE w.word_id = p_word_id AND w.user_id = p_actor AND w.deleted_at IS NULL
      AND w.dictionary_entry_id = p_entry_id AND a.access_level = 'full_access'
    FOR NO KEY UPDATE OF w FOR SHARE OF a;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.dictionary_entry_heads h
    JOIN public.dictionary_entries e ON e.entry_id = h.entry_id
    JOIN public.dictionary_revisions r ON r.revision_id = h.revision_id
    WHERE h.entry_id = p_entry_id FOR SHARE OF h, e, r;
  prior := private.illustration_records(p_actor, ARRAY[p_word_id])->0;
  IF prior IS NULL OR (prior->>'revisionId')::uuid IS DISTINCT FROM p_revision_id THEN
    RETURN NULL;
  END IF;
  v := COALESCE((prior->>'personalVersion')::integer, 0);
  IF v <> p_expected_version THEN
    IF v = p_expected_version + 1 AND (prior->>'personalObjectName') IS NOT DISTINCT FROM p_object_name THEN
      RETURN prior;
    END IF;
    RETURN NULL;
  END IF;
  INSERT INTO private.card_illustrations(word_id, user_id, entry_id, version, object_name)
    VALUES (p_word_id, p_actor, p_entry_id, v + 1, p_object_name)
    ON CONFLICT (word_id, user_id, entry_id) DO UPDATE SET
      version = EXCLUDED.version, object_name = EXCLUDED.object_name;
  RETURN private.illustration_records(p_actor, ARRAY[p_word_id])->0;
END;
$$;
REVOKE ALL ON FUNCTION public.set_card_illustration_v1(uuid,uuid,uuid,uuid,integer,text)
  FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.set_card_illustration_v1(uuid,uuid,uuid,uuid,integer,text) TO service_role;
COMMIT;
