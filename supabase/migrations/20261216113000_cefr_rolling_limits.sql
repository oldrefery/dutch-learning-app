-- Only the unbounded rolling queue gets the higher limits. Preserve the
-- existing lock, in-flight receipt, retry rules and hourly cooldown.
BEGIN;
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.next_dictionary_cefr_batch_v1()'::regprocedure);
  change record;
BEGIN
  FOR change IN SELECT * FROM (VALUES
    ('card_limit integer := 0;', 'card_limit integer := 0;
  daily_limit integer := 8;
  batch_capacity integer := 25;'),
    ('IF settings.remaining_batches = 0', 'IF settings.pilot_entry_ids IS NULL AND settings.remaining_batches IS NULL THEN
    daily_limit := 50;
    batch_capacity := 50;
  END IF;
  IF settings.remaining_batches = 0'),
    ('INTERVAL ''24 hours'') >= 8 THEN', 'INTERVAL ''24 hours'') >= daily_limit THEN'),
    ('same 25 places, hourly throttle', 'same capacity, hourly throttle'),
    ('card_limit:=12;', 'card_limit:=batch_capacity*12/25;'),
    -- Skip sources that cannot pass the full eligibility check before
    -- computing canonical content hashes. Retain the check before insertion.
    ('AND octet_length(r.content::TEXT) <= 8192', 'AND octet_length(r.content::TEXT) <= 8192
    AND EXISTS (SELECT FROM private.dictionary_sources src
      WHERE src.source_id = r.source_id AND src.review_state = ''approved''
        AND src.approved_content_sha256 = r.content_sha256)'),
    ('LIMIT 25-card_limit;', 'LIMIT batch_capacity-card_limit;'),
    ('25-coalesce(jsonb_array_length(requests),0)', 'batch_capacity-coalesce(jsonb_array_length(requests),0)')
  ) AS edits(anchor, replacement) LOOP
    IF array_length(string_to_array(definition, change.anchor), 1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Unexpected CEFR reservation function at %', change.anchor;
    END IF;
    definition := replace(definition, change.anchor, change.replacement);
  END LOOP;
  EXECUTE definition;
END
$migration$;

-- Resolve the effective card and its legacy exclusions once per reservation.
-- Reuse that same snapshot after ranking instead of rejoining the entire view.
DO $migration$
DECLARE
  definition text := pg_get_functiondef('private.reserve_card_cefr_first_v1(uuid,text,integer)'::regprocedure);
  projection constant text := 'SELECT i.user_id,i.word_id,i.created_at,j.job_id';
  lookup constant text := 'SELECT o.*,i.content,i.dictionary_entry_id FROM ordered o
    JOIN private.cefr_card_inputs i USING(user_id,word_id)';
BEGIN
  IF strpos(definition,projection)=0 OR strpos(definition,lookup)=0
    OR strpos(definition,'FROM private.cefr_card_inputs i')=0 THEN
    RAISE EXCEPTION 'Unexpected private CEFR reservation function';
  END IF;
  definition := replace(definition,projection,projection||',i.content,i.dictionary_entry_id');
  -- The rolling caller has just refreshed these links under the same lock.
  -- Exclude only active links, not withdrawal receipts. A concurrent edit can
  -- postpone reservation until the next refresh. Reads still validate live.
  definition := replace(definition,'FROM private.cefr_card_inputs i',
    'FROM (SELECT s.* FROM private.cefr_card_sources s
      WHERE NOT EXISTS (SELECT FROM private.legacy_cefr_links l
        WHERE l.user_id=s.user_id AND l.word_id=s.word_id AND l.revision_id IS NOT NULL)) i');
  EXECUTE replace(definition,lookup,'SELECT o.* FROM ordered o');
END
$migration$;
ALTER FUNCTION public.next_dictionary_cefr_batch_v1() SET jit = off;
COMMIT;
