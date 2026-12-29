BEGIN;
SET LOCAL lock_timeout='5s';
-- 7.5. The editorial worker uses a private SQL connection. No publication
-- privileges or reserve text cross the existing grammar_catalog_v2 boundary.
CREATE TABLE private.graded_submissions_v2 (
 edition uuid PRIMARY KEY REFERENCES private.graded_editions_v2,
 fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
 corrects uuid REFERENCES private.graded_editions_v2,
 family uuid NOT NULL REFERENCES private.graded_editions_v2,
 submitted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX graded_family_v2 ON private.graded_submissions_v2(family);
CREATE INDEX graded_source_v2 ON private.graded_editions_v2(entry_id,revision_id);

-- A change to the source during review permanently invalidates that review,
-- even if the old head is subsequently restored.
CREATE TABLE private.graded_expired_v2 (
 edition uuid PRIMARY KEY REFERENCES private.graded_submissions_v2,
 expired_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE private.graded_actions_v2 (
 serial_no bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 edition uuid NOT NULL REFERENCES private.graded_releases_v2,
 action text NOT NULL CHECK (action IN ('publish','supersede','hide','withdraw','rollback','restore')),
 reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 160),
 acted_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX graded_last_action_v2 ON private.graded_actions_v2(edition,serial_no DESC);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['graded_submissions_v2','graded_expired_v2','graded_actions_v2'] LOOP
   EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('REVOKE ALL ON private.%I FROM PUBLIC, anon, authenticated, service_role',t);
   EXECUTE format('CREATE TRIGGER freeze_catalog_v2 BEFORE UPDATE OR DELETE ON private.%I
       FOR EACH ROW EXECUTE FUNCTION private.graded_guard_v2()',t);
 END LOOP;
END $$;
REVOKE ALL ON SEQUENCE private.graded_actions_v2_serial_no_seq FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON private.graded_editions_v2, private.graded_reserves_v2, private.graded_checks_v2,
 private.graded_releases_v2, private.graded_attempts_v2 FROM service_role;

CREATE FUNCTION private.graded_expire_v2() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 INSERT INTO private.graded_expired_v2(edition)
 SELECT e.edition FROM private.graded_editions_v2 e
 JOIN private.graded_submissions_v2 s USING(edition)
 WHERE e.entry_id=OLD.entry_id
 ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION private.graded_expire_v2() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER graded_head_v2 AFTER UPDATE OF revision_id ON public.dictionary_entry_heads
 FOR EACH ROW WHEN (OLD.revision_id IS DISTINCT FROM NEW.revision_id) EXECUTE FUNCTION private.graded_expire_v2();
CREATE TRIGGER graded_retire_v2 AFTER UPDATE OF state ON public.dictionary_entries
 FOR EACH ROW WHEN (OLD.state='published' AND NEW.state<>'published') EXECUTE FUNCTION private.graded_expire_v2();

-- These are the only public-facing skills in the 7.1.0 client contract.
CREATE FUNCTION private.graded_skill_v2(skill text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT skill IN ('present','articles','spelling','prepositions','plural','adjective','question','inversion',
  'negative','modal','separable','reflexive','subordinate','past','perfect','pluperfect','future','conditional',
  'passive','comparison','superlative','diminutive','imperative','infinitiveTe','ordinal','necessity',
  'quantityEr','temporal','indefinite','relative','erPrep','formal','tenseContrast','nuance')
$$;

-- Include masked prompts and every reconstructed alternative. Reusing the
-- same sentence with a different gap cannot make a new weekly control.
CREATE FUNCTION private.graded_keys_v2(items jsonb)
RETURNS TABLE(scene_id text, sealed boolean, phrase text)
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT DISTINCT s->>'id', s->>'role'='transfer',
   lower(regexp_replace(v,'[[:space:][:punct:]]','','g'))
 FROM jsonb_array_elements(items) s
 CROSS JOIN LATERAL jsonb_array_elements(s->'answers') a
 CROSS JOIN LATERAL (VALUES (s->>'prompt'),
   (split_part(s->>'prompt','___',1)||(a->>0)||split_part(s->>'prompt','___',2)
    ||coalesce(a->>1,'')||split_part(s->>'prompt','___',3))) k(v)
$$;

CREATE FUNCTION private.graded_validate_v2(id uuid) RETURNS text
LANGUAGE plpgsql STABLE SET search_path='' AS $$
DECLARE
 e private.graded_editions_v2;
 sealed jsonb;
 all_scenes jsonb;
 s jsonb;
BEGIN
 SELECT * INTO STRICT e FROM private.graded_editions_v2 WHERE edition=id;
 SELECT scenes INTO STRICT sealed FROM private.graded_reserves_v2 WHERE reserve_id=e.reserve_id;
 all_scenes:=e.scenes || sealed;
 IF NOT private.graded_skill_v2(e.target) OR jsonb_array_length(e.scenes)<>2
   OR jsonb_array_length(sealed)<>1 OR NOT private.graded_scenes_v2(e.scenes,false)
   OR NOT private.graded_scenes_v2(sealed,true)
   OR (SELECT count(DISTINCT value->>'id') FROM jsonb_array_elements(all_scenes))<>3
   OR EXISTS (SELECT FROM private.graded_keys_v2(all_scenes)
       GROUP BY phrase HAVING phrase='' OR count(DISTINCT scene_id)>1)
 THEN RAISE EXCEPTION 'Invalid graded triple' USING ERRCODE='23514'; END IF;
 FOR s IN SELECT value FROM jsonb_array_elements(all_scenes) LOOP
   IF strpos(replace(s->>'prompt','___',''),'_')>0
     OR (s->>'prompt') ~ '____'
     OR jsonb_array_length(s->'requires')>40 OR jsonb_array_length(s->'helpers')>40
     OR EXISTS(SELECT FROM jsonb_array_elements_text(s->'requires') k WHERE NOT private.graded_skill_v2(k))
     OR (e.step='A1.1' AND EXISTS (
       SELECT FROM jsonb_array_elements_text((s->'requires') || jsonb_build_array(e.target)) k
       WHERE k NOT IN ('present','articles','spelling','prepositions','plural','negative','modal','question','inversion')))
     OR EXISTS(SELECT FROM jsonb_array_elements(s->'answers') a, jsonb_array_elements_text(a) w
       WHERE w ~ '[[:space:]_]' OR w COLLATE "C" !~ '[[:alnum:]À-ž]')
     OR EXISTS(SELECT FROM jsonb_path_query(s,'$.** ? (@.type() == "string")') v
       WHERE (v #>> '{}') COLLATE "C" ~ U&'[<>[:cntrl:]\200B-\200F\202A-\202E\2060-\206F\FEFF]' OR (v #>> '{}') !~ '[^[:space:]]')
     OR EXISTS(SELECT FROM jsonb_array_elements_text(s->'options') w WHERE w ~ '[[:space:]_]')
     OR (s->>'format'='choice' AND
       (SELECT count(*) FROM jsonb_array_elements_text(s->'options') o
         WHERE EXISTS(SELECT FROM jsonb_array_elements(s->'answers') a
           WHERE lower(regexp_replace(a->>0,'[[:space:][:punct:]]','','g'))=
                 lower(regexp_replace(o,'[[:space:][:punct:]]','','g'))))<>1)
   THEN RAISE EXCEPTION 'Incompatible graded scene' USING ERRCODE='23514'; END IF;
 END LOOP;
 RETURN encode(sha256(convert_to(jsonb_build_array('7.5',to_jsonb(e),sealed)::text,'UTF8')),'hex');
END $$;

-- Dictionary head updates already lock their entry FOR UPDATE. Take the
-- matching share lock before reading the head again, including after waits.
CREATE FUNCTION private.graded_source_current_v2(id uuid) RETURNS boolean
LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM d.entry_id FROM public.dictionary_entries d
 JOIN private.graded_editions_v2 e USING(entry_id)
 WHERE e.edition=id FOR SHARE OF d;
 RETURN EXISTS (
   SELECT FROM private.graded_editions_v2 e
   JOIN public.dictionary_entries d USING(entry_id)
   JOIN public.dictionary_entry_heads h USING(entry_id,revision_id)
   JOIN public.dictionary_revisions r USING(entry_id,revision_id)
   WHERE e.edition=id AND d.language_code='nl' AND d.state='published'
     AND r.review_status='published' AND r.content_sha256=e.content_hash
     AND NOT EXISTS (SELECT FROM private.graded_expired_v2 x WHERE x.edition=id)
 );
END $$;

-- Progress links are explicit. Restrict editorial continuity to exactly the
-- same sense, exercise structure and Dutch answer tuples. Notes, instructions
-- and translations may change. IDs alone are not evidence of compatibility.
CREATE FUNCTION private.graded_identity_v2(id uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT jsonb_build_array(e.goal,e.language,e.target,e.step,e.scope_version,e.entry_id,
    (SELECT jsonb_agg(s-ARRAY['cue','instruction','why'] ORDER BY s->>'id')
     FROM jsonb_array_elements(e.scenes || r.scenes) s))
 FROM private.graded_editions_v2 e JOIN private.graded_reserves_v2 r USING(reserve_id)
 WHERE e.edition=id
$$;

CREATE FUNCTION private.graded_submit_v2(id uuid, predecessor uuid DEFAULT NULL)
RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 stamp text;
 root uuid:=id;
BEGIN
 IF NOT private.graded_source_current_v2(id) OR EXISTS (
   SELECT FROM private.graded_checks_v2 c WHERE c.edition=id
 ) THEN RAISE EXCEPTION 'Stale or reviewed edition' USING ERRCODE='23514'; END IF;
 stamp:=private.graded_validate_v2(id);
 IF predecessor IS NOT NULL THEN
   SELECT coalesce(s.family,c.edition) INTO root
   FROM private.graded_checks_v2 c LEFT JOIN private.graded_submissions_v2 s USING(edition)
   WHERE c.edition=predecessor AND c.accepted;
   IF root IS NULL OR private.graded_identity_v2(id) IS DISTINCT FROM private.graded_identity_v2(predecessor)
   THEN RAISE EXCEPTION 'Incompatible editorial correction' USING ERRCODE='23514'; END IF;
 END IF;
 INSERT INTO private.graded_submissions_v2(edition,fingerprint,corrects,family)
 VALUES(id,stamp,predecessor,root);
 RETURN stamp;
END $$;

-- An approval binds the actual content, all three roles and the evidence
-- from the reviewer. No score can override a failed mandatory criterion.
CREATE FUNCTION private.graded_pass_v2(id uuid, report jsonb) RETURNS boolean
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(
   report @> '{"decision":"accept","schema":true,"meaning":true,"scope":true,"distinct":true,"disputes":[]}'
   AND report->'disputes'='[]'::jsonb
   AND report->>'fingerprint'=s.fingerprint
   AND s.fingerprint=private.graded_validate_v2(id)
   AND (s.corrects IS NULL OR report @> '{"sameMeaning":true}')
   AND jsonb_typeof(report->'reviews')='object'
   AND (report->'reviews') - ARRAY(SELECT item->>'id' FROM jsonb_array_elements(e.scenes || r.scenes) item)='{}'::jsonb
   AND NOT EXISTS (
     SELECT FROM jsonb_array_elements(e.scenes || r.scenes) item
     CROSS JOIN LATERAL (SELECT report->'reviews'->(item->>'id') AS verdict) v
     WHERE (verdict @> '{"grammar":true,"translation":true,"natural":true,"solveRU":true,
       "solveEN":true,"alternatives":true,"explanation":true,"scope":true}'
       AND jsonb_typeof(verdict->'evidence')='string' AND verdict->>'evidence' ~ '^[0-9a-f]{64}$'
       AND (jsonb_array_length(item->'answers'->0)=1 OR verdict @> '{"pro":true}')
     ) IS NOT TRUE
   ),false)
 FROM private.graded_submissions_v2 s JOIN private.graded_editions_v2 e USING(edition)
 JOIN private.graded_reserves_v2 r USING(reserve_id) WHERE s.edition=id
$$;

CREATE FUNCTION private.graded_finish_v2(id uuid, evidence jsonb) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE ok boolean:=evidence->>'decision'='accept';
BEGIN
 IF NOT private.graded_source_current_v2(id) OR NOT EXISTS (
   SELECT FROM private.graded_submissions_v2 s
   WHERE s.edition=id AND s.fingerprint=evidence->>'fingerprint'
 ) THEN RAISE EXCEPTION 'Stale review' USING ERRCODE='23514'; END IF;
 IF ok IS NULL OR evidence->>'decision' NOT IN ('accept','revise','reject')
    OR octet_length(evidence::text)>32768
    OR (ok AND private.graded_pass_v2(id,evidence) IS NOT TRUE)
    OR (NOT ok AND coalesce(length(btrim(evidence->>'reason')),0) NOT BETWEEN 1 AND 160)
 THEN RAISE EXCEPTION 'Incomplete graded review' USING ERRCODE='23514'; END IF;
 INSERT INTO private.graded_checks_v2(edition,report,accepted) VALUES(id,evidence,ok);
 IF ok THEN
   INSERT INTO private.graded_releases_v2(edition,goal,language,status)
   SELECT edition,goal,language,'ready' FROM private.graded_editions_v2 WHERE edition=id;
 END IF;
END $$;

-- Legacy approvals cannot stand in for a review of a full triple. Keep the
-- history; queue a new edition instead of upgrading a verdict in place.
CREATE VIEW private.graded_status_v2 AS
 SELECT e.edition,e.goal,e.language,e.entry_id,e.revision_id,e.target,e.step,
   coalesce(s.family,e.edition) AS family,
   CASE WHEN p.status='withdrawn' THEN 'withdrawn'
     WHEN NOT c.accepted THEN CASE c.report->>'decision' WHEN 'revise' THEN 'revise' ELSE 'rejected' END
     WHEN x.edition IS NOT NULL OR (s.edition IS NULL AND c.accepted) THEN 'recheck'
     WHEN s.edition IS NULL THEN 'draft'
     WHEN c.edition IS NULL THEN 'checking'
     ELSE p.status END AS state,
   p.status, last_action.action, last_action.serial_no
 FROM private.graded_editions_v2 e
 LEFT JOIN private.graded_submissions_v2 s USING(edition)
 LEFT JOIN private.graded_expired_v2 x USING(edition)
 LEFT JOIN private.graded_checks_v2 c USING(edition)
 LEFT JOIN private.graded_releases_v2 p USING(edition)
 LEFT JOIN LATERAL (SELECT a.action,a.serial_no FROM private.graded_actions_v2 a
   WHERE a.edition=e.edition ORDER BY a.serial_no DESC LIMIT 1) last_action ON true;

-- One unit of rework per affected goal and language. Never send text, attempts
-- or dormant rollback copies to the queue. A new approved revision clears it.
CREATE VIEW private.graded_rechecks_v2 AS
 SELECT DISTINCT ON (s.goal,s.language) s.goal,s.language,s.edition,s.entry_id,h.revision_id
 FROM private.graded_status_v2 s
 JOIN public.dictionary_entry_heads h ON h.entry_id=s.entry_id
 WHERE s.state='recheck' AND (s.status IS NULL OR s.status IN ('ready','published'))
   AND NOT EXISTS (SELECT FROM private.graded_status_v2 n WHERE n.goal=s.goal AND n.language=s.language
     AND n.state IN ('ready','published'))
 ORDER BY s.goal,s.language,(s.status='published') DESC NULLS LAST,s.serial_no DESC,s.edition;


-- Never replace an exposed exercise by a sealed copy, or expose a control
-- from an older revision (including withdrawn and other-language editions).
CREATE TABLE private.graded_boundaries_v2 (
 token bytea PRIMARY KEY,
 sealed boolean NOT NULL,
 goal text NOT NULL
);
ALTER TABLE private.graded_boundaries_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.graded_boundaries_v2 FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER freeze_catalog_v2 BEFORE UPDATE OR DELETE ON private.graded_boundaries_v2
 FOR EACH ROW EXECUTE FUNCTION private.graded_guard_v2();

CREATE FUNCTION private.graded_bind_v2(id uuid) RETURNS void
LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 k record;
BEGIN
 FOR k IN
   SELECT DISTINCT sha256(convert_to(phrase,'UTF8')) AS token,b.sealed,e.goal
   FROM private.graded_editions_v2 e JOIN private.graded_reserves_v2 r USING(reserve_id)
   CROSS JOIN LATERAL private.graded_keys_v2(e.scenes || r.scenes) b
   WHERE e.edition=id
 LOOP
   INSERT INTO private.graded_boundaries_v2 VALUES(k.token,k.sealed,k.goal) ON CONFLICT DO NOTHING;
   IF EXISTS(SELECT FROM private.graded_boundaries_v2 x WHERE x.token=k.token
       AND (x.sealed<>k.sealed OR (x.sealed AND x.goal<>k.goal)))
   THEN RAISE EXCEPTION 'Reserved situation collision' USING ERRCODE='23514'; END IF;
 END LOOP;
END $$;
-- The 24 built-in v1 editions shipped all three scenes (including their
-- controls) in client binaries. Seed every prompt and reconstructed answer
-- from packages/domain/src/grammar/release.ts as already exposed.
INSERT INTO private.graded_boundaries_v2(token,sealed,goal)
 SELECT DISTINCT sha256(convert_to(lower(regexp_replace(v,'[[:space:][:punct:]]','','g')),'UTF8')),false,'v1'
 FROM unnest(ARRAY[
   'De ___ hond slaapt.','De ___ spelen.','De arts ___ graag ___.',
   'De arts ___ het verslag al ___.','De arts had het verslag al geschreven.','De arts zou graag helpen.',
   'De brieven ___ met de hand ___.','De brieven worden met de hand geschreven.','De kinderen spelen.',
   'De kleine hond slaapt.','De school zoekt boeken. Mijn zus geeft ___ zes.','De school zoekt boeken. Mijn zus geeft er zes.',
   'De winkel verkoopt boeken. Ik koop ___ vier.','De winkel verkoopt boeken. Ik koop er vier.','Dit is ___ fiets.',
   'Dit is geen fiets.','Het lied ___ door Anna ___.','Het lied wordt door Anna geschreven.',
   'Het verslag ___ nu ___.','Het verslag wordt nu geschreven.','Hij ___ arts.',
   'Hij ___ de arts.','Hij ___ de dokter ___.','Hij ___ morgen alleen ___.',
   'Hij ___ vaak in de nacht.','Hij ___ van huis naar de markt ___.','Hij belt de dokter op.',
   'Hij huurt ___ fiets.','Hij huurt geen fiets.','Hij is arts.',
   'Hij is van huis naar de markt gefietst.','Hij kent de arts.','Hij spreekt Frans omdat hij in Parijs ___.',
   'Hij spreekt Frans omdat hij in Parijs woont.','Hij voelt ___ veilig.','Hij voelt zich veilig.',
   'Hij werkt vaak in de nacht.','Hij zal morgen alleen werken.','Hij ziet de ___.',
   'Hij ziet de kinderen.','Ik ___ de brief.','Ik ___ een brief.',
   'Ik ___ een idee.','Ik ___ een uur ___.','Ik ___ graag buiten.',
   'Ik ___ graag poëzie.','Ik ___ het bericht al ___.','Ik ___ je graag ___.',
   'Ik ___ mijn buurman.','Ik ___ mijn moeder ___.','Ik ___ mijn naam.',
   'Ik ___ morgen thuis ___.','Ik ___ naar school ___.','Ik ___ thuis.',
   'Ik ___ zwemmen.','Ik bel mijn moeder op.','Ik ben naar school gefietst.',
   'Ik ben thuis.','Ik had het bericht al geschreven.','Ik heb ___ fiets.',
   'Ik heb een ___ huis.','Ik heb een idee.','Ik heb een klein huis.',
   'Ik heb een uur gefietst.','Ik heb geen fiets.','Ik heb twee ___.',
   'Ik heb twee kinderen.','Ik kan zwemmen.','Ik ken de school omdat ik dichtbij ___.',
   'Ik ken de school omdat ik dichtbij woon.','Ik ken mijn buurman.','Ik kies het ___ boek.',
   'Ik kies het kleine boek.','Ik kom vaak omdat jij hier ___.','Ik kom vaak omdat jij hier woont.',
   'Ik las de brief.','Ik lees ___ boek.','Ik lees het boek.',
   'Ik luister ___ een concert.','Ik luister naar een concert.','Ik schrijf een brief.',
   'Ik schrijf graag poëzie.','Ik schrijf mijn naam.','Ik voel ___ ziek.',
   'Ik voel me ziek.','Ik werk graag buiten.','Ik zal morgen thuis werken.',
   'Ik zie ___ kat.','Ik zie de kat.','Ik zou je graag helpen.',
   'In Utrecht ___ mijn zus.','In Utrecht werkt mijn zus.','Jij ___ blij.',
   'Jij ___ de klantenservice ___.','Jij ___ een hond.','Jij ___ goed koken.',
   'Jij ___ in een hotel.','Jij ___ mijn zus.','Jij belt de klantenservice op.',
   'Jij bent blij.','Jij hebt drie boeken. Ik heb ___ twee.','Jij hebt drie boeken. Ik heb er twee.',
   'Jij hebt een hond.','Jij kan goed koken.','Jij kent mijn zus.',
   'Jij kunt goed koken.','Jij voelt ___ moe.','Jij voelt je moe.',
   'Jij werkt in een hotel.','Meestal ___ jij thuis.','Meestal werk jij thuis.',
   'Mijn broer ___ in de winkel ___.','Mijn broer luistert ___ de zee.','Mijn broer luistert naar de zee.',
   'Mijn broer zal in de winkel werken.','Mijn vader ___ het menu.','Mijn vader las het menu.',
   'Mijn zus ___ lezen.','Mijn zus kan lezen.','Mijn zus voert ___ kat.',
   'Mijn zus voert de kat.','Op maandag ___ jij alleen.','Op maandag werk jij alleen.',
   'Wanneer ___ hij?','Wanneer leest hij?','Wat ___ jij graag?',
   'Wat lees jij graag?','Wij ___ de kinderen graag ___.','Wij ___ een verhaal.',
   'Wij ___ samen een lied ___.','Wij hadden samen een lied geschreven.','Wij lazen een verhaal.',
   'Wij zouden de kinderen graag helpen.','Zij ___ de sleutel.','Zij heeft de sleutel.',
   'Zij koopt ___ boek.','Zij koopt het boek.','Zij luistert ___ een interview.',
   'Zij luistert naar een interview.','___ boek kost tien euro.','___ jij de krant?',
   '___ kat miauwt hard.','de kat miauwt hard.','het boek kost tien euro.',
   'lees jij de krant?'
 ]) v;
-- Include potential exposures from installations that used the early catalog.
SELECT private.graded_bind_v2(edition) FROM private.graded_releases_v2 WHERE status<>'ready';

CREATE FUNCTION private.graded_generation_v2(goal_key text,lang text) RETURNS bigint
LANGUAGE sql STABLE SET search_path='' AS $$
 SELECT coalesce(max(a.serial_no),0) FROM private.graded_actions_v2 a
 JOIN private.graded_editions_v2 e USING(edition) WHERE e.goal=goal_key AND e.language=lang
$$;

-- Serialize only administrative transitions, including the global reserve
-- check. A generation detects stale decisions even after an A -> B -> A race.
CREATE FUNCTION private.graded_change_v2(id uuid, command text, expected bigint, note text)
RETURNS uuid LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
 e private.graded_editions_v2;
 active uuid;
 candidate uuid;
 state_now text;
 source_ok boolean;
BEGIN
 SELECT * INTO STRICT e FROM private.graded_editions_v2 WHERE edition=id;
 source_ok:=private.graded_source_current_v2(id);
 PERFORM pg_advisory_xact_lock(7520261229);
 IF expected IS DISTINCT FROM private.graded_generation_v2(e.goal,e.language)
 THEN RAISE EXCEPTION 'Catalog changed, refresh before retry' USING ERRCODE='40001'; END IF;
 SELECT status INTO STRICT state_now FROM private.graded_releases_v2 WHERE edition=id;
 SELECT edition INTO active FROM private.graded_releases_v2
 WHERE goal=e.goal AND language=e.language AND status='published';

 IF command='publish' AND state_now IN ('ready','hidden') THEN
   candidate:=id;
 ELSIF command='rollback' AND active=id THEN
   -- Only an automatically superseded predecessor can be restored. Manually
   -- hidden, expired and withdrawn copies cannot be brought back by rollback.
   IF source_ok THEN
     SELECT old.edition INTO candidate FROM private.graded_status_v2 old
     JOIN private.graded_checks_v2 c USING(edition)
     WHERE old.goal=e.goal AND old.language=e.language AND old.entry_id=e.entry_id
       AND old.revision_id=e.revision_id AND old.target=e.target AND old.step=e.step
       AND old.state='hidden' AND old.action='supersede' AND c.accepted
       AND private.graded_pass_v2(old.edition,c.report)
     ORDER BY old.serial_no DESC LIMIT 1;
   END IF;
 ELSIF command='hide' AND (state_now='published' OR
     (state_now='hidden' AND EXISTS (SELECT FROM private.graded_status_v2
        WHERE edition=id AND action='supersede'))) THEN
   UPDATE private.graded_releases_v2 SET status='hidden' WHERE edition=id;
 ELSIF command='withdraw' AND state_now<>'withdrawn' THEN
   UPDATE private.graded_releases_v2 SET status='withdrawn' WHERE edition=id;
 ELSE
   RAISE EXCEPTION 'Forbidden catalog transition' USING ERRCODE='23514';
 END IF;

 IF candidate IS NOT NULL THEN
   IF NOT source_ok OR NOT private.graded_source_current_v2(candidate)
      OR NOT EXISTS (SELECT FROM private.graded_checks_v2 c WHERE c.edition=candidate
         AND c.accepted AND private.graded_pass_v2(candidate,c.report))
      OR EXISTS (SELECT FROM private.graded_editions_v2 old JOIN private.graded_actions_v2 a USING(edition)
        WHERE old.goal=e.goal AND (old.entry_id<>e.entry_id OR old.target<>e.target))
   THEN RAISE EXCEPTION 'Invalid or stale publication' USING ERRCODE='23514'; END IF;
   IF active IS NULL AND (SELECT count(*) FROM private.graded_releases_v2
                           WHERE language=e.language AND status='published')>=2000
   THEN RAISE EXCEPTION 'Manifest capacity exceeded' USING ERRCODE='23514'; END IF;
   -- Two ready drafts may race with identical tasks. Losing the race
   -- must not allow the same tasks to restart a learner's history.
   IF EXISTS (
     SELECT FROM private.graded_status_v2 previous, private.graded_status_v2 incoming
     WHERE incoming.edition=candidate AND previous.goal=e.goal AND previous.language=e.language
       AND previous.family<>incoming.family AND (previous.status IN ('published','hidden') OR
         EXISTS (SELECT FROM private.graded_actions_v2 h WHERE h.edition=previous.edition AND h.action='publish'))
       AND private.graded_identity_v2(previous.edition)=private.graded_identity_v2(candidate)
   ) THEN RAISE EXCEPTION 'Missing editorial progress link' USING ERRCODE='23514'; END IF;
   PERFORM private.graded_bind_v2(candidate);
 END IF;

 IF command='publish' AND active IS NOT NULL THEN
   UPDATE private.graded_releases_v2 SET status='hidden' WHERE edition=active;
   INSERT INTO private.graded_actions_v2(edition,action,reason) VALUES(active,'supersede',note);
 ELSIF command='rollback' THEN
   UPDATE private.graded_releases_v2 SET status='withdrawn' WHERE edition=id;
 END IF;
 INSERT INTO private.graded_actions_v2(edition,action,reason) VALUES(id,command,note);
 IF candidate IS NOT NULL THEN
   UPDATE private.graded_releases_v2 SET status='published' WHERE edition=candidate;
   IF command='rollback' THEN
     INSERT INTO private.graded_actions_v2(edition,action,reason) VALUES(candidate,'restore',note);
   END IF;
 END IF;
 RETURN (SELECT edition FROM private.graded_releases_v2
   WHERE goal=e.goal AND language=e.language AND status='published');
END $$;

REVOKE ALL ON private.graded_status_v2, private.graded_rechecks_v2
 FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION private.graded_skill_v2(text), private.graded_keys_v2(jsonb),
 private.graded_validate_v2(uuid), private.graded_source_current_v2(uuid),
 private.graded_identity_v2(uuid), private.graded_submit_v2(uuid,uuid),
 private.graded_pass_v2(uuid,jsonb), private.graded_finish_v2(uuid,jsonb),
 private.graded_bind_v2(uuid), private.graded_generation_v2(text,text),
 private.graded_change_v2(uuid,text,bigint,text)
 FROM PUBLIC, anon, authenticated, service_role;

-- Discard delayed uploads once, including retries after the previous edition
-- has been restored. Do not retain answer text or create learner evidence.
CREATE TABLE private.graded_skips_v2 (
 owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 PRIMARY KEY(owner,id)
);
ALTER TABLE private.graded_skips_v2 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.graded_skips_v2 FROM PUBLIC, anon, authenticated, service_role;

CREATE OR REPLACE VIEW private.graded_live_v2 AS
 SELECT e.edition,e.goal,e.language,e.target,e.step,e.scope_version,
        e.entry_id,e.revision_id,e.content_hash,e.scenes
 FROM private.graded_editions_v2 e
 JOIN private.graded_checks_v2 c USING (edition)
 JOIN private.graded_releases_v2 p USING (edition)
 JOIN public.dictionary_entries d ON d.entry_id=e.entry_id
 JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id AND h.revision_id=e.revision_id
 JOIN public.dictionary_revisions r ON r.entry_id=e.entry_id AND r.revision_id=e.revision_id
 JOIN LATERAL (
   SELECT a.action FROM private.graded_actions_v2 a WHERE a.edition=e.edition
   ORDER BY a.serial_no DESC LIMIT 1
 ) last_action ON last_action.action IN ('publish','restore')
 WHERE NOT EXISTS (SELECT FROM private.graded_expired_v2 x WHERE x.edition=e.edition)
   AND p.status='published' AND c.accepted AND d.language_code='nl' AND d.state='published'
   AND r.review_status='published' AND r.content_sha256=e.content_hash;
REVOKE ALL ON private.graded_live_v2 FROM PUBLIC, anon, authenticated;

-- The active set is authoritative, even when empty. Only missing bodies cross
-- the wire. A removed scene drops out of selection, never out of history.
CREATE OR REPLACE FUNCTION public.grammar_catalog_v2(
 p_user_id uuid, p_version integer, p_language text, p_known uuid[], p_events jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 actor uuid := auth.uid();
 response jsonb;
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
    coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true'
 THEN RAISE EXCEPTION 'Catalog owner required' USING ERRCODE='42501'; END IF;
 IF p_version IS DISTINCT FROM 2 OR p_language IS NULL OR p_language NOT IN ('ru','en')
    OR p_known IS NULL OR cardinality(p_known)>2000 OR array_ndims(p_known)>1
    OR array_position(p_known,NULL) IS NOT NULL OR p_events IS NULL
    OR jsonb_typeof(p_events)<>'array' OR jsonb_array_length(p_events)>50
    OR octet_length(p_events::text)>24000
 THEN RAISE EXCEPTION 'Invalid catalog request' USING ERRCODE='22023'; END IF;
 IF EXISTS (SELECT FROM jsonb_array_elements(p_events) AS e
   WHERE jsonb_typeof(e)<>'object' OR NOT (e ?& ARRAY['id','edition','scene','session','platform','attempt','help','result'])
   OR e - ARRAY['id','edition','scene','session','platform','attempt','help','result'] <> '{}'
   OR jsonb_strip_nulls(e)<>e)
 THEN RAISE EXCEPTION 'Invalid attempt' USING ERRCODE='22023'; END IF;

 -- Unissued, withdrawn or obsolete references are terminal skips. Do not turn
 -- a late offline answer into an error, a new review, or evidence for D7.
 IF jsonb_array_length(p_events)>0 THEN
   -- Serialize the grade against source edits and withdrawal. After a wait
   -- re-read the live view in a fresh statement, not the pre-lock snapshot.
   PERFORM p.edition FROM private.graded_releases_v2 p
   JOIN private.graded_editions_v2 e USING(edition)
   JOIN public.dictionary_entries d USING(entry_id)
   WHERE p.language=p_language AND p.edition IN
     (SELECT a.edition FROM jsonb_to_recordset(p_events) a(edition uuid))
   ORDER BY e.entry_id,p.edition FOR SHARE OF d,p;

   INSERT INTO private.graded_skips_v2(owner,id)
   SELECT actor,a.id FROM jsonb_to_recordset(p_events) a(id uuid,edition uuid,scene text)
   JOIN private.graded_editions_v2 e ON e.edition=a.edition AND e.language=p_language
   WHERE e.scenes @> jsonb_build_array(jsonb_build_object('id',a.scene))
     AND EXISTS (SELECT FROM private.graded_actions_v2 h WHERE h.edition=a.edition AND h.action='publish')
     AND NOT EXISTS (SELECT FROM private.graded_live_v2 l WHERE l.edition=a.edition)
     AND NOT EXISTS (SELECT FROM private.graded_attempts_v2 t WHERE t.owner=actor AND t.id=a.id)
   ON CONFLICT DO NOTHING;

   INSERT INTO private.graded_attempts_v2(owner,id,edition,scene,session_id,platform,attempt,help,result)
   SELECT actor,a.id,a.edition,a.scene,a.session,a.platform,a.attempt,a.help,a.result
   FROM jsonb_to_recordset(p_events) a(id uuid,edition uuid,scene text,session uuid,
                                      platform text,attempt integer,help integer,result text)
   JOIN private.graded_live_v2 l ON l.edition=a.edition AND l.language=p_language
   WHERE NOT EXISTS (SELECT FROM private.graded_skips_v2 k WHERE k.owner=actor AND k.id=a.id)
     AND l.scenes @> jsonb_build_array(jsonb_build_object('id',a.scene))
   ON CONFLICT (owner,id) DO NOTHING;
 END IF;

 WITH live AS MATERIALIZED (
   SELECT * FROM private.graded_live_v2 WHERE language=p_language ORDER BY goal LIMIT 2000
 ), counts AS (
   -- Re-key visits only for explicitly reviewed editorial descendants.
   -- Keep the original edition on every attempt. Count each session once.
   SELECT l.edition,a.scene,count(DISTINCT a.session_id) AS visits
   FROM private.graded_attempts_v2 a
   LEFT JOIN private.graded_submissions_v2 old ON old.edition=a.edition
   JOIN private.graded_submissions_v2 current_copy ON current_copy.family=coalesce(old.family,a.edition)
   JOIN live l ON l.edition=current_copy.edition
   WHERE a.owner=actor GROUP BY l.edition,a.scene
 )
 SELECT jsonb_build_object(
   'version',2,'owner',actor,'language',p_language,'ttl',86400,
   'active',coalesce((SELECT jsonb_agg(edition ORDER BY goal) FROM live),'[]'),
   'changed',coalesce((SELECT jsonb_agg(to_jsonb(l) ORDER BY goal) FROM live l
                       WHERE NOT (edition=ANY(p_known))),'[]'),
   'progress',coalesce((SELECT jsonb_agg(to_jsonb(c)) FROM counts c),'[]')
 ) INTO response;
 RETURN response;
END;
$$;
REVOKE ALL ON FUNCTION public.grammar_catalog_v2(uuid,integer,text,uuid[],jsonb)
 FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grammar_catalog_v2(uuid,integer,text,uuid[],jsonb)
 TO authenticated;
COMMIT;
