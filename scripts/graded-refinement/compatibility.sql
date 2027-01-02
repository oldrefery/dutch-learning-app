-- Only public, published senses. No user cards, answers or weekly text.
WITH changes AS (
  SELECT x.entry_id,x.revision_id original,g.revision_id current_id,g.goal,g.target,
    CASE
      WHEN g.goal IN ('cat-article','klok-de','voornaam-de') AND g.target='articles'
        THEN sa=sb
      WHEN g.goal='denken-aan' AND g.target='prepositions'
        THEN sa #- '{conjugation,simple_past_plural}' = sb #- '{conjugation,simple_past_plural}'
          AND sa#>>'{conjugation,present}'='denk'
      ELSE false END compatible,
    a.content->>'dutch_lemma' lemma,
    ARRAY(SELECT key FROM jsonb_object_keys(a.content||b.content) key
      WHERE a.content->key IS DISTINCT FROM b.content->key ORDER BY key) changed
  FROM public.official_content_packs p JOIN private.official_dictionary_mappings x
    ON p.pack_id=x.pack_id AND x.version=p.current_version
  JOIN private.graded_live_v2 g ON g.entry_id=x.entry_id AND g.revision_id<>x.revision_id AND g.language='ru'
  JOIN public.dictionary_revisions a ON a.entry_id=x.entry_id AND a.revision_id=x.revision_id
  JOIN public.dictionary_revisions b ON b.entry_id=g.entry_id AND b.revision_id=g.revision_id
  CROSS JOIN LATERAL (
    SELECT a.content - keys sa, b.content - keys sb
    FROM (SELECT ARRAY['dutch_original','examples','register','synonyms','antonyms'] keys) k
  ) major
  WHERE p.pack_id='dutch-a1-01' AND a.review_status='published' AND b.review_status='published'
)
SELECT entry_id,lemma,original,current_id,changed,
  array_agg(goal ORDER BY goal) FILTER(WHERE compatible) reviewed, array_agg(goal ORDER BY goal) goals
FROM changes GROUP BY entry_id,lemma,original,current_id,changed ORDER BY lemma;
