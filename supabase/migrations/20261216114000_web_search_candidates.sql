BEGIN;
-- Return just the owner's searchable fields. The web client retains Dutch
-- collation, article matching, exact-match priority and the 40-result limit.
CREATE FUNCTION public.get_web_search_candidates_v1(p_query text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = '' SET jit = off AS $$
DECLARE
  actor uuid := auth.uid();
  needle text := lower(btrim(p_query));
  bare text;
  candidates jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'Authentication required' USING ERRCODE='42501'; END IF;
  IF coalesce(needle,'')='' THEN RETURN '[]'::jsonb; END IF;
  IF length(needle)>80 THEN RAISE EXCEPTION 'Search query too long'; END IF;
  IF NOT EXISTS (SELECT FROM private.dictionary_content_runtime
    WHERE singleton AND reads_enabled AND following_reads_enabled)
    THEN RAISE EXCEPTION 'unsupported-protocol'; END IF;

  -- Include the bare lemma as a candidate. The client checks the article and POS.
  bare := CASE WHEN needle ~ ' [(](de|het)[)]$' THEN regexp_replace(needle,' [(](de|het)[)]$','')
    ELSE regexp_replace(needle,'^(de|het) ','') END;
  PERFORM private.require_following_dependencies(actor,NULL);
  WITH owned AS MATERIALIZED (
    SELECT w.word_id,w.collection_id,w.dutch_lemma AS sort_key,
      CASE WHEN w.dictionary_content_mode='follow' THEN r.content
        ELSE private.resolve_word_effective_content(w,s,r) END AS value
    FROM public.words w
    LEFT JOIN public.word_content_state s USING(user_id,word_id)
    LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=w.dictionary_entry_id
    LEFT JOIN public.dictionary_revisions r ON r.entry_id=w.dictionary_entry_id
      AND r.revision_id=CASE WHEN w.dictionary_content_mode='follow' THEN h.revision_id ELSE w.dictionary_revision_id END
    WHERE w.user_id=actor AND w.deleted_at IS NULL AND w.collection_id IS NOT NULL
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'word_id',word_id,'collection_id',collection_id,'article',value->'article',
      'dutch_lemma',value->'dutch_lemma','dutch_original',value->'dutch_original',
      'part_of_speech',value->'part_of_speech','translations',value->'translations'
    ) ORDER BY sort_key,word_id),'[]'::jsonb)
  INTO candidates FROM owned
  WHERE lower(value->>'dutch_lemma')=bare
    OR strpos(lower(value->>'dutch_lemma'),needle)>0
    OR strpos(lower(value->>'dutch_original'),needle)>0
    OR EXISTS (
      SELECT FROM jsonb_each(CASE WHEN jsonb_typeof(value->'translations')='object'
        THEN value->'translations' ELSE '{}'::jsonb END) lang(k,items)
      CROSS JOIN LATERAL jsonb_array_elements_text(CASE WHEN jsonb_typeof(items)='array'
        THEN items ELSE '[]'::jsonb END) AS gloss(t)
      WHERE strpos(lower(t),needle)>0
    );
  RETURN candidates;
END;
$$;
REVOKE ALL ON FUNCTION public.get_web_search_candidates_v1(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.get_web_search_candidates_v1(text) TO authenticated;
COMMIT;
