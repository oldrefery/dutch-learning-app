-- Within one card only. Reuse the private preparation rules for word boundaries,
-- case, English noun plurals and example positions. Never zip the two lists.
signals AS MATERIALIZED (
  SELECT s.*, r.level, x.*
  FROM source s
  LEFT JOIN refs r ON r.key = left(encode(sha256(convert_to(
    lower(btrim(content->>'dutch_lemma')) || '|' || (content->>'part_of_speech')
    || '|' || coalesce(content->>'article',''), 'UTF8')), 'hex'),32)
  CROSS JOIN LATERAL (
    /* evidence */
    per_example AS (
      SELECT idx, min(term) FILTER (WHERE lang='en') AS en,
        min(term) FILTER (WHERE lang='ru') AS ru
      FROM evidence CROSS JOIN LATERAL unnest(positions) AS hits(idx)
      WHERE is_text AND term <> ''
      GROUP BY idx
      HAVING count(DISTINCT term) FILTER (WHERE lang='en')=1
         AND count(DISTINCT term) FILTER (WHERE lang='ru')=1
    ), pairs AS (
      SELECT en, ru, nullif(btrim(regexp_replace(lower(content->'examples'->(idx::int-1)->>'nl'),
          '[^[:alnum:]]+', ' ', 'g')), '') AS nl
      FROM per_example
    ), pair_counts AS (
      SELECT en, ru, count(DISTINCT nl) AS supports
      FROM pairs WHERE nl IS NOT NULL GROUP BY en,ru
    ), totals AS (
      SELECT count(DISTINCT term) FILTER (WHERE lang='en') AS en_terms,
        count(DISTINCT term) FILTER (WHERE lang='ru') AS ru_terms
      FROM evidence WHERE is_text AND term <> ''
    )
    SELECT en_terms, ru_terms,
      EXISTS (SELECT FROM examples) AS translated,
      EXISTS (SELECT FROM pair_counts) AS single_pair,
      (SELECT count(*)=2 AND count(DISTINCT en)=2 AND count(DISTINCT ru)=2
        AND NOT EXISTS (SELECT FROM pairs WHERE nl IS NOT NULL
          GROUP BY nl HAVING count(DISTINCT (en,ru))>1)
        FROM pair_counts) AS paired,
      (SELECT min(supports)>=2 FROM pair_counts) AS repeated
    FROM totals
  ) x
), grouped AS (
  SELECT g.cohort, g.weight, s.*,
    (content->>'part_of_speech' IN ('noun','verb') AND level='B1') AS tested_group
  FROM signals s
  CROSS JOIN LATERAL (VALUES
    (s.kind,1::bigint),
    ('screened',CASE WHEN s.screened THEN 1 ELSE 0 END),
    ('linked_same_input',s.copies)
  ) AS g(cohort,weight)
  WHERE g.weight>0
)
SELECT cohort, (SELECT count(*) FROM active)::int AS active_cards, sum(weight)::int AS total,
  sum(weight * (translated)::int)::int AS translated,
  sum(weight * (en_terms>=2 AND ru_terms>=2)::int)::int AS multiple_both,
  sum(weight * single_pair::int)::int AS at_least_one_pair,
  sum(weight * paired::int)::int AS two_pairs,
  sum(weight * (paired AND en_terms=2 AND ru_terms=2)::int)::int AS two_pairs_no_extra,
  coalesce(sum(weight) FILTER (WHERE paired AND repeated),0)::int AS repeated,
  sum(weight * (level IS NOT NULL)::int)::int AS agreement,
  sum(weight * (level IS NOT NULL AND paired)::int)::int AS agreement_two_pairs,
  coalesce(sum(weight) FILTER (WHERE tested_group),0)::int AS tested_head,
  coalesce(sum(weight) FILTER (WHERE tested_group AND paired),0)::int AS tested_two_pairs,
  coalesce(sum(weight) FILTER (WHERE tested_group AND paired AND en_terms=2 AND ru_terms=2),0)::int AS tested_two_pairs_no_extra,
  coalesce(sum(weight) FILTER (WHERE tested_group AND paired AND repeated),0)::int AS tested_repeated,
  coalesce(sum(weight) FILTER (WHERE tested_group AND paired AND repeated
    AND en_terms=2 AND ru_terms=2),0)::int AS tested_strict_repeated,
  coalesce(sum(weight) FILTER (WHERE anchored),0)::int AS anchored,
  coalesce(sum(weight) FILTER (WHERE head_size>1),0)::int AS alternate_entry,
  coalesce(sum(weight) FILTER (WHERE screened AND anchored AND head_size=2 AND approved_anchors=2),0)::int AS two_anchored_entries,
  coalesce(sum(weight) FILTER (WHERE reviewed),0)::int AS reviewed
FROM grouped GROUP BY cohort ORDER BY cohort
