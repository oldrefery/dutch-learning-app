-- Production-only setup. Configure the matching worker secret in Vault and
-- the Edge secret store before running. Only wake the worker for eligible rows.
BEGIN;
DO $$
BEGIN
 IF NOT EXISTS(SELECT FROM vault.decrypted_secrets WHERE name='review_worker_secret' AND length(decrypted_secret)=64) THEN
   RAISE EXCEPTION 'Missing reminder worker secret';
 END IF;
END $$;
SELECT cron.schedule('woordenaar-daily-review','* * * * *',$job$
 SELECT net.http_post(
   url:='https://josxavjbcjbcjgulwcyy.supabase.co/functions/v1/daily-review-push',
   headers:=jsonb_build_object('content-type','application/json','x-reminder-secret',
     (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name='review_worker_secret')),
   body:='{}'::jsonb,timeout_milliseconds:=50000)
 WHERE EXISTS(SELECT FROM private.due_review_reminders);
$job$);
COMMIT;
