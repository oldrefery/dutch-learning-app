-- Read-only preflight. Existence of batch tables does not imply activation.
SELECT
  to_regclass('private.dictionary_cefr_batch_settings') IS NOT NULL AS batch_installed,
  (SELECT count(*) FROM private.dictionary_cefr_methods WHERE enabled) AS enabled_methods,
  (SELECT count(*) FROM private.dictionary_cefr_jobs) AS jobs,
  (SELECT count(*) FROM private.dictionary_cefr_worker_control WHERE enabled) AS enabled_workers,
  (SELECT count(*) FROM private.dictionary_cefr_budget_policies WHERE approved_at<=now() AND valid_until>now()) AS current_policies,
  EXISTS(SELECT FROM pg_extension WHERE extname='pg_cron') AS cron_installed;
