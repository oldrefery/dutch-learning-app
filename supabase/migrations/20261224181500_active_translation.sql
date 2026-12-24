BEGIN;
-- Keep the existing owner guard, offline idempotency, text-free payload and
-- all legacy constraints. No backfill or changes to the review scheduler.
ALTER TABLE private.mini_attempts_v1
 DROP CONSTRAINT mini_attempts_v1_kind_check,
 DROP CONSTRAINT mini_attempts_v1_result_check,
 ADD CONSTRAINT mini_attempts_v1_kind_check CHECK (kind IN
  ('article','prep','word','verb','pair','phrase','translate','understand','targeted','compose')),
 ADD CONSTRAINT mini_attempts_v1_result_check CHECK (result IN
  ('wrong','right','corrected','helped','revealed','skipped','disputed','target','unchecked')),
 ADD CONSTRAINT writing_attempt_context CHECK (
  CASE WHEN kind IN ('translate','understand','targeted','compose')
   THEN edition IS NOT NULL AND phase IN ('lesson','independent')
     AND (result NOT IN ('target','unchecked','disputed') OR matched=0)
   ELSE result NOT IN ('target','unchecked') END
 );
COMMIT;
