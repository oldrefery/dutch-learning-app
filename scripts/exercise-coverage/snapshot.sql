-- 7.0. Read-only. No individual rows. NULL disables the learner arm.
-- Configure excluded_owner only in an ignored private copy, as in 6.8.
WITH params AS (
  SELECT NULL::uuid AS excluded_owner,
         (now() AT TIME ZONE 'Europe/Amsterdam')::date-1 AS cutoff
), learners AS (
  SELECT u.id FROM auth.users u CROSS JOIN params p
  WHERE u.id<>p.excluded_owner AND u.deleted_at IS NULL AND NOT u.is_anonymous
    AND u.email_confirmed_at IS NOT NULL
    AND u.email !~* '(@example[.]|[.]invalid$|^(test|demo|qa|pilot|smoke|e2e|fixture|codex|woordenaar|dutch[.+_-]app)([.+_-]|[0-9]))'
    AND NOT EXISTS (SELECT FROM private.preposition_cohorts_v2 c WHERE c.owner_id=u.id)
), shared AS MATERIALIZED (
  SELECT h.entry_id,h.revision_id,r.content AS c,r.content_sha256,
         coalesce(a.cefr_level::text,'?') AS lvl
  FROM public.dictionary_entry_heads h
  JOIN public.dictionary_entries d USING(entry_id)
  JOIN public.dictionary_revisions r USING(entry_id,revision_id)
  LEFT JOIN public.dictionary_cefr_heads ch
    ON ch.entry_id=r.entry_id AND ch.input_sha256=r.cefr_input_sha256
  LEFT JOIN public.dictionary_cefr_assessments a
    ON a.assessment_id=ch.assessment_id AND a.entry_id=ch.entry_id
      AND a.input_sha256=ch.input_sha256 AND a.status IN ('estimated','reviewed')
  WHERE d.state='published' AND d.language_code='nl' AND r.review_status='published'
), live AS (
  SELECT g.entry_id,g.edition FROM private.grammar_editions_v1 g
  JOIN shared s USING(entry_id,revision_id)
  WHERE g.withdrawn_at IS NULL AND s.content_sha256=g.content_hash
), material AS MATERIALIZED (
  SELECT s.entry_id,s.revision_id,s.lvl, s.c->>'part_of_speech' AS pos,
         EXISTS(SELECT FROM live g WHERE g.entry_id=s.entry_id) AS pinned,
         nullif(trim(c->>'preposition'),'') IS NOT NULL AS prep,
         nullif(trim(c#>>'{translations,ru,0}'),'') IS NOT NULL AND
         nullif(trim(c#>>'{translations,en,0}'),'') IS NOT NULL AS has_glosses,
         ex.*
  FROM shared s CROSS JOIN LATERAL (
    SELECT count(DISTINCT nl) AS variants,
           count(DISTINCT nl) FILTER (WHERE ru AND en) AS translated
    FROM (
      SELECT nullif(lower(regexp_replace(trim(e->>'nl'),'[[:space:]]+',' ','g')),'') nl,
             nullif(trim(e->>'ru'),'') IS NOT NULL ru, nullif(trim(e->>'en'),'') IS NOT NULL en
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(c->'examples')='array'
        THEN c->'examples' ELSE '[]' END) AS e
    ) lines
  ) ex
), inventory AS (
  SELECT bucket,count(*) meanings,count(*) FILTER (WHERE pinned) pinned,
         count(*) FILTER (WHERE has_glosses) glosses,sum(variants) examples,
         count(*) FILTER (WHERE variants>=3) three_nl,
         count(*) FILTER (WHERE translated>=3) three_bilingual
  FROM material CROSS JOIN LATERAL (
    VALUES ('all'),('cefr:'||lvl),('pos:'||CASE WHEN pos IN
      ('verb','noun','adjective','adverb','expression','preposition') THEN pos ELSE 'other' END),
      (CASE WHEN prep THEN 'with_preposition' END)
  ) AS t(bucket) WHERE bucket IS NOT NULL GROUP BY bucket
), cards AS MATERIALIZED (
  SELECT w.user_id,w.word_id,m.entry_id, m.pinned,
    EXISTS (SELECT FROM private.graded_live_v2 g WHERE g.entry_id=m.entry_id
      AND g.revision_id=m.revision_id AND g.language=coalesce(ls.profile->>'language','ru')) AS bank_reference,
    CASE WHEN w.dictionary_entry_id IS NULL THEN 'unlinked'
         WHEN m.entry_id IS NULL OR (w.dictionary_content_mode IS DISTINCT FROM 'follow'
           AND w.dictionary_revision_id IS DISTINCT FROM m.revision_id) THEN 'stale_or_unavailable'
         ELSE 'current_reference' END AS binding,
    (w.created_at AT TIME ZONE 'Europe/Amsterdam')::date AS added
  FROM public.words w JOIN learners l ON w.user_id=l.id
  LEFT JOIN private.learning_scopes ls ON ls.owner_id=l.id
  LEFT JOIN material m ON w.dictionary_entry_id=m.entry_id
  CROSS JOIN params p WHERE w.deleted_at IS NULL
    AND (w.created_at AT TIME ZONE 'Europe/Amsterdam')::date<=p.cutoff
), usage AS (
  SELECT e.user_id,e.word_id,max(e.review_date) AS last_seen,
    count(DISTINCT e.review_date) FILTER (WHERE e.review_date>p.cutoff-30) AS days,
    count(DISTINCT e.review_date) FILTER (WHERE e.review_date>p.cutoff-30 AND
      (e.answered_correctly IS FALSE OR e.assessment='again')) AS misses
  FROM public.effective_review_events e JOIN cards c USING(user_id,word_id)
  CROSS JOIN params p WHERE e.review_date BETWEEN p.cutoff-89 AND p.cutoff
    AND NOT EXISTS (SELECT FROM public.learning_resets r WHERE r.user_id=e.user_id
      AND r.word_id=e.word_id AND r.reset_at>=e.reviewed_at)
  GROUP BY e.user_id,e.word_id
), demand AS (
  SELECT bucket,count(*) AS cards,
    CASE WHEN count(DISTINCT c.user_id) FILTER (WHERE c.binding='current_reference')>=5
      THEN count(DISTINCT c.entry_id) FILTER (WHERE c.binding='current_reference') END AS current_senses,
    CASE WHEN count(DISTINCT c.user_id) FILTER (WHERE c.binding='current_reference' AND pinned)>=5
      THEN count(DISTINCT c.entry_id) FILTER (WHERE c.binding='current_reference' AND pinned) END AS pinned_senses,
    -- Upper bound only. Suppress groups of fewer than five learners.
    CASE WHEN count(DISTINCT c.user_id) FILTER (WHERE c.binding='current_reference' AND bank_reference)>=5
      THEN count(DISTINCT c.entry_id) FILTER (WHERE c.binding='current_reference' AND bank_reference) END AS bank_senses
  FROM cards c LEFT JOIN usage u USING(user_id,word_id)
  CROSS JOIN params p CROSS JOIN LATERAL (
    VALUES ('total'),(c.binding),
      (CASE WHEN c.added>p.cutoff-30 THEN 'new30' END),
      (CASE WHEN last_seen IS NOT NULL THEN 'review90' END),
      (CASE WHEN days>=1 THEN 'review30' END),
      (CASE WHEN days>=3 THEN 'frequent30' END),
      (CASE WHEN misses>=2 THEN 'mistakes30' END)
  ) AS t(bucket) WHERE bucket IS NOT NULL
  GROUP BY bucket HAVING count(DISTINCT c.user_id)>=5
)
SELECT cutoff, excluded_owner IS NOT NULL AS exclusions_ready,
  (SELECT jsonb_agg(edition ORDER BY edition) FROM live) AS editions,
  (SELECT jsonb_agg(i ORDER BY bucket) FROM inventory i) AS inventory,
  coalesce((SELECT jsonb_agg(d ORDER BY bucket) FROM demand d),'[]'::jsonb) AS demand
FROM params;
