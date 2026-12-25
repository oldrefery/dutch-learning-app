-- Read only. Replace NULL::uuid in a private copy with the excluded owner's id.
-- Fail closed without this exclusion. The first reporting day must be fully deployed.
with params as (
 select NULL::uuid owner_to_exclude, date '2026-12-26' as since,
 (now() at time zone 'Europe/Amsterdam')::date-1 as cutoff, 'Europe/Amsterdam' as tz
), learners as (
 select u.id from auth.users u cross join params p
 where u.id<>p.owner_to_exclude and u.deleted_at is null and not u.is_anonymous
 and u.email_confirmed_at is not null and u.email !~* '(@example[.]|[.]invalid$|^(test|demo|qa|pilot|smoke|e2e|fixture|codex|woordenaar|dutch[.+_-]app)([.+_-]|[0-9]))'
 and not exists(select from private.preposition_cohorts_v2 c where c.owner_id=u.id)
), activity as (
 select user_id as id,'review' as kind,(reviewed_at at time zone tz)::date d from public.effective_review_events cross join params
 union all select user_id,'word',(created_at at time zone tz)::date from public.words cross join params
 union all select owner_id,'prep',day from private.preposition_observations_v2
 union all select user_id,'spell',day from private.spelling_practice_days
 union all select user_id,'skill',day from private.skill_practice_days
 union all select owner_id,'present',day from private.present_attempts_v1 where result<>'opened'
 union all select owner_id,'lesson',day from private.mini_attempts_v1 where result not in ('skipped','disputed','unchecked')

), assessed as (
 select l.id,t.* from learners l cross join params p
 cross join lateral private.assessed_tasks(l.id,p.cutoff,p.cutoff-p.since+1) t
 where t.scope_band is not null
), cohort as (
 -- Each person enters once. Do not assign a platform if two were used on entry day.
 select id,day,case when count(distinct platform)=1 then min(platform) else 'mixed' end platform,
 case when count(distinct scope_band)=1 then min(scope_band) else 'mixed' end scope_band
 from (select *,min(day) over(partition by id) as first_day from assessed) a
 where day=first_day and not exists (
   select from private.mini_attempts_v1 m where m.owner_id=a.id and m.channel is not null and m.day<a.day
 ) group by id,day
), daily as (
 select owner_id,day,platform,scope_band, array_agg(action) as actions
 from private.daily_practice_events join learners on id=owner_id cross join params
 where day between since and cutoff and scope_band is not null
 group by owner_id,day,platform,scope_band
), rollup as (
 select 'return_d'||n metric,platform,scope_band,count(*) learners,
 count(*) filter(where exists(select from activity a where a.id=c.id and a.d=c.day+n)) numerator,
 count(*) denominator
 from cohort c cross join params cross join (values(1),(7),(30)) v(n)
 where c.day+n<=cutoff group by platform,scope_band,n having count(*)>=5
 union all
 select k,platform,scope_band,count(distinct id),count(*) filter(where hit),count(*)
 from assessed cross join lateral (values
 ('solo_first',solo,correct),('used_help',true,helped),('self_corrected',solo and not correct,corrected),
 ('weekly_solo',weekly and solo,correct),('weekly_without_help',weekly,solo)
 ) v(k,eligible,hit) where eligible group by platform,scope_band,k having count(distinct id)>=5
 union all
 select k,platform,scope_band,count(distinct owner_id),count(*) filter(where hit),count(*)
 from daily cross join lateral (values
 ('quick_finished','quick_started'=any(actions),'quick_finished'=any(actions)),
 ('theme_finished','theme_started'=any(actions),'theme_finished'=any(actions)),
 ('grammar_finished','grammar_started'=any(actions),'grammar_finished'=any(actions)),
 ('writing_finished','writing_started'=any(actions),'writing_finished'=any(actions)),
 ('mini_finished','mini_started'=any(actions),'mini_finished'=any(actions)),
 ('quick_empty',actions && array['quick_started','quick_empty','quick_caught_up'],'quick_empty'=any(actions)),
 ('quick_caught_up',actions && array['quick_started','quick_empty','quick_caught_up'],'quick_caught_up'=any(actions)),
 ('mini_empty',actions && array['mini_empty','mini_started'],'mini_empty'=any(actions)),
 ('writing_deferred','writing_started'=any(actions),'writing_deferred'=any(actions)),
 ('excluded',actions && array['grammar_started','theme_started'],'grammar_excluded'=any(actions))
 ) v(k,eligible,hit) where eligible group by platform,scope_band,k having count(distinct owner_id)>=5
 union all
 select 'personal_finished',platform,scope_band,count(distinct owner_id),
 count(*) filter(where (finished_at at time zone tz)::date<=cutoff),count(*)
 from private.personal_practice_sessions_v1 join learners on id=owner_id cross join params
 where (started_at at time zone tz)::date between since and cutoff and not retry and scope_band is not null
 group by platform,scope_band having count(distinct owner_id)>=5
)
select since,cutoff,metric,platform,scope_band,learners,numerator,denominator
from rollup cross join params order by metric,platform,scope_band;
