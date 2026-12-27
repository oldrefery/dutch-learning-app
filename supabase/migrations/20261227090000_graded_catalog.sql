BEGIN;
-- V1 is still authoritative for its own editions, exposures and attempts.
-- Never re-label a previously distributed scene as an unseen V2 control.
CREATE FUNCTION private.graded_scenes_v2(items jsonb, sealed boolean)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE SET search_path = '' AS $$
DECLARE
 s jsonb;
 a jsonb;
 ids text[] := '{}';
 gaps integer;
BEGIN
 IF jsonb_typeof(items) <> 'array' OR jsonb_array_length(items) NOT BETWEEN 1 AND 32
    OR octet_length(items::text) > 65536 THEN RETURN false; END IF;
 FOR s IN SELECT value FROM jsonb_array_elements(items) LOOP
   IF jsonb_typeof(s) <> 'object' OR NOT (s ?& ARRAY['id','role','format','requires','helpers',
      'prompt','cue','instruction','why','answers','options'])
      OR s - ARRAY['id','role','format','requires','helpers','prompt','cue','instruction',
        'why','answers','options'] <> '{}'::jsonb OR jsonb_strip_nulls(s) <> s
      OR s->>'id' !~ '^[a-z][a-z0-9-]{0,47}$' OR s->>'id'=ANY(ids)
      OR (CASE WHEN sealed THEN s->>'role'<>'transfer'
               ELSE s->>'role' NOT IN ('lesson','independent') END)
      OR s->>'format' NOT IN ('choice','word')
      OR (s->>'format'='choice' AND s->>'role'<>'lesson')
      OR EXISTS (SELECT FROM jsonb_each(s) x WHERE
        CASE WHEN key IN ('requires','helpers','answers','options') THEN jsonb_typeof(value)<>'array'
        ELSE jsonb_typeof(value)<>'string' OR length(btrim(value #>> '{}')) NOT BETWEEN 1 AND 500 END)
      THEN RETURN false; END IF;
   ids := array_append(ids,s->>'id');
   gaps := (length(s->>'prompt')-length(replace(s->>'prompt','___','')))/3;
   IF gaps NOT BETWEEN 1 AND 2 OR jsonb_array_length(s->'answers') NOT BETWEEN 1 AND 8
      OR (CASE WHEN s->>'format'='choice' THEN gaps<>1 OR jsonb_array_length(s->'options')<>2
               ELSE jsonb_array_length(s->'options')<>0 END)
      OR EXISTS (SELECT FROM jsonb_array_elements((s->'requires') || (s->'helpers') || (s->'options'))
          WHERE jsonb_typeof(value)<>'string' OR length(btrim(value #>> '{}')) NOT BETWEEN 1 AND 80)
      THEN RETURN false; END IF;
   FOR a IN SELECT value FROM jsonb_array_elements(s->'answers') LOOP
     IF jsonb_typeof(a)<>'array' OR jsonb_array_length(a)<>gaps OR
        EXISTS (SELECT FROM jsonb_array_elements(a)
          WHERE jsonb_typeof(value)<>'string' OR length(btrim(value #>> '{}')) NOT BETWEEN 1 AND 80)
        THEN RETURN false; END IF;
   END LOOP;
 END LOOP;
 RETURN sealed OR (items @> '[{"role":"lesson"}]' AND items @> '[{"role":"independent"}]');
END;
$$;

CREATE TABLE private.graded_reserves_v2 (
 reserve_id uuid PRIMARY KEY,
 scenes jsonb NOT NULL CHECK (private.graded_scenes_v2(scenes,true))
);
CREATE TABLE private.graded_editions_v2 (
 edition uuid PRIMARY KEY,
 goal text NOT NULL CHECK (goal ~ '^[a-z][a-z0-9-]{0,79}$'),
 language text NOT NULL CHECK (language IN ('ru','en')),
 target text NOT NULL CHECK (target ~ '^[a-zA-Z]{2,40}$'),
 step text NOT NULL CHECK (step IN ('A1.1','A1.2','A2.1','A2.2','B1.1','B1.2','B1.3','B2.1','B2.2','B2.3')),
 scope_version text NOT NULL CHECK (scope_version='7.1.0'),
 entry_id uuid NOT NULL,
 revision_id uuid NOT NULL,
 content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
 scenes jsonb NOT NULL CHECK (private.graded_scenes_v2(scenes,false)),
 reserve_id uuid NOT NULL UNIQUE REFERENCES private.graded_reserves_v2,
 UNIQUE (goal,language,edition)
);
-- One final, immutable verdict per revision. Rejected material needs a new revision.
CREATE TABLE private.graded_checks_v2 (
 edition uuid PRIMARY KEY REFERENCES private.graded_editions_v2,
 checked_at timestamptz NOT NULL DEFAULT now(),
 report jsonb NOT NULL CHECK (jsonb_typeof(report)='object' AND report <> '{}'),
 accepted boolean NOT NULL CHECK (NOT accepted OR report @> '{"schema":true,"meaning":true,"scope":true,"distinct":true}')
);
CREATE TABLE private.graded_releases_v2 (
 edition uuid PRIMARY KEY REFERENCES private.graded_checks_v2,
 goal text NOT NULL,
 language text NOT NULL,
 status text NOT NULL CHECK (status IN ('ready','published','hidden','withdrawn')),
 FOREIGN KEY (goal,language,edition) REFERENCES private.graded_editions_v2(goal,language,edition)
);
CREATE UNIQUE INDEX graded_current_v2 ON private.graded_releases_v2(goal,language) WHERE status='published';

CREATE FUNCTION private.graded_guard_v2()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF TG_TABLE_NAME='graded_releases_v2' AND TG_OP='UPDATE' THEN
   IF OLD.status<>'withdrawn' AND (to_jsonb(OLD)-'status')=(to_jsonb(NEW)-'status') THEN RETURN NEW; END IF;
 END IF;
 RAISE EXCEPTION 'Immutable catalog revision' USING ERRCODE='23514';
END;
$$;

-- A reserved prompt may not double as an ordinary exercise in this edition.
-- Broader near-duplicate review is recorded by the distinctness check.
CREATE FUNCTION private.graded_separation_v2()
RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF EXISTS (
   SELECT FROM private.graded_reserves_v2 r, jsonb_array_elements(r.scenes) a,
          jsonb_array_elements(NEW.scenes) b
   WHERE r.reserve_id=NEW.reserve_id AND (a->>'id'=b->>'id' OR
     lower(regexp_replace(a->>'prompt','[[:space:][:punct:]]','','g'))=
     lower(regexp_replace(b->>'prompt','[[:space:][:punct:]]','','g')))
 ) THEN RAISE EXCEPTION 'Duplicate catalog situation' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.graded_separation_v2() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER graded_separation BEFORE INSERT ON private.graded_editions_v2
 FOR EACH ROW EXECUTE FUNCTION private.graded_separation_v2();

CREATE TABLE private.graded_attempts_v2 (
 owner uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 id uuid NOT NULL,
 edition uuid NOT NULL REFERENCES private.graded_editions_v2,
 scene text NOT NULL,
 session_id uuid NOT NULL,
 platform text NOT NULL CHECK (platform IN ('web','ios','android')),
 attempt integer NOT NULL CHECK (attempt BETWEEN 0 AND 3),
 help integer NOT NULL CHECK (help BETWEEN 0 AND 3),
 result text NOT NULL CHECK (result IN ('right','wrong','corrected','helped','revealed','skipped','disputed')),
 received_at timestamptz NOT NULL DEFAULT now(),
 CHECK (result<>'right' OR (attempt=1 AND help=0)),
 CHECK (result<>'corrected' OR (attempt>1 AND help=0)),
 CHECK (result<>'helped' OR (attempt>0 AND help>0)),
 PRIMARY KEY (owner,id)
);
CREATE INDEX graded_attempt_progress_v2 ON private.graded_attempts_v2(owner,edition,scene);
DO $$
DECLARE t text;
BEGIN
 FOREACH t IN ARRAY ARRAY['graded_reserves_v2','graded_editions_v2','graded_checks_v2',
                           'graded_releases_v2','graded_attempts_v2'] LOOP
   EXECUTE format('ALTER TABLE private.%I ENABLE ROW LEVEL SECURITY',t);
   EXECUTE format('REVOKE ALL ON private.%I FROM PUBLIC, anon, authenticated',t);
   IF t <> 'graded_attempts_v2' THEN
     EXECUTE format('CREATE TRIGGER freeze_catalog_v2 BEFORE UPDATE OR DELETE ON private.%I
       FOR EACH ROW EXECUTE FUNCTION private.graded_guard_v2()',t);
   END IF;
 END LOOP;
END $$;
REVOKE ALL ON FUNCTION private.graded_guard_v2(), private.graded_scenes_v2(jsonb,boolean)
 FROM PUBLIC, anon, authenticated;

-- Delivery deliberately never reads the reserve or the contents of the report.
CREATE VIEW private.graded_live_v2 AS
 SELECT e.edition,e.goal,e.language,e.target,e.step,e.scope_version,
        e.entry_id,e.revision_id,e.content_hash,e.scenes
 FROM private.graded_editions_v2 e
 JOIN private.graded_checks_v2 c USING (edition)
 JOIN private.graded_releases_v2 p USING (edition)
 JOIN public.dictionary_entries d ON d.entry_id=e.entry_id
 JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id AND h.revision_id=e.revision_id
 JOIN public.dictionary_revisions r ON r.entry_id=e.entry_id AND r.revision_id=e.revision_id
 WHERE p.status='published' AND c.accepted AND d.language_code='nl' AND d.state='published'
   AND r.review_status='published' AND r.content_sha256=e.content_hash;
REVOKE ALL ON private.graded_live_v2 FROM PUBLIC, anon, authenticated;

-- The active set is authoritative, even when empty. Only missing bodies cross
-- the wire. A removed scene drops out of selection, never out of history.
CREATE FUNCTION public.grammar_catalog_v2(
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
   INSERT INTO private.graded_attempts_v2(owner,id,edition,scene,session_id,platform,attempt,help,result)
   SELECT actor,a.id,a.edition,a.scene,a.session,a.platform,a.attempt,a.help,a.result
   FROM jsonb_to_recordset(p_events) a(id uuid,edition uuid,scene text,session uuid,
                                      platform text,attempt integer,help integer,result text)
   JOIN private.graded_live_v2 l ON l.edition=a.edition AND l.language=p_language
   WHERE l.scenes @> jsonb_build_array(jsonb_build_object('id',a.scene))
   ON CONFLICT (owner,id) DO NOTHING;
 END IF;

 WITH live AS MATERIALIZED (
   SELECT * FROM private.graded_live_v2 WHERE language=p_language ORDER BY goal LIMIT 2000
 ), counts AS (
   SELECT a.edition,a.scene,count(DISTINCT session_id) AS visits
   FROM private.graded_attempts_v2 a JOIN live USING (edition)
   WHERE a.owner=actor GROUP BY a.edition,a.scene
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
