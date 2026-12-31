BEGIN;
SET LOCAL lock_timeout='5s';
-- No new exercise is served by installing this migration. Enable only on the
-- production project after the read, rollback and consumer checks.
CREATE TABLE private.graded_ops_v1 (
 singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
 enabled boolean NOT NULL DEFAULT false, autopublish boolean NOT NULL DEFAULT false,
 endpoint text CHECK(endpoint ~ '^https://josxavjbcjbcjgulwcyy\.supabase\.co/functions/v1/graded-refill$'),
 started timestamptz, opened timestamptz, checked_at timestamptz, prices_until timestamptz,
 ticket uuid, expires timestamptz, last_contact timestamptz
);
INSERT INTO private.graded_ops_v1 DEFAULT VALUES;
CREATE TABLE private.graded_queue_v1 (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),entry_id uuid NOT NULL,revision_id uuid NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), started timestamptz, finished timestamptz,
 status text NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','active','rejected','ready','published','stale','deferred')),
 phase int NOT NULL DEFAULT 0 CHECK(phase BETWEEN 0 AND 3),
 reason text, payload jsonb, priority smallint NOT NULL DEFAULT 0,
 UNIQUE(entry_id,revision_id)
);
CREATE UNIQUE INDEX one_graded_batch ON private.graded_queue_v1(status) WHERE status='active';
CREATE TABLE private.graded_observations_v1 (
 observed date PRIMARY KEY, elapsed int NOT NULL, metrics jsonb NOT NULL
);
DO $$ DECLARE t text; BEGIN
 FOREACH t IN ARRAY ARRAY['graded_ops_v1','graded_queue_v1','graded_observations_v1'] LOOP
  EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON private.%I FROM PUBLIC,anon,authenticated,service_role',t);
 END LOOP;
END $$;

-- A head event records only identifiers. Even a deferred spelling or sense
-- never goes to the provider unless the published revision is still current.
CREATE FUNCTION private.graded_enqueue_v1() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='dictionary_entry_heads' THEN
  INSERT INTO private.graded_queue_v1(entry_id,revision_id,priority)
   VALUES(NEW.entry_id,NEW.revision_id,2) ON CONFLICT DO NOTHING;
 ELSIF NEW.state='published' THEN
  INSERT INTO private.graded_queue_v1(entry_id,revision_id,priority)
   SELECT entry_id,revision_id,2 FROM public.dictionary_entry_heads WHERE entry_id=NEW.entry_id
   ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER graded_queue_head AFTER INSERT OR UPDATE OF revision_id ON public.dictionary_entry_heads
 FOR EACH ROW EXECUTE FUNCTION private.graded_enqueue_v1();
CREATE TRIGGER graded_queue_entry AFTER UPDATE OF state ON public.dictionary_entries
 FOR EACH ROW EXECUTE FUNCTION private.graded_enqueue_v1();

CREATE VIEW private.graded_inputs_v1 AS
 SELECT h.entry_id,h.revision_id,r.content_sha256,
 r.content->>'part_of_speech' pos,r.content->>'dutch_lemma' lemma,r.content->>'article' article,
 r.content#>>'{translations,ru,0}' ru,r.content#>>'{translations,en,0}' en,
 CASE WHEN EXISTS(SELECT FROM private.official_dictionary_mappings m JOIN public.official_content_packs p
    ON p.pack_id=m.pack_id AND p.current_version=m.version
    WHERE p.pack_id='dutch-a1-01' AND m.entry_id=h.entry_id AND m.revision_id=h.revision_id)
 THEN 'A1.1' ELSE CASE a.cefr_level::text WHEN 'A1' THEN 'A1.2' WHEN 'A2' THEN 'A2.1'
 WHEN 'B1' THEN 'B1.1' WHEN 'B2' THEN 'B2.1' END END step
 FROM public.dictionary_entry_heads h JOIN public.dictionary_entries d USING(entry_id)
 JOIN public.dictionary_revisions r USING(entry_id,revision_id)
 LEFT JOIN public.dictionary_cefr_heads ch ON ch.entry_id=r.entry_id AND ch.input_sha256=r.cefr_input_sha256
 LEFT JOIN public.dictionary_cefr_assessments a ON a.assessment_id=ch.assessment_id AND a.entry_id=ch.entry_id
  AND a.input_sha256=ch.input_sha256 AND a.status IN ('estimated','reviewed')
 WHERE d.language_code='nl' AND d.state='published' AND r.review_status='published';
REVOKE ALL ON private.graded_inputs_v1 FROM PUBLIC,anon,authenticated,service_role;
CREATE FUNCTION private.graded_reconcile_v1() RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 -- Seed unmet needs once, then recover missed head events. Never revive
 -- complaints, rejections or intentionally hidden editions via reconciliation.
 INSERT INTO private.graded_queue_v1(entry_id,revision_id,priority)
 SELECT i.entry_id,i.revision_id,CASE WHEN step='A1.1' THEN 1 ELSE 0 END
 FROM private.graded_inputs_v1 i WHERE NOT EXISTS
  (SELECT FROM private.graded_editions_v2 e WHERE e.entry_id=i.entry_id AND e.revision_id=i.revision_id)
 ON CONFLICT DO NOTHING;
 UPDATE private.graded_queue_v1 q SET status='stale',finished=now()
 WHERE q.status IN ('queued','deferred') AND NOT EXISTS
  (SELECT FROM private.graded_inputs_v1 i WHERE i.entry_id=q.entry_id AND i.revision_id=q.revision_id);
 UPDATE private.graded_queue_v1 q SET status='queued',reason=NULL
 FROM private.graded_inputs_v1 i WHERE i.entry_id=q.entry_id AND i.revision_id=q.revision_id
 AND q.status='deferred' AND reason='level' AND i.step IS NOT NULL;
 UPDATE private.graded_ops_v1 SET checked_at=now();
END $$;

-- A single source yields a bilingual set or nothing. New sentences do not
-- acquire historical credit from a different target or revision.
CREATE FUNCTION private.graded_install_v1(q private.graded_queue_v1, publish boolean)
RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 src private.graded_inputs_v1;
 e uuid; lang text; items jsonb; stamp text; verdicts jsonb;
 body jsonb:=q.payload->'draft'; skill text; g text;
BEGIN
 PERFORM 1 FROM public.dictionary_entries WHERE entry_id=q.entry_id FOR SHARE;
 SELECT * INTO STRICT src FROM private.graded_inputs_v1 WHERE entry_id=q.entry_id AND revision_id=q.revision_id;
 PERFORM pg_advisory_xact_lock(7520261229);
 skill:=CASE src.pos WHEN 'noun' THEN 'articles' WHEN 'verb' THEN 'present' ELSE 'spelling' END;
 g:='auto-'||q.entry_id::text||'-'||lower(replace(src.step,'.',''));
 IF src.step IS DISTINCT FROM q.payload->>'step' OR
 EXISTS (SELECT FROM private.graded_editions_v2 WHERE entry_id=q.entry_id AND revision_id=q.revision_id)
 OR EXISTS (SELECT FROM private.graded_status_v2 WHERE entry_id=q.entry_id AND status IN ('withdrawn','hidden') AND goal=g)
 OR (q.payload->'flash'->>'pass') IS DISTINCT FROM 'true' OR (q.payload->'pro'->>'pass') IS DISTINCT FROM 'true'
 OR jsonb_array_length(q.payload->'solves') IS DISTINCT FROM 6
 OR (SELECT count(*) FROM private.graded_batch_v1 b WHERE b.state='done'
   AND b.job=ANY(ARRAY(SELECT private.graded_job_v1(q.id,j) FROM generate_series(0,3) j)))<>4
 THEN RAISE EXCEPTION 'Missing proof or changed input' USING ERRCODE='23514'; END IF;
 IF (body->'ru' IS NULL OR body->'en' IS NULL OR
   EXISTS(SELECT FROM generate_series(0,2) k WHERE
   (body->'ru'->k)-ARRAY['cue','instruction','why'] IS DISTINCT FROM (body->'en'->k)-ARRAY['cue','instruction','why']))
 THEN RAISE EXCEPTION 'Unpaired exercise' USING ERRCODE='23514'; END IF;
 IF EXISTS(
   WITH forms AS MATERIALIZED (
    SELECT DISTINCT lower(trim(form)) word FROM private.graded_inputs_v1 i
    JOIN public.dictionary_revisions r USING(entry_id,revision_id)
    CROSS JOIN LATERAL unnest(ARRAY[i.lemma,r.content->>'plural',r.content#>>'{conjugation,present}']) form
    WHERE form IS NOT NULL AND (src.step<>'A1.1' OR i.step='A1.1'))
   SELECT FROM jsonb_array_elements(body->'ru') s,jsonb_array_elements_text(s->'helpers') h
   WHERE h<>ALL(private.graded_support_v1('{"articles":2,"present":2,"prepositions":2}'))
     AND NOT EXISTS(SELECT FROM forms WHERE word=h)
 ) THEN RAISE EXCEPTION 'Unreachable helper' USING ERRCODE='23514'; END IF;
 -- Include historical roles, other languages, alternate fills and ordinary dictionary examples.
 IF EXISTS(WITH incoming AS (SELECT * FROM private.graded_keys_v2(body->'ru'))
   SELECT FROM incoming k JOIN private.graded_boundaries_v2 b ON sha256(convert_to(k.phrase,'UTF8'))=b.token
   UNION ALL SELECT FROM public.dictionary_entry_heads h JOIN public.dictionary_revisions r USING(entry_id,revision_id)
   CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.content->'examples')='array'
    THEN r.content->'examples' ELSE '[]' END) x JOIN incoming k
   ON lower(regexp_replace(x->>'nl','[[:space:][:punct:]]','','g'))=k.phrase)
 THEN RAISE EXCEPTION 'Repeated situation' USING ERRCODE='23514'; END IF;
 FOREACH lang IN ARRAY ARRAY['ru','en'] LOOP
  items:=body->lang; e:=gen_random_uuid();
  INSERT INTO private.graded_reserves_v2 VALUES(e,jsonb_build_array(items->2));
  INSERT INTO private.graded_editions_v2 VALUES(e,g,lang,skill,src.step,'7.1.0',q.entry_id,q.revision_id,
   src.content_sha256,jsonb_build_array(items->0,items->1),e);
  stamp:=private.graded_submit_v2(e);
  SELECT jsonb_object_agg(s->>'id',jsonb_build_object('grammar',true,'translation',true,'natural',true,
   'solveRU',true,'solveEN',true,'alternatives',true,'explanation',true,'scope',true,
   'pro',true,'evidence',encode(sha256(convert_to(jsonb_build_array(q.id,q.payload,stamp,s->>'id')::text,'UTF8')),'hex')))
   INTO verdicts FROM jsonb_array_elements(items) s;
  PERFORM private.graded_finish_v2(e,jsonb_build_object('fingerprint',stamp,'decision','accept',
   'schema',true,'meaning',true,'distinct',true,'scope',true,'reviews',verdicts,'sameMeaning',false,'disputes','[]'::jsonb));
  IF publish THEN PERFORM private.graded_change_v2(e,'publish',private.graded_generation_v2(g,lang),'7.11 fully reviewed automatic refill'); END IF;
 END LOOP;
END $$;
CREATE FUNCTION private.graded_job_v1(id uuid, phase int) RETURNS text LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT encode(sha256(convert_to('7.11.1/'||id::text||'/'||phase::text,'UTF8')),'hex')
$$;

-- Service-role transport. A one-use short-lived ticket authorizes a tick.
-- Once reserved, only reconciliation is possible, never a second POST.
CREATE FUNCTION public.graded_refill_v1(p_request jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 cfg private.graded_ops_v1;
 q private.graded_queue_v1;
 src private.graded_inputs_v1;
 b private.graded_batch_v1;
 key text; label text; amount bigint; outlay bigint;
 op text:=p_request->>'op'; answer jsonb:=p_request->'answer';
 claim boolean:=false; issue text; n int;
BEGIN
 SELECT * INTO STRICT cfg FROM private.graded_ops_v1 FOR UPDATE;
 IF op='next' THEN
   IF cfg.ticket IS NULL OR cfg.expires<=now() OR cfg.ticket::text IS DISTINCT FROM p_request->>'ticket'
   THEN RETURN NULL; END IF;
   UPDATE private.graded_ops_v1 SET ticket=NULL, last_contact=now();
 END IF;
 SELECT * INTO q FROM private.graded_queue_v1 WHERE status='active' FOR UPDATE;
 IF op='next' THEN
  IF q.id IS NULL THEN
   IF cfg.prices_until IS NULL OR now()>=cfg.prices_until THEN
     UPDATE private.graded_ops_v1 SET enabled=false; RETURN NULL;
   END IF;
   IF NOT cfg.enabled OR EXISTS(SELECT FROM private.graded_queue_v1 WHERE started>now()-interval '24 hours')
    THEN RETURN NULL; END IF;
   -- No automatic replay after a rejected wave. A single complaint never
   -- withdraws an exercise. An editor can resume generation separately.
   IF (SELECT count(*) FROM (SELECT status FROM private.graded_queue_v1 WHERE finished IS NOT NULL AND started IS NOT NULL
       ORDER BY finished DESC LIMIT 5) z WHERE status='rejected')>=4
    THEN UPDATE private.graded_ops_v1 SET enabled=false; RETURN NULL; END IF;
   FOR q IN SELECT * FROM private.graded_queue_v1 WHERE status='queued'
     ORDER BY priority DESC,created,id LIMIT 100 FOR UPDATE LOOP
     SELECT * INTO src FROM private.graded_inputs_v1 WHERE entry_id=q.entry_id AND revision_id=q.revision_id;
     issue:=CASE WHEN src.entry_id IS NULL THEN 'stale'
       WHEN EXISTS(SELECT FROM private.graded_editions_v2 e WHERE e.entry_id=q.entry_id
        AND (e.revision_id=q.revision_id OR e.goal NOT LIKE 'auto-%')) THEN 'editorial'
       WHEN src.step IS NULL THEN 'level'
       WHEN src.ru IS NULL OR src.en IS NULL OR length(src.en) NOT BETWEEN 1 AND 70 OR length(src.ru) NOT BETWEEN 1 AND 70
        OR src.ru !~ '[А-Яа-яЁё]' OR src.en !~ '[a-zA-Z]' OR concat(src.ru,src.en) ~ '[<>[:cntrl:]]|://'
        OR coalesce(src.lemma,'') !~ '^[a-zà-ÿ]{2,30}$' OR coalesce(src.pos,'') NOT IN ('noun','verb','adjective','adverb')
        OR (src.pos='noun' AND coalesce(src.article,'') NOT IN ('de','het'))
        OR (src.pos='verb' AND src.lemma NOT LIKE '%en') THEN 'scope' END;
     EXIT WHEN issue IS NULL;
     UPDATE private.graded_queue_v1 SET status=CASE WHEN issue='stale' THEN 'stale' ELSE 'deferred' END,reason=issue WHERE id=q.id;
   END LOOP;
   IF q.id IS NULL OR issue IS NOT NULL THEN RETURN NULL; END IF;
   PERFORM pg_advisory_xact_lock(7420261227);
   SELECT sum(coalesce(charged,ceiling)) INTO outlay FROM private.graded_batch_v1;
   IF coalesce(outlay,0)+85000000>5000000000 THEN
    UPDATE private.graded_ops_v1 SET enabled=false; RETURN NULL;
   END IF;
   UPDATE private.graded_queue_v1 SET status='active',started=now(),
    payload=jsonb_build_object('lemma',src.lemma,'article',src.article,'pos',src.pos,'ru',src.ru,'en',src.en,'step',src.step)
    WHERE id=q.id RETURNING * INTO q;
  END IF;
  key:=private.graded_job_v1(q.id,q.phase);
  label:='wd74-760a711b'||left(key,32);
  SELECT * INTO b FROM private.graded_batch_v1 WHERE job=key;
  IF NOT FOUND THEN
   IF NOT cfg.enabled OR cfg.prices_until IS NULL OR now()>=cfg.prices_until THEN RETURN NULL; END IF;
   IF NOT EXISTS(SELECT FROM private.graded_inputs_v1 WHERE entry_id=q.entry_id AND revision_id=q.revision_id
       AND step=q.payload->>'step') THEN
    UPDATE private.graded_queue_v1 SET status='stale',finished=now() WHERE id=q.id; RETURN NULL;
   END IF;
   amount:=(ARRAY[14000000,21000000,16000000,34000000])[q.phase+1];
   claim:=private.graded_reserve_v1(label,(ARRAY['generate','solve','review','review'])[q.phase+1],
    jsonb_build_array(jsonb_build_object('job',key,'attempt',1,'ceiling',amount)));
   IF NOT claim THEN RETURN NULL; END IF;
   SELECT * INTO STRICT b FROM private.graded_batch_v1 WHERE job=key;
  END IF;
  RETURN jsonb_build_object('id',q.id,'phase',q.phase,'work',q.payload,'display',b.display,
    'claim',claim,'provider',b.provider,'limit',b.ceiling,'created',b.created_at);
 END IF;
 IF q.id IS NULL OR q.id::text IS DISTINCT FROM p_request->>'id' OR q.phase::text IS DISTINCT FROM p_request->>'phase'
 THEN RETURN NULL; END IF;
 SELECT * INTO STRICT b FROM private.graded_batch_v1 WHERE job=private.graded_job_v1(q.id,q.phase) AND state='held' FOR UPDATE;
 IF op='attach' AND b.provider IS NULL AND (p_request->>'provider') ~ '^batches/[A-Za-z0-9_-]+$' THEN
   UPDATE private.graded_batch_v1 SET provider=p_request->>'provider' WHERE job=b.job; RETURN 'true';
 END IF;
 IF op IS DISTINCT FROM 'finish' OR b.provider IS NULL OR b.provider IS DISTINCT FROM p_request->>'provider'
   THEN RETURN NULL; END IF;
 amount:=(p_request->>'charged')::bigint;
 IF amount IS NULL OR amount<1 THEN RAISE EXCEPTION 'Missing usage'; END IF;
 issue:=p_request->>'reason';
 IF issue IS NULL AND (answer IS NULL OR octet_length(answer::text)>26000 OR
    CASE q.phase WHEN 0 THEN NOT (answer ?& ARRAY['ru','en'])
    WHEN 1 THEN jsonb_array_length(answer) IS DISTINCT FROM 6
    ELSE NOT (answer @> '{"pass":true}') END)
 THEN issue:='invalid'; END IF;
 IF amount>b.ceiling THEN issue:='cost'; END IF;
 UPDATE private.graded_batch_v1 SET charged=amount,state=CASE WHEN issue IS NULL THEN 'done' ELSE 'bad' END,
   result=jsonb_build_object('rule','7.11.1','usage',p_request->'usage','phase',q.phase,'reason',issue)
 WHERE job=b.job;
 IF issue IS NULL THEN
  q.payload:=q.payload||jsonb_build_object((ARRAY['draft','solves','flash','pro'])[q.phase+1],answer);
  IF q.phase<3 THEN
   UPDATE private.graded_queue_v1 SET phase=phase+1,payload=q.payload WHERE id=q.id;
   RETURN '"next_phase"';
  END IF;
  BEGIN
   PERFORM private.graded_install_v1(q,cfg.enabled AND cfg.autopublish);
  EXCEPTION WHEN check_violation OR unique_violation OR no_data_found THEN issue:=CASE WHEN SQLERRM='Repeated situation' THEN 'repeat' ELSE 'catalog' END;
  END;
 END IF;
 UPDATE private.graded_queue_v1 SET payload=q.payload,finished=now(),reason=issue,
   status=CASE WHEN issue IS NOT NULL THEN 'rejected' WHEN cfg.enabled AND cfg.autopublish THEN 'published' ELSE 'ready' END
 WHERE id=q.id;
 SELECT count(*) INTO n FROM private.graded_queue_v1 WHERE status IN ('published','ready');
 IF issue IN ('cost','provider','model','usage') OR (issue IS NOT NULL AND n=0)
   THEN UPDATE private.graded_ops_v1 SET enabled=false; END IF;
 RETURN to_jsonb(coalesce(issue,'accepted'));
END $$;
REVOKE ALL ON FUNCTION public.graded_refill_v1(jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.graded_refill_v1(jsonb) TO service_role;


-- Dispatch only when due. Cron, endpoint and switches are explicitly installed
-- in production, not in clones. The ticket is not a permanent bearer secret.
CREATE INDEX graded_queue_order ON private.graded_queue_v1(priority DESC,created,id) WHERE status='queued';
CREATE FUNCTION private.graded_tick_v1() RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE cfg private.graded_ops_v1; nonce uuid:=gen_random_uuid();
BEGIN
 SELECT * INTO STRICT cfg FROM private.graded_ops_v1 FOR UPDATE;
 IF cfg.enabled AND coalesce(cfg.prices_until<=now(),true) THEN
   UPDATE private.graded_ops_v1 SET enabled=false;
   cfg.enabled:=false;
 END IF;
 IF cfg.endpoint IS NULL OR (cfg.ticket IS NOT NULL AND cfg.expires>now()) THEN RETURN; END IF;
 IF NOT EXISTS(SELECT FROM private.graded_queue_v1 WHERE status='active' AND (cfg.enabled OR EXISTS (SELECT FROM private.graded_batch_v1 b WHERE b.state='held' AND b.job=private.graded_job_v1(id,phase)))) AND
  (NOT cfg.enabled OR EXISTS(SELECT FROM private.graded_queue_v1 WHERE started>now()-interval '24 hours')
  OR NOT EXISTS(SELECT FROM private.graded_queue_v1 WHERE status='queued')) THEN RETURN; END IF;
 UPDATE private.graded_ops_v1 SET ticket=nonce,expires=now()+interval '55 seconds';
 PERFORM net.http_post(url:=cfg.endpoint,body:='{}'::jsonb,
  headers:=jsonb_build_object('content-type','application/json','x-graded-ticket',nonce::text),
  timeout_milliseconds:=45000);
END $$;

CREATE VIEW private.graded_health_v1 AS
 WITH live AS (SELECT * FROM private.graded_live_v2),
 ledger AS (SELECT sum(coalesce(charged,ceiling)) reserved,
   sum(charged) FILTER(WHERE display LIKE 'wd74-760a711b%') spent,
   count(*) FILTER(WHERE state='held' AND display LIKE 'wd74-760a711b%') held FROM private.graded_batch_v1),
 queue AS (SELECT count(*) FILTER(WHERE status='queued') backlog,
   count(*) FILTER(WHERE status='active') active,
   count(*) FILTER(WHERE status='active' AND started<now()-interval '25 hours') overdue,
   count(*) FILTER(WHERE status='published') added,
   count(*) FILTER(WHERE status='rejected') rejected,
   count(*) FILTER(WHERE reason='repeat') repeats,
   count(*) FILTER(WHERE status='deferred') deferred,
   count(*) FILTER(WHERE status='ready') awaiting_release,
   max(extract(epoch FROM now()-created)) FILTER(WHERE status='queued') oldest_seconds,
   avg(extract(epoch FROM finished-started)) FILTER(WHERE status IN ('published','ready')) seconds_per_pair,
   max(started) last_start FROM private.graded_queue_v1)
 SELECT enabled,autopublish,opened,prices_until,last_contact,checked_at,ledger.*,queue.*,
 (SELECT count(*) FROM live) editions,
 (SELECT count(*) FROM (SELECT goal FROM live GROUP BY goal HAVING count(*)<>2) t) unpaired,
 (SELECT count(*) FROM private.graded_status_v2 WHERE state='recheck') recheck,
 (SELECT count(*) FROM private.graded_status_v2 WHERE state='withdrawn') withdrawn,
 (SELECT count(*) FROM (SELECT edition FROM private.graded_attempts_v2 JOIN live USING(edition)
    WHERE result='disputed' AND received_at>=now()-interval '7 days'
    GROUP BY edition HAVING count(DISTINCT owner)>=2) t) alerts
 FROM private.graded_ops_v1 CROSS JOIN ledger CROSS JOIN queue;
REVOKE ALL ON private.graded_health_v1 FROM PUBLIC,anon,authenticated,service_role;

-- Closed calendar days. Never retain identifiers, texts or small learner
-- breakdowns. Teacher events record step counts, not selected duration.
CREATE FUNCTION private.graded_window_v1(lo date,hi date) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 WITH learners AS (
  SELECT id FROM auth.users u WHERE coalesce((to_jsonb(u)->>'is_anonymous')::boolean,false)=false
    AND to_jsonb(u)->>'deleted_at' IS NULL AND to_jsonb(u)->>'email_confirmed_at' IS NOT NULL
    AND to_jsonb(u)->>'email' !~* '(@example[.]|[.]invalid$|^(test|demo|qa|pilot|smoke|e2e|fixture|codex|woordenaar|dutch[.+_-]app)([.+_-]|[0-9]))'
    AND NOT EXISTS(SELECT FROM private.preposition_cohorts_v2 c WHERE c.owner_id=u.id)
 ), use_stats AS (
   SELECT channel,count(*) FILTER(WHERE result='seen') shown,
    count(*) FILTER(WHERE result='disputed') complaints,
    count(*) FILTER(WHERE help>0 OR result='helped') assisted,
    count(*) FILTER(WHERE help=0 AND attempt=1 AND result='right') right_first,
    count(*) FILTER(WHERE help=0 AND attempt=1 AND result='wrong') wrong_first
   FROM private.graded_attempts_v2 a JOIN learners l ON l.id=a.owner
   WHERE (a.received_at AT TIME ZONE 'Europe/Amsterdam')::date BETWEEN lo AND hi
   GROUP BY channel HAVING count(DISTINCT owner)>=5
 ), week AS (
   SELECT count(*) due,count(*) FILTER(WHERE cohort='d7') paired,
    count(*) FILTER(WHERE cohort='d7' AND initial='right') correct_d0,
    count(*) FILTER(WHERE cohort='d7' AND correct) correct_d7,
    count(*) FILTER(WHERE cohort='d7' AND recognition_gap) recognition_gaps,
    count(*) FILTER(WHERE cohort='d7' AND recognition_gap AND EXISTS(
      SELECT FROM private.graded_attempts_v2 a WHERE a.owner=w.owner AND a.edition=w.edition
      AND a.received_at>w.submitted AND private.graded_day_v1(w.zone,a.received_at)<=hi
      AND a.attempt=1 AND a.help=0 AND a.result='right' AND a.channel='gap')) recovered
   FROM private.graded_weekly_metrics_v1 w JOIN learners l ON l.id=w.owner
   WHERE d0>=lo AND d0+7<=hi AND (submitted IS NULL OR private.graded_day_v1(zone,submitted)<=hi)
   HAVING count(DISTINCT owner) FILTER(WHERE cohort='d7')>=5
 ), lessons AS (
   SELECT count(*) started,count(*) FILTER(WHERE finished AND planned>skipped) completed,
    count(*) FILTER(WHERE skipped=planned) all_skipped
   FROM private.teacher_lessons_v1 t JOIN learners l ON l.id=t.owner_id
   WHERE day BETWEEN lo AND hi AND started HAVING count(DISTINCT owner_id)>=5
 )
 SELECT jsonb_build_object('from',lo,'through',hi,'channels',(SELECT jsonb_agg(u) FROM use_stats u),
  'transfer',(SELECT to_jsonb(w) FROM week w),'teacherAllSources',(SELECT to_jsonb(t) FROM lessons t))
$$;

CREATE FUNCTION private.graded_monitor_v1() RETURNS void LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 h private.graded_health_v1;
 first_day date;
 cutoff date:=(now() AT TIME ZONE 'Europe/Amsterdam')::date-1;
 details jsonb;
BEGIN
 SELECT * INTO STRICT h FROM private.graded_health_v1;
 IF h.unpaired>0 OR h.alerts>0 OR h.overdue>0 OR
   (h.active>0 AND h.last_contact<now()-interval '30 minutes') THEN
   UPDATE private.graded_ops_v1 SET enabled=false,autopublish=false;
 END IF;
 first_day:=(h.opened AT TIME ZONE 'Europe/Amsterdam')::date;
 IF first_day IS NULL OR cutoff<first_day THEN RETURN; END IF;
 SELECT jsonb_agg(x ORDER BY x.step,x.target) INTO details FROM (
  SELECT step,target,count(DISTINCT entry_id) covered FROM private.graded_live_v2 GROUP BY step,target
 ) x;
 INSERT INTO private.graded_observations_v1 VALUES(cutoff,cutoff-first_day+1,
  jsonb_build_object('version','7.11.1','source','graded-v2','ops',to_jsonb(h),'coverage',details,
  'meanings',(SELECT count(*) FROM private.graded_inputs_v1),
  'sinceOpen',private.graded_window_v1(first_day,cutoff),
  'before',private.graded_window_v1(first_day-(cutoff-first_day+1),first_day-1)))
 ON CONFLICT DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION private.graded_enqueue_v1(),private.graded_reconcile_v1(),
 private.graded_install_v1(private.graded_queue_v1,boolean),private.graded_job_v1(uuid,int),
 private.graded_tick_v1(),private.graded_window_v1(date,date),private.graded_monitor_v1()
 FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
