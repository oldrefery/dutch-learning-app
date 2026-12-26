-- Read-only. Configure excluded_owner in a private copy. No ids or answers in output.
-- Use the first complete Amsterdam day after the 6.8 rollout.
WITH params AS (
  SELECT NULL::uuid AS excluded_owner, date '2026-12-27' AS since,
         (now() AT TIME ZONE 'Europe/Amsterdam')::date-1 AS cutoff
), learners AS (
  SELECT u.id FROM auth.users u CROSS JOIN params p
  WHERE u.id<>p.excluded_owner AND u.deleted_at IS NULL AND NOT u.is_anonymous
    AND u.email_confirmed_at IS NOT NULL
    AND u.email !~* '(@example[.]|[.]invalid$|^(test|demo|qa|pilot|smoke|e2e|fixture|codex|woordenaar|dutch[.+_-]app)([.+_-]|[0-9]))'
    AND NOT EXISTS (SELECT FROM private.preposition_cohorts_v2 c WHERE c.owner_id=u.id)
), lessons AS (
  SELECT s.* FROM private.teacher_lessons_v1 s JOIN learners l ON l.id=s.owner_id
  CROSS JOIN params p WHERE s.day BETWEEN p.since AND p.cutoff
), starters AS (
  SELECT owner_id,min(day) AS d FROM lessons WHERE started GROUP BY owner_id
), retention AS (
  SELECT s.owner_id,h.n,EXISTS(SELECT FROM lessons t
    WHERE t.owner_id=s.owner_id AND t.started AND t.day=s.d+h.n) AS returned
  FROM starters s CROSS JOIN (VALUES (7),(30)) h(n) CROSS JOIN params p
  WHERE s.d+h.n<=p.cutoff
), cards AS (
  SELECT s.owner_id,w.word_id,s.d,
    greatest(c.changed_at,(SELECT max(r.reset_at) FROM public.learning_resets r
      WHERE r.user_id=s.owner_id AND r.word_id=w.word_id),'-infinity'::timestamptz) AS since
  FROM starters s JOIN public.words w ON w.user_id=s.owner_id AND w.deleted_at IS NULL
  LEFT JOIN private.teacher_changes_v1 c USING(word_id)
  CROSS JOIN params p WHERE s.d+7<=p.cutoff
), ledger AS (
  SELECT c.owner_id,c.word_id,e.review_date AS day,e.reviewed_at,
    e.review_mode='recognition' AND e.answered_correctly IS TRUE AND e.assessment<>'again' AS recognized
  FROM cards c JOIN public.effective_review_events e
    ON e.user_id=c.owner_id AND e.word_id=c.word_id
  WHERE e.reviewed_at>c.since AND e.review_date BETWEEN c.d-29 AND c.d+7
), evidence AS (
  SELECT c.d,a.owner_id,a.word_id,a.day,a.task,a.occurred,a.fact->>'context' AS context,
    a.fact->>'meaning' AS sense,a.fact->>'language' AS lang,a.fact->>'format' AS fmt,
    a.fact->>'skill' AS skill,a.fact->>'result' AS result,a.fact->>'source' AS source,
    (a.fact->>'attempt')::integer AS attempt
  FROM cards c JOIN private.teacher_attempts_v1 a USING(owner_id,word_id)
  WHERE a.day BETWEEN c.d-89 AND c.d+7 AND to_timestamp(a.occurred/1000.0)>c.since
), clean AS (
  SELECT e.* FROM evidence e WHERE day IN (d,d+7)
    AND source='teacher' AND lang IN ('ru','en')
    AND ((fmt='typed' AND skill='recall') OR (fmt='gap' AND skill IN ('usage','preposition')))
    AND attempt=1 AND result IN ('right','wrong','typo')
    AND NOT EXISTS (SELECT FROM evidence a WHERE a.owner_id=e.owner_id AND a.task=e.task
      AND (a.result IN ('void','disputed') OR (a.attempt=1 AND a.result NOT IN ('right','wrong','typo'))))
    AND NOT EXISTS (SELECT FROM evidence a WHERE a.owner_id=e.owner_id AND a.word_id=e.word_id
      AND a.day=e.day AND a.occurred<=e.occurred AND a.task<>e.task
      AND a.result NOT IN ('skipped','void','unchecked','disputed'))
    AND 1=(SELECT count(*) FROM evidence a WHERE a.owner_id=e.owner_id AND a.task=e.task AND a.attempt=1)
    AND NOT EXISTS (SELECT FROM ledger r WHERE r.owner_id=e.owner_id AND r.word_id=e.word_id
      AND r.day=e.day AND r.reviewed_at<=to_timestamp(e.occurred/1000.0))
), baseline AS (
  SELECT e.* FROM clean e WHERE day=d AND 2<=(SELECT count(DISTINCT r.day) FROM ledger r
    WHERE r.owner_id=e.owner_id AND r.word_id=e.word_id AND r.recognized AND r.day<e.d)
), pairs AS (
  SELECT b.owner_id,b.fmt,b.skill,b.lang,b.result AS initial,f.result AS followup
  FROM baseline b LEFT JOIN clean f ON f.owner_id=b.owner_id AND f.word_id=b.word_id
    AND f.sense=b.sense AND f.fmt=b.fmt AND f.skill=b.skill AND f.lang=b.lang AND f.day=b.day+7
    AND (b.fmt='typed' OR NOT EXISTS (SELECT FROM evidence prior
      WHERE prior.owner_id=f.owner_id AND prior.word_id=f.word_id AND prior.day<f.day AND prior.context=f.context))
), outcomes AS (
  SELECT fmt,skill,lang,count(DISTINCT owner_id) AS eligible,
    count(DISTINCT owner_id) FILTER(WHERE followup IS NOT NULL) AS reached,
    count(followup) AS attempts,
    count(followup) FILTER(WHERE initial='right') AS correct_before,
    count(*) FILTER(WHERE followup='right') AS correct_after
  FROM pairs GROUP BY fmt,skill,lang HAVING count(DISTINCT owner_id)>=5
), cohort AS (
  SELECT count(*) FILTER(WHERE suggested) AS offered,
    count(*) FILTER(WHERE suggested AND started) AS accepted,
    count(*) FILTER(WHERE suggested AND finished AND planned>skipped) AS completed
  FROM lessons WHERE suggested HAVING count(DISTINCT owner_id)>=5
), usage AS (
  SELECT count(*) AS completed,sum(planned-skipped) AS scored_or_practised,
    sum(planned) AS steps,sum(planned-online) AS steps_without_online_check,
    sum(tickets) AS check_tickets,sum(reserved) AS reservations,sum(unresolved) AS inconclusive_tickets,
    round(sum(reserved)*0.004176/9/count(*),6) AS estimated_usd_per_lesson
  FROM lessons WHERE finished AND planned>skipped HAVING count(DISTINCT owner_id)>=5
), reviews AS (
  SELECT count(DISTINCT r.event_id) AS credited,
    count(*)-count(DISTINCT r.event_id) AS extra_rows
  FROM private.teacher_reviews_v1 r JOIN public.effective_review_events e USING(event_id)
  JOIN learners l ON e.user_id=l.id CROSS JOIN params p
  WHERE e.review_date BETWEEN p.since AND p.cutoff HAVING count(DISTINCT l.id)>=5
)
SELECT since,cutoff,excluded_owner IS NOT NULL AS exclusions_ready,
  cutoff>=since+7 AS d7_open,cutoff>=since+30 AS d30_open,
  (SELECT to_jsonb(c) FROM cohort c) AS suggested_lessons,
  (SELECT to_jsonb(u) FROM usage u) AS completed_lessons,
  (SELECT to_jsonb(r) FROM reviews r) AS review_credits,
  (SELECT jsonb_object_agg(n,counts) FROM (SELECT n,jsonb_build_object(
    'eligible',count(*),'returned',count(*) FILTER(WHERE returned)) AS counts
    FROM retention GROUP BY n HAVING count(*)>=5) q) AS retention,
  (SELECT jsonb_agg(jsonb_build_object('format',fmt,'skill',skill,'language',lang,
    'eligible',eligible,'reached',reached,'paired',CASE WHEN reached>=5 THEN
      jsonb_build_object('attempts',attempts,'correct_before',correct_before,'correct_after',correct_after)
      END) ORDER BY fmt,skill,lang) FROM outcomes) AS day_seven
FROM params;
