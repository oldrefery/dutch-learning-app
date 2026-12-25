-- Read only. Use a private copy with the same exclusions as learning-audit.sql.
-- No per-owner output. Suppress small groups, including zero and missing activity.
with params as (
  select NULL::uuid owner_to_exclude,
         (now() at time zone 'Europe/Amsterdam')::date - 1 as cutoff
), learners as (
  select u.id from auth.users u cross join params p
  where u.id<>p.owner_to_exclude and u.deleted_at is null and not u.is_anonymous
    and u.email_confirmed_at is not null
    and u.email !~* '(@example[.]|[.]invalid$|^(test|demo|qa|pilot|smoke|e2e|fixture|codex|woordenaar|dutch[.+_-]app)([.+_-]|[0-9]))'
    and not exists(select from private.preposition_cohorts_v2 c where c.owner_id=u.id)
), recognized as (
  -- Upper bound for inviting a check, not evidence that the meaning stayed unchanged.
  select e.user_id, e.word_id, max(e.review_date) as last_day
  from public.effective_review_events e
  join learners l on l.id=e.user_id
  join public.words w on w.word_id=e.word_id and w.user_id=l.id and w.deleted_at is null
  cross join params p
  where e.review_date between p.cutoff-29 and p.cutoff
    and e.review_mode='recognition' and e.answered_correctly is true and e.assessment<>'again'
    and not exists (select from public.learning_resets r where r.user_id=l.id
                    and r.word_id=e.word_id and r.reset_at>=e.reviewed_at)
  group by e.user_id,e.word_id
  having count(distinct e.review_date)>=2
), activity as (
  select 'recognition' source, user_id from recognized
  union all
  select 'later_spelling_day', r.user_id from recognized r
  join private.spelling_practice_days s using (user_id,word_id)
  cross join params p where s.day>r.last_day and s.day<=p.cutoff
  union all
  select 'skills', s.user_id from private.skill_practice_days s
  join learners l on l.id=s.user_id cross join params p where s.day between p.cutoff-29 and p.cutoff
  union all
  select 'preposition_recall', o.owner_id from private.preposition_observations_v2 o
  join learners l on l.id=o.owner_id cross join params p
  where o.kind='recall' and o.answered_day between p.cutoff-29 and p.cutoff
  union all
  -- Intake only. No scoring and no invocation of privileged functions.
  select 'grammar_input', m.owner_id from private.mini_attempts_v1 m
  join learners l on l.id=m.owner_id cross join params p
  where m.channel is not null and m.day between p.cutoff-29 and p.cutoff
  union all
  select 'personal', s.owner_id from private.personal_practice_sessions_v1 s
  join learners l on l.id=s.owner_id cross join params p
  where (s.finished_at at time zone 'Europe/Amsterdam')::date between p.cutoff-29 and p.cutoff
), reportable as (
  select source from activity group by source having count(distinct user_id)>=5
)
select cutoff, owner_to_exclude is not null as exclusion_configured,
       coalesce((select array_agg(source order by source) from reportable),'{}') as sources_with_five_learners
from params;
