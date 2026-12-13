-- A picture belongs to one published dictionary sense. Personal images, card
-- content, dictionary revisions and review scheduling are never rewritten here.
BEGIN;

CREATE TABLE private.dictionary_illustration_versions (
  entry_id uuid NOT NULL,
  version integer NOT NULL CHECK (version > 0),
  revision_id uuid NOT NULL,
  object_name text CHECK (object_name ~ '^[0-9a-f]{64}[.](jpg|png|webp)$'),
  actor_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  restored_from integer,
  reason text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (entry_id, version),
  FOREIGN KEY (entry_id, revision_id)
    REFERENCES public.dictionary_revisions(entry_id, revision_id),
  CHECK ((restored_from IS NULL AND reason IS NULL AND object_name IS NOT NULL)
    OR (restored_from IS NOT NULL AND restored_from BETWEEN 0 AND version - 2
      AND reason IS NOT NULL AND length(btrim(reason)) BETWEEN 1 AND 500))
);
REVOKE ALL ON private.dictionary_illustration_versions FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE private.dictionary_illustration_versions ENABLE ROW LEVEL SECURITY;
-- The existing audit guard only permits clearing actor_id on account removal.
CREATE TRIGGER protect_dictionary_illustration_versions
  BEFORE UPDATE OR DELETE ON private.dictionary_illustration_versions
  FOR EACH ROW EXECUTE FUNCTION private.protect_dictionary_head_rollback();

-- Use the current published sense even for a linked snapshot. No personal
-- text, overrides, examples or content from the request enters the prompt.
CREATE VIEW private.dictionary_illustration_targets AS
SELECT w.word_id, w.user_id, e.entry_id, h.revision_id,
  e.lemma, COALESCE(
    CASE WHEN jsonb_typeof(r.content #> '{translations,en,0}') = 'string'
      THEN NULLIF(btrim(r.content #>> '{translations,en,0}'), '') END,
    CASE WHEN jsonb_typeof(r.content #> '{translations,ru,0}') = 'string'
      THEN NULLIF(btrim(r.content #>> '{translations,ru,0}'), '') END
  ) AS translation,
  COALESCE(i.version, 0) AS version, i.object_name
FROM public.words w
JOIN public.dictionary_entries e ON e.entry_id = w.dictionary_entry_id
JOIN public.dictionary_entry_heads h ON h.entry_id = e.entry_id
JOIN public.dictionary_revisions r ON r.entry_id = h.entry_id AND r.revision_id = h.revision_id
LEFT JOIN LATERAL (
  SELECT version, object_name FROM private.dictionary_illustration_versions
  WHERE entry_id = e.entry_id ORDER BY version DESC LIMIT 1
) i ON true
WHERE w.deleted_at IS NULL AND e.state = 'published' AND r.review_status = 'published';
REVOKE ALL ON private.dictionary_illustration_targets FROM PUBLIC, anon, authenticated, service_role;

-- Read-only preflight for the operator. Count explicit personal choices
-- separately from legacy URLs, whose provenance cannot be inferred.
CREATE VIEW private.dictionary_illustration_impact AS
SELECT w.dictionary_content_mode AS mode,
  CASE WHEN w.dictionary_entry_id IS NULL THEN 'unlinked'
       WHEN t.entry_id IS NULL THEN 'unavailable' ELSE 'linked' END AS link_status,
  CASE WHEN s.overrides #>> '{image_url,op}' = 'remove' THEN 'removed'
       WHEN s.overrides #>> '{image_url,op}' = 'set' THEN 'personal'
       WHEN NULLIF(btrim(w.image_url), '') IS NOT NULL THEN 'existing-url'
       ELSE 'no-url' END AS image_source,
  count(*) AS cards, count(DISTINCT t.entry_id) AS senses
FROM public.words w
LEFT JOIN public.word_content_state s ON s.word_id = w.word_id AND s.user_id = w.user_id
LEFT JOIN private.dictionary_illustration_targets t ON t.word_id = w.word_id
WHERE w.deleted_at IS NULL GROUP BY 1, 2, 3;
REVOKE ALL ON private.dictionary_illustration_impact FROM PUBLIC, anon, authenticated, service_role;

-- A separate bounded read keeps the old mobile sync protocol intact. An
-- explicit null at a higher version means an administrator restored the default.
CREATE FUNCTION public.get_shared_illustrations_v1(p_word_ids uuid[])
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF auth.uid() IS NULL OR p_word_ids IS NULL OR cardinality(p_word_ids) > 200 THEN
    RAISE EXCEPTION 'Invalid illustration request' USING ERRCODE = '22023';
  END IF;
  RETURN (SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'wordId', t.word_id, 'entryId', t.entry_id, 'revisionId', t.revision_id,
    'version', t.version, 'objectName', t.object_name,
    'imageOverride', s.overrides #>> '{image_url,op}') ORDER BY t.word_id), '[]'::jsonb)
    FROM private.dictionary_illustration_targets t
    LEFT JOIN public.word_content_state s ON s.word_id = t.word_id AND s.user_id = t.user_id
    WHERE t.user_id = auth.uid() AND t.word_id = ANY(p_word_ids));
END;
$$;

CREATE FUNCTION public.prepare_shared_illustration_v1(p_actor uuid, p_word_id uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT jsonb_build_object('entryId', t.entry_id, 'revisionId', t.revision_id,
    'version', t.version, 'objectName', t.object_name,
    'dutchLemma', t.lemma, 'translation', t.translation)
  FROM private.dictionary_illustration_targets t
  JOIN public.user_access_levels a ON a.user_id = t.user_id AND a.access_level = 'full_access'
  WHERE t.user_id = p_actor AND t.word_id = p_word_id
    AND length(btrim(t.lemma)) BETWEEN 1 AND 200 AND length(t.translation) BETWEEN 1 AND 400;
$$;

-- Only the Edge Function may provide object names, after proof validation.
-- Serialize publishers and administrators on the same entry, then re-read
-- the currently linked word, head, access grant and picture under lock.
CREATE FUNCTION public.publish_shared_illustration_v1(
  p_actor uuid, p_word_id uuid, p_entry_id uuid, p_revision_id uuid,
  p_expected_version integer, p_object_name text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  target jsonb;
  current_version integer;
BEGIN
  IF p_object_name IS NULL OR p_object_name !~ '^[0-9a-f]{64}[.](jpg|png|webp)$'
    OR p_expected_version IS NULL OR p_expected_version < 0 OR p_revision_id IS NULL THEN
    RAISE EXCEPTION 'Invalid illustration' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.words w
    JOIN public.user_access_levels a ON a.user_id = w.user_id
    WHERE w.word_id = p_word_id AND w.user_id = p_actor AND w.deleted_at IS NULL
      AND w.dictionary_entry_id = p_entry_id AND a.access_level = 'full_access'
    FOR SHARE OF w, a;
  IF NOT FOUND THEN RETURN NULL; END IF;
  PERFORM 1 FROM public.dictionary_entries WHERE entry_id = p_entry_id FOR NO KEY UPDATE;
  PERFORM 1 FROM public.dictionary_entry_heads h
    JOIN public.dictionary_revisions r ON r.revision_id = h.revision_id
    WHERE h.entry_id = p_entry_id FOR SHARE OF h, r;

  target := public.prepare_shared_illustration_v1(p_actor, p_word_id);
  IF target IS NULL THEN RETURN NULL; END IF;
  current_version := (target->>'version')::integer;
  IF (target->>'revisionId')::uuid <> p_revision_id OR current_version <> p_expected_version THEN
    IF current_version = p_expected_version + 1 AND target->>'objectName' = p_object_name
      AND (target->>'revisionId')::uuid = p_revision_id THEN
      RETURN jsonb_build_object('status', 'published', 'current', target);
    END IF;
    RETURN jsonb_build_object('status', 'conflict', 'current', target);
  END IF;
  INSERT INTO private.dictionary_illustration_versions
    (entry_id, version, revision_id, object_name, actor_id)
    VALUES (p_entry_id, current_version + 1, p_revision_id, p_object_name, p_actor);
  RETURN jsonb_build_object('status', 'published', 'current',
    target || jsonb_build_object('version', current_version + 1, 'objectName', p_object_name));
END;
$$;

-- Restoring version zero clears the shared layer only. Never copy a private
-- image into it. A rollback is itself a new revision, preventing ABA races.
CREATE FUNCTION public.rollback_shared_illustration_v1(
  p_entry_id uuid, p_expected_version integer, p_restore_version integer, p_reason text
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid := auth.uid();
  head_id uuid;
  latest private.dictionary_illustration_versions%ROWTYPE;
  restored text;
BEGIN
  PERFORM private.require_dictionary_administrator();
  IF p_expected_version IS NULL OR p_restore_version IS NULL OR p_restore_version < 0
    OR p_restore_version >= p_expected_version OR p_reason IS NULL
    OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500 THEN
    RAISE EXCEPTION 'Invalid rollback' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.dictionary_entries
    WHERE entry_id = p_entry_id AND state = 'published' FOR NO KEY UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Unknown entry' USING ERRCODE = '22023'; END IF;
  SELECT h.revision_id INTO STRICT head_id FROM public.dictionary_entry_heads h
    JOIN public.dictionary_revisions r ON r.revision_id = h.revision_id
    WHERE h.entry_id = p_entry_id AND r.review_status = 'published' FOR SHARE OF h, r;
  SELECT * INTO STRICT latest FROM private.dictionary_illustration_versions
    WHERE entry_id = p_entry_id ORDER BY version DESC LIMIT 1;
  IF latest.version <> p_expected_version THEN
    IF latest.version = p_expected_version + 1 AND latest.actor_id = actor
      AND latest.restored_from = p_restore_version AND latest.reason = btrim(p_reason) THEN
      RETURN jsonb_build_object('version', latest.version, 'objectName', latest.object_name);
    END IF;
    RAISE EXCEPTION 'Illustration changed' USING ERRCODE = '40001';
  END IF;
  IF p_restore_version > 0 THEN
    SELECT object_name INTO STRICT restored FROM private.dictionary_illustration_versions
      WHERE entry_id = p_entry_id AND version = p_restore_version;
  END IF;
  INSERT INTO private.dictionary_illustration_versions
    (entry_id, version, revision_id, object_name, actor_id, restored_from, reason)
    VALUES (p_entry_id, latest.version + 1, head_id, restored, actor, p_restore_version, btrim(p_reason));
  RETURN jsonb_build_object('version', latest.version + 1, 'objectName', restored);
END;
$$;

REVOKE ALL ON FUNCTION public.prepare_shared_illustration_v1(uuid,uuid),
  public.publish_shared_illustration_v1(uuid,uuid,uuid,uuid,integer,text),
  public.get_shared_illustrations_v1(uuid[]),
  public.rollback_shared_illustration_v1(uuid,integer,integer,text)
FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prepare_shared_illustration_v1(uuid,uuid),
  public.publish_shared_illustration_v1(uuid,uuid,uuid,uuid,integer,text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_shared_illustrations_v1(uuid[]),
  public.rollback_shared_illustration_v1(uuid,integer,integer,text) TO authenticated;
COMMIT;
