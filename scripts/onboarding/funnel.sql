-- Run read-only as an operator. Set the cohort start to the release time to
-- compare with the baseline. Registration date is in Europe/Amsterdam.
WITH cohort AS (
  SELECT u.id, u.created_at AS registered, u.email_confirmed_at AS confirmed,
    u.created_at <= now() - interval '24 hours' AS mature
  FROM auth.users u
  WHERE u.created_at >= now() - interval '90 days'
    AND NOT u.is_anonymous AND u.deleted_at IS NULL
    AND coalesce(u.email, '') !~* '(@example[.]|[.]invalid$|^(test[.+_-]|qa[.+_-]|demo[.+_-]))'
    AND NOT EXISTS (SELECT FROM private.preposition_cohorts_v2 q WHERE q.owner_id = u.id)
), people AS (
  SELECT c.*, l.prepared_at, coalesce(l.platform, s.platform, 'unobserved') AS platform,
    s.shown, s.started, s.failed, s.question, w.first_card,
    r.first_review, r.lesson_review, r.lesson_cards
  FROM cohort c
  LEFT JOIN private.first_lessons_v1 l ON l.owner_id = c.id
  CROSS JOIN LATERAL (
    SELECT max(platform) FILTER (WHERE step = 'shown') AS platform,
      min(occurred_at) FILTER (WHERE step = 'shown') AS shown,
      min(occurred_at) FILTER (WHERE step = 'started') AS started,
      min(occurred_at) FILTER (WHERE step = 'failed') AS failed,
      min(occurred_at) FILTER (WHERE step = 'question') AS question
    FROM private.onboarding_steps_v1 WHERE owner_id = c.id
  ) s
  CROSS JOIN LATERAL (
    SELECT min(created_at) AS first_card FROM public.words WHERE user_id = c.id
  ) w
  CROSS JOIN LATERAL (
    SELECT min(reviewed_at) AS first_review,
      min(reviewed_at) FILTER (WHERE word_id = ANY(l.word_ids)) AS lesson_review,
      count(DISTINCT word_id) FILTER (WHERE word_id = ANY(l.word_ids)) AS lesson_cards
    FROM public.review_events WHERE user_id = c.id AND reviewed_at BETWEEN c.registered AND now()
  ) r
)
SELECT date_trunc('week', registered AT TIME ZONE 'Europe/Amsterdam')::date AS signup_week,
  coalesce(platform, 'all') AS lesson_platform, count(*) AS registered,
  count(confirmed) AS confirmed, count(shown) AS lesson_shown,
  count(started) AS start_tapped, count(prepared_at) AS lesson_saved,
  count(failed) AS ever_failed, count(question) AS question_shown,
  count(lesson_review) AS lesson_reviewed, count(*) FILTER (WHERE lesson_cards = 3) AS lesson_finished,
  count(first_card) AS any_card, count(first_review) AS any_first_review,
  count(*) FILTER (WHERE (registered AT TIME ZONE 'Europe/Amsterdam')::date =
    (first_review AT TIME ZONE 'Europe/Amsterdam')::date) AS same_day,
  count(*) FILTER (WHERE mature) AS eligible_24h,
  count(*) FILTER (WHERE mature AND first_review < registered + interval '24 hours') AS reviewed_24h,
  round(100.0 * count(*) FILTER (WHERE mature AND first_review < registered + interval '24 hours')
    / nullif(count(*) FILTER (WHERE mature), 0), 1) AS conversion_24h_pct,
  round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_review - registered)/60))::numeric, 1)
    AS median_minutes_to_first_review
FROM people GROUP BY 1, ROLLUP(platform) ORDER BY 1 DESC, 2;
