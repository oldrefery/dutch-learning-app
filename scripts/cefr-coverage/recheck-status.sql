-- Operator only. Never return text, request keys or user identifiers.
WITH results AS (
  SELECT q.reason,q.low_confidence_hint,coalesce(i.outcome,w.outcome) AS outcome
  FROM private.cefr_rechecks q
  LEFT JOIN private.dictionary_cefr_batch_items i ON i.batch_id=q.batch_id AND i.entry_id=q.request_id
  LEFT JOIN private.word_cefr_batch_items w ON w.batch_id=q.batch_id AND w.request_id=q.request_id
), stats AS (
  SELECT reason,count(*) AS reserved,count(*) FILTER(WHERE outcome IS NULL) AS in_flight,
    count(*) FILTER(WHERE outcome='estimated') AS estimated,
    count(*) FILTER(WHERE outcome='unknown') AS unresolved,
    count(*) FILTER(WHERE outcome='unknown' AND low_confidence_hint IS NOT NULL) AS hints_only,
    count(*) FILTER(WHERE outcome='obsolete') AS obsolete,count(*) FILTER(WHERE outcome='failed') AS failed
  FROM results GROUP BY reason
), usage AS (
  SELECT created_at,finished_at FROM private.dictionary_cefr_batches b JOIN (
    SELECT batch_id FROM private.dictionary_cefr_batch_items
    UNION ALL SELECT batch_id FROM private.word_cefr_batch_items
  ) t USING(batch_id)
)
SELECT now() AS measured_at,CASE
  WHEN EXISTS(SELECT FROM results WHERE outcome IS NULL) THEN 'in_flight'
  WHEN ended_at IS NOT NULL THEN 'finished'
  WHEN now()>=expires_at THEN 'expired'
  WHEN paused OR NOT s.enabled THEN 'paused'
  WHEN (SELECT count(*) FROM results)>=max_items OR
       (SELECT count(*) FROM usage WHERE created_at>=window_start)>=window_items THEN 'limit'
  WHEN started_at IS NULL THEN 'waiting_for_first_pass'
  ELSE 'running' END AS state,
  q.started_at,q.ended_at,q.expires_at,q.max_items,q.window_items,
  (SELECT count(*) FROM usage WHERE created_at>=window_start) AS window_used,
  (SELECT count(*) FROM usage WHERE finished_at IS NULL) AS pending_items,
  (SELECT count(*) FROM private.cefr_recheck_hints) AS matched_frequency_keys,
  (SELECT jsonb_agg(to_jsonb(stats) ORDER BY reason) FROM stats) AS breakdown
FROM private.cefr_recheck_run q JOIN private.dictionary_cefr_batch_settings s USING(singleton,source_id);
