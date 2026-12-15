-- Operator-only aggregate. The denominator includes unresolved and rejected
-- words. Multiple personal snapshots of one word count only once.
WITH personal AS MATERIALIZED (
  SELECT i.word_id,i.user_id,j.state,j.queued_at
  FROM private.cefr_card_inputs i
  LEFT JOIN private.word_cefr_jobs j ON j.word_id=i.word_id AND j.user_id=i.user_id
    AND j.state<>'obsolete' AND CASE WHEN j.snapshot_sha256 IS NULL THEN
      j.input_sha256=private.card_cefr_digest_v1(i.user_id,i.word_id,i.content)
    ELSE j.snapshot_sha256=extensions.digest(
      convert_to((i.content-ARRAY['image_url','tts_url'])::text,'UTF8'),'sha256') END
), cards AS (
  SELECT w.created_at,p.word_id IS NOT NULL AS personal,
    l.word_id IS NOT NULL AS shared_level_only,
    CASE WHEN p.word_id IS NOT NULL THEN p.state ELSE coalesce(l.status,a.status) END AS status,
    p.queued_at
  FROM public.words w
  LEFT JOIN personal p USING(user_id,word_id)
  LEFT JOIN private.live_legacy_cefr l USING(user_id,word_id)
  LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=w.dictionary_entry_id
  LEFT JOIN public.dictionary_revisions r ON r.entry_id=w.dictionary_entry_id
    AND r.revision_id=CASE WHEN w.dictionary_content_mode='follow' THEN h.revision_id ELSE w.dictionary_revision_id END
  LEFT JOIN public.dictionary_cefr_heads ch ON ch.entry_id=r.entry_id AND ch.input_sha256=r.cefr_input_sha256
  LEFT JOIN public.dictionary_cefr_assessments a ON a.assessment_id=ch.assessment_id
  WHERE w.deleted_at IS NULL
)
SELECT count(*) AS active_cards, count(*) FILTER(WHERE personal) AS personal_cards,
  count(*) FILTER(WHERE NOT personal AND NOT shared_level_only) AS linked_cards,
  count(*) FILTER(WHERE shared_level_only) AS shared_level_only,
  count(*) FILTER(WHERE status='estimated') AS estimated,
  count(*) FILTER(WHERE status='reviewed') AS reviewed,
  count(*) FILTER(WHERE status='needs_review') AS deferred_personal,
  count(*) FILTER(WHERE coalesce(status,'unknown') NOT IN ('estimated','reviewed')) AS without_level,
  min(queued_at) FILTER(WHERE status='needs_review') AS oldest_deferred_at,
  min(created_at) FILTER(WHERE coalesce(status,'unknown') NOT IN ('estimated','reviewed')) AS oldest_ungraded_card_created_at,
  (SELECT enabled FROM private.dictionary_cefr_batch_settings) AS enabled,
  (SELECT count(*) FROM private.dictionary_cefr_batches WHERE created_at>now()-interval '24 hours') AS batches_24h,
  (SELECT count(*) FROM private.dictionary_cefr_batches WHERE finished_at IS NULL) AS in_flight
FROM cards;
