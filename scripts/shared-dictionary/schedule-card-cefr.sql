-- Operator setup after installing both CEFR queues and the Edge worker.
-- Does not enable admission, create an approval or change a batch allowance.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pg_cron;
CREATE EXTENSION IF NOT EXISTS pg_net;
DO $$
BEGIN
  IF (SELECT count(*) FROM vault.decrypted_secrets
    WHERE name IN ('cefr_batch_project_url','cefr_batch_worker_secret')
      AND decrypted_secret<>'')<>2 THEN
    RAISE EXCEPTION 'Missing CEFR batch Vault configuration';
  END IF;
END;
$$;

SELECT cron.schedule('woordenaar-dictionary-cefr-batch', '*/15 * * * *', $cron$
  SELECT net.http_post(
    url := rtrim((SELECT decrypted_secret FROM vault.decrypted_secrets
      WHERE name = 'cefr_batch_project_url'), '/') || '/functions/v1/dictionary-cefr-batch',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cefr-batch-secret', (SELECT decrypted_secret FROM vault.decrypted_secrets
        WHERE name = 'cefr_batch_worker_secret')),
    body := '{}'::JSONB,
    timeout_milliseconds := 55000
  )
  WHERE EXISTS (SELECT 1 FROM private.dictionary_cefr_batch_settings WHERE singleton AND enabled);
$cron$);

COMMIT;
