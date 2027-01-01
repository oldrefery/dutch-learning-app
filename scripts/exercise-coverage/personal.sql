-- 8.0. Read-only owner diagnostic. Bind the verified owner ONLY in a private
-- copy. NULL returns no rows. Never publish this result in the repository.
-- One row per saved card until the final aggregation. Only counts leave SQL.
WITH params AS (
  SELECT NULL::uuid AS selected_owner,
         (now() AT TIME ZONE 'Europe/Amsterdam')::date - 1 AS cutoff
), learner AS MATERIALIZED (
  SELECT u.id, p.cutoff, coalesce(l.profile->>'language','ru') AS lang,
    coalesce(l.profile->>'mode','guided')='open' AS unrestricted,
    coalesce(l.course->'skills','{}') || coalesce(l.profile->'topics',
      '{"present":2,"articles":2,"spelling":2,"prepositions":2}'::jsonb) AS skills
  FROM params p JOIN auth.users u ON u.id=p.selected_owner
  LEFT JOIN private.learning_scopes l ON l.owner_id=u.id
  WHERE u.deleted_at IS NULL AND NOT u.is_anonymous AND u.email_confirmed_at IS NOT NULL
    AND NOT EXISTS (SELECT FROM private.preposition_cohorts_v2 c WHERE c.owner_id=u.id)
), inventory AS MATERIALIZED (
  SELECT w.word_id,w.collection_id,w.dictionary_entry_id AS entry_id,
    r.revision_id, (w.created_at AT TIME ZONE 'Europe/Amsterdam')::date AS added,
    CASE WHEN w.dictionary_content_mode='follow' THEN r.content
         ELSE private.resolve_word_effective_content(w,st,r) END AS content
  FROM learner l JOIN public.words w ON w.user_id=l.id
  JOIN public.collections col USING(user_id,collection_id)
  LEFT JOIN public.word_content_state st ON st.word_id=w.word_id AND st.user_id=w.user_id
  LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=w.dictionary_entry_id
  LEFT JOIN public.dictionary_revisions r ON r.entry_id=w.dictionary_entry_id
    AND r.revision_id=CASE WHEN w.dictionary_content_mode='follow' THEN h.revision_id ELSE w.dictionary_revision_id END
  WHERE w.deleted_at IS NULL
), history AS (
  SELECT e.word_id,count(DISTINCT e.review_date) AS days,
    count(DISTINCT e.review_date) FILTER(WHERE e.answered_correctly IS FALSE OR e.assessment='again') AS errors
  FROM public.effective_review_events e JOIN learner l ON l.id=e.user_id
  WHERE e.review_date BETWEEN l.cutoff-29 AND l.cutoff AND NOT EXISTS
    (SELECT FROM public.learning_resets r WHERE r.user_id=l.id AND r.word_id=e.word_id AND r.reset_at>=e.reviewed_at)
  GROUP BY e.word_id
), inputs AS MATERIALIZED (
  -- Mirror graded_refill_v1 preflight, without changing queue state.
  SELECT i.*, q.status, CASE
    WHEN EXISTS (SELECT FROM private.graded_editions_v2 e WHERE e.entry_id=i.entry_id
      AND (e.revision_id=i.revision_id OR e.goal NOT LIKE 'auto-%')) THEN 'editorial'
    WHEN step IS NULL THEN 'level'
    WHEN ru IS NULL OR en IS NULL OR length(en) NOT BETWEEN 1 AND 70 OR length(ru) NOT BETWEEN 1 AND 70
      OR ru !~ '[А-Яа-яЁё]' OR en !~ '[a-zA-Z]' OR concat(ru,en) ~ '[<>[:cntrl:]]|://'
      OR coalesce(lemma,'') !~ '^[a-zà-ÿ]{2,30}$' OR coalesce(pos,'') NOT IN ('noun','verb','adjective','adverb')
      OR (pos='noun' AND coalesce(article,'') NOT IN ('de','het'))
      OR (pos='verb' AND lemma NOT LIKE '%en') THEN 'scope'
    ELSE 'eligible' END AS gate
  FROM private.graded_inputs_v1 i LEFT JOIN private.graded_queue_v1 q USING(entry_id,revision_id)
), matched AS MATERIALIZED (
  SELECT w.*,i.pos,i.step,i.gate,i.status,h.days,h.errors,
    CASE WHEN w.entry_id IS NULL THEN 'unlinked'
      WHEN i.entry_id IS NULL THEN 'stale'
      WHEN NOT exact.ok THEN 'different'
      ELSE 'exact' END AS binding
  FROM inventory w LEFT JOIN history h USING(word_id)
  LEFT JOIN inputs i USING(entry_id,revision_id)
  CROSS JOIN LATERAL (
    -- cardPin/sameSense: at least one primary gloss, every supplied one must match.
    SELECT coalesce(bool_and(CASE
        WHEN key<>'lemma' AND (raw IS NULL OR raw='null' OR raw='[]') THEN true
        WHEN key<>'lemma' AND (jsonb_typeof(raw)<>'array' OR jsonb_typeof(raw->0) IS DISTINCT FROM 'string') THEN false
        WHEN key<>'lemma' AND normalized='' THEN true
        ELSE coalesce(normalized=lower(trim(regexp_replace(normalize(expected,NFC),'[[:space:]]+',' ','g'))),false)
      END) AND bool_or(key<>'lemma' AND normalized<>''),false) ok
    FROM (VALUES ('lemma',NULL::jsonb,content->>'dutch_lemma',lemma),
      ('ru',content#>'{translations,ru}',content#>>'{translations,ru,0}',ru),
      ('en',content#>'{translations,en}',content#>>'{translations,en,0}',en)
    ) v(key,raw,actual,expected)
    CROSS JOIN LATERAL (SELECT lower(trim(regexp_replace(normalize(actual,NFC),'[[:space:]]+',' ','g'))) normalized) n
  ) exact
), familiar AS MATERIALIZED (
  SELECT lower(trim(form)) AS h FROM public.words w JOIN learner l ON l.id=w.user_id
  CROSS JOIN LATERAL unnest(ARRAY[w.dutch_lemma,w.plural,w.conjugation->>'present',
    w.conjugation->>'simple_past',w.conjugation->>'simple_past_plural',w.conjugation->>'past_participle']) form
  WHERE w.deleted_at IS NULL AND w.repetition_count>0 AND form IS NOT NULL
  UNION SELECT unnest(private.graded_support_v1(skills)) FROM learner
), live AS MATERIALIZED (
  SELECT g.*,l.id,l.skills,l.unrestricted,r.scenes->0 AS weekly
  FROM learner l JOIN private.graded_live_v2 g ON g.language=l.lang
  JOIN private.graded_editions_v2 e USING(edition) JOIN private.graded_reserves_v2 r USING(reserve_id)
), seen AS MATERIALIZED (
  -- Family and identical cross-language scenes as in grammar_catalog_v2, protocol 3.
  SELECT DISTINCT g.edition,a.scene
  FROM live g JOIN private.graded_attempts_v2 a ON a.owner=g.id
  JOIN private.graded_editions_v2 src ON src.edition=a.edition AND src.goal=g.goal
  LEFT JOIN private.graded_submissions_v2 old ON old.edition=a.edition
  JOIN private.graded_submissions_v2 cur ON cur.edition=g.edition
  WHERE cur.family=coalesce(old.family,a.edition)
    OR (g.language<>src.language AND g.entry_id=src.entry_id AND g.revision_id=src.revision_id AND EXISTS
      (SELECT FROM jsonb_array_elements(src.scenes) s,jsonb_array_elements(g.scenes) t
       WHERE s->>'id'=a.scene AND t->>'id'=a.scene AND s->'role'=t->'role'
         AND s->'prompt'=t->'prompt' AND s->'answers'=t->'answers'))
), slots AS MATERIALIZED (
  SELECT g.edition,s->>'role' AS role,s->>'format' AS fmt, v.scene IS NULL AS unused,
    unrestricted OR (coalesce(skills->>target,'0')='2' AND ready) AS independent,
    unrestricted OR (ready AND (skills->>target='2' OR
      (skills->>target='1' AND s->>'role'='lesson'))) IS TRUE AS grammar,
    unrestricted OR unknowns<=1 AS vocabulary,unknowns
  FROM live g CROSS JOIN LATERAL jsonb_array_elements(g.scenes) s
  LEFT JOIN seen v ON v.edition=g.edition AND v.scene=s->>'id'
  CROSS JOIN LATERAL (SELECT NOT EXISTS (
    SELECT FROM (SELECT jsonb_array_elements_text(s->'requires') k
      UNION SELECT 'spelling' WHERE s->>'format'<>'choice') req
    WHERE coalesce(skills->>k,'0')<>'2') ready) reqs
  CROSS JOIN LATERAL (SELECT count(DISTINCT lower(trim(word))) unknowns
    FROM jsonb_array_elements_text(s->'helpers') word WHERE NOT EXISTS
      (SELECT FROM familiar f WHERE f.h=lower(trim(word)))) vocab
), goals AS MATERIALIZED (
  SELECT g.entry_id,g.revision_id,g.edition,stats.*,
    private.graded_admit_v1(g.id,g.language,g.target,g.weekly)
      AND private.graded_fresh_v1(g.id,g.weekly) AS transfer,
    (SELECT count(DISTINCT lower(trim(word))) FROM jsonb_array_elements_text(g.weekly->'helpers') word
     WHERE NOT EXISTS (SELECT FROM familiar f WHERE f.h=lower(trim(word)))) AS missing_d7
  FROM live g CROSS JOIN LATERAL (
    SELECT bool_or(grammar) AS grammar_ok,bool_or(grammar AND vocabulary) AS allowed,
      bool_or(grammar AND vocabulary AND unused) AS fresh,
      bool_or((independent OR (fmt='choice' AND grammar)) AND vocabulary AND unused) AS candidate,
      bool_and(independent AND vocabulary) AND bool_or(fmt='word') AS ordinary_pair,
      bool_and(independent AND unknowns=0 AND fmt='word') AS strict_both
    FROM slots WHERE edition=g.edition
  ) stats
), per_sense AS (
  SELECT entry_id,revision_id,count(*) AS goals,
    bool_or(grammar_ok) AS grammar_ok,bool_or(allowed) AS allowed,bool_or(fresh) AS fresh,
    bool_or(candidate) AS candidate,bool_or(ordinary_pair) AS ordinary_pair,
    bool_or(ordinary_pair AND transfer) AS series,bool_or(strict_both AND transfer) AS strict_series,
    bool_or(ordinary_pair AND missing_d7=1 AND NOT transfer) AS one_missing
  FROM goals GROUP BY entry_id,revision_id
), cards AS MATERIALIZED (
  SELECT m.*,l.cutoff,p.goals,p.allowed,p.fresh,p.candidate,p.ordinary_pair,p.series,p.strict_series,p.one_missing,
    CASE WHEN binding<>'exact' THEN binding
      WHEN p.goals IS NOT NULL THEN CASE WHEN NOT p.grammar_ok THEN 'grammar'
        WHEN NOT p.allowed THEN 'vocabulary' WHEN NOT p.fresh THEN 'seen' ELSE 'available' END
      WHEN status='rejected' THEN 'rejected'
      WHEN gate<>'eligible' THEN gate
      WHEN status='queued' THEN 'generatable' ELSE 'other' END AS reason
  FROM matched m CROSS JOIN learner l LEFT JOIN per_sense p ON m.binding='exact' AND m.entry_id=p.entry_id AND m.revision_id=p.revision_id
), summaries AS (
  SELECT bucket,count(*) cards,count(DISTINCT collection_id) collections,
    count(DISTINCT collection_id) FILTER(WHERE fresh) covered_collections,
    count(DISTINCT entry_id) FILTER(WHERE binding='exact') exact_senses,
    count(*) FILTER(WHERE goals>0) pinned_cards,count(DISTINCT entry_id) FILTER(WHERE goals>0) pinned_senses,
    count(*) FILTER(WHERE content->>'part_of_speech'='expression') AS expressions,
    count(*) FILTER(WHERE allowed) admitted,count(*) FILTER(WHERE fresh) available,
    count(*) FILTER(WHERE candidate) teacher_ceiling,count(*) FILTER(WHERE ordinary_pair) ordinary_pair,
    count(*) FILTER(WHERE series) series,count(*) FILTER(WHERE strict_series) strict_series,
    count(*) FILTER(WHERE one_missing AND NOT series) one_missing,
    count(DISTINCT entry_id) FILTER(WHERE reason='generatable') new_senses
  FROM cards CROSS JOIN LATERAL (VALUES ('all'),
    (CASE WHEN days>0 THEN 'review30' END),(CASE WHEN errors>=2 THEN 'mistakes30' END),
    (CASE WHEN added BETWEEN cutoff-29 AND cutoff THEN 'new30' END)) b(bucket)
  WHERE bucket IS NOT NULL GROUP BY bucket
), reasons AS (
  SELECT reason,count(*) cards,count(*) FILTER(WHERE days>0) recent,
    count(*) FILTER(WHERE added BETWEEN cutoff-29 AND cutoff) AS new30,
    count(*) FILTER(WHERE content->>'part_of_speech'='expression') AS expressions
  FROM cards GROUP BY reason
), distribution AS (
  SELECT collection_id,count(*) AS cards,count(*) FILTER(WHERE fresh) AS available,
    count(*) FILTER(WHERE series) AS series,count(*) FILTER(WHERE days>0) AS recent
  FROM cards GROUP BY collection_id
), demand AS (
  SELECT coalesce(step,'unknown') AS step,pos,count(DISTINCT entry_id) AS senses,
    count(DISTINCT entry_id) FILTER(WHERE days>0) AS recent,
    count(DISTINCT entry_id) FILTER(WHERE errors>=2) AS struggled
  FROM cards WHERE reason='generatable' GROUP BY step,pos
)
SELECT cutoff,(SELECT count(*) FROM live) AS catalog_goals,
  (SELECT count(*) FROM per_sense) AS catalog_senses,
  (SELECT count(*) FROM goals g WHERE EXISTS (SELECT FROM matched m WHERE m.binding='exact'
    AND m.entry_id=g.entry_id AND m.revision_id=g.revision_id)) AS linked_goals,
  (SELECT count(*) FROM matched m WHERE binding IN ('different','stale') AND
    EXISTS (SELECT FROM per_sense p WHERE p.entry_id=m.entry_id)) AS near_matches,
  (SELECT jsonb_agg(s ORDER BY bucket) FROM summaries s) coverage,
  (SELECT jsonb_agg(r ORDER BY reason) FROM reasons r) reasons,
  (SELECT jsonb_agg(d ORDER BY step,pos) FROM demand d) demand,
  (SELECT jsonb_build_object('empty',count(*) FILTER(WHERE available=0),
    'one_to_four',count(*) FILTER(WHERE available BETWEEN 1 AND 4),
    'five_plus',count(*) FILTER(WHERE available>=5),
    'five_series',count(*) FILTER(WHERE series>=5),
    'recent_uncovered',coalesce(sum(recent) FILTER(WHERE available=0),0))
    FROM distribution) AS collections,
  (SELECT count(*) FROM goals WHERE fresh) thematic,
  (SELECT count(*) FROM goals WHERE ordinary_pair AND transfer) thematic_series,
  (SELECT count(*) FROM inputs WHERE gate='eligible' AND status='queued') eligible_queue
FROM learner;
