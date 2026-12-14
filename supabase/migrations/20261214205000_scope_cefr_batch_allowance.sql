-- PostgREST enforces safe updates in the hosted database. Keep the existing
-- admission lock and budget, and scope the debit to the locked singleton.
BEGIN;
DO $migration$
DECLARE
  definition text := pg_get_functiondef('public.next_dictionary_cefr_batch_v1()'::regprocedure);
  debit constant text := 'UPDATE private.dictionary_cefr_batch_settings SET remaining_batches = remaining_batches - 1';
BEGIN
  IF strpos(definition, debit || ';') = 0 THEN
    RAISE EXCEPTION 'Unexpected CEFR reservation function';
  END IF;
  EXECUTE replace(definition, debit || ';', debit || ' WHERE singleton;');
END;
$migration$;
COMMIT;
