-- Aggregate-only verification for the first closed v2 bank. No learner joins.
WITH checked AS (
  SELECT e.goal,e.language,e.step,e.entry_id,e.edition,s.state,
    c.report->'reviews' reviews,e.scenes || r.scenes triple,
    (c.accepted AND c.report->>'fingerprint'=v.fingerprint
      AND c.report->>'decision'='accept'
      AND c.report->'reviews' ?& ARRAY['lesson','independent','transfer']
      AND d.state='published' AND dr.review_status='published'
      AND dr.content_sha256=e.content_hash) passed
  FROM private.graded_editions_v2 e
  JOIN private.graded_reserves_v2 r USING(reserve_id)
  JOIN private.graded_status_v2 s USING(edition)
  LEFT JOIN private.graded_checks_v2 c USING(edition)
  LEFT JOIN private.graded_submissions_v2 v USING(edition)
  LEFT JOIN public.dictionary_entries d ON d.entry_id=e.entry_id
  LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id AND h.revision_id=e.revision_id
  LEFT JOIN public.dictionary_revisions dr ON dr.entry_id=h.entry_id AND dr.revision_id=h.revision_id
  WHERE s.state <> 'withdrawn'
), pairs AS (
  SELECT goal,step,entry_id,
    count(*) editions,
    count(DISTINCT language) languages,
    count(DISTINCT reviews) evidence,
    bool_and(state='ready' AND passed IS TRUE) ready,
    count(DISTINCT (SELECT jsonb_agg(scene - ARRAY['why','cue','instruction'] ORDER BY scene->>'role')
                    FROM jsonb_array_elements(triple) scene)) variants
  FROM checked GROUP BY goal,step,entry_id
), bill AS (
  SELECT count(*) requests, count(DISTINCT job) unique_jobs,
    count(DISTINCT display) batches, count(*) FILTER(WHERE state='held') pending,
    sum(charged) nano_usd
  FROM private.graded_batch_v1 WHERE left(display,9)='wd74-760a' AND display NOT LIKE 'wd74-760a710a%' AND display NOT LIKE 'wd74-760a710b%' AND display NOT LIKE 'wd74-760a711b%' AND display NOT LIKE 'wd74-760a810%'
)
SELECT (SELECT count(*) FROM checked) editions,
  (SELECT count(*) FROM pairs WHERE editions=2 AND languages=2 AND evidence=1
    AND variants=1 AND ready) complete,
  (SELECT count(DISTINCT entry_id) FROM pairs) dictionary_entries,
  (SELECT count(*) FROM checked WHERE state='published') published,
  (SELECT jsonb_object_agg(step,n) FROM (SELECT step,count(*) n FROM pairs GROUP BY step) x) steps,
  (SELECT jsonb_object_agg(k,n) FROM (
     SELECT language||'/'||(scene->>'role') k,count(*) n FROM checked
     CROSS JOIN LATERAL jsonb_array_elements(triple) scene GROUP BY 1
   ) x) scenes,
  (SELECT to_jsonb(bill) FROM bill) receipts;
