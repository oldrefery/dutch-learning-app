BEGIN;
-- Registry of reviewed material only. No learner data or executable templates.
CREATE TABLE private.grammar_editions_v1 (
 edition text PRIMARY KEY CHECK (edition ~ '^[0-9a-f]{64}$'),
 goal text NOT NULL CHECK (goal ~ '^[a-z-]{2,40}$'),
 entry_id uuid NOT NULL,
 revision_id uuid NOT NULL,
 content_hash text NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
 withdrawn_at timestamptz
);
CREATE UNIQUE INDEX one_live_grammar_edition ON private.grammar_editions_v1(goal)
 WHERE withdrawn_at IS NULL;
ALTER TABLE private.grammar_editions_v1 ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON private.grammar_editions_v1 FROM PUBLIC, anon, authenticated;

-- Only an irreversible withdrawal is permitted. Corrections require a new edition.
CREATE FUNCTION private.guard_grammar_edition_v1()
RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
 IF TG_OP='UPDATE' AND OLD.withdrawn_at IS NULL AND NEW.withdrawn_at IS NOT NULL
    AND (to_jsonb(NEW)-'withdrawn_at')=(to_jsonb(OLD)-'withdrawn_at') THEN
   RETURN NEW;
 END IF;
 RAISE EXCEPTION 'Immutable grammar edition' USING ERRCODE='23514';
END;
$$;
CREATE TRIGGER guard_grammar_edition BEFORE UPDATE OR DELETE ON private.grammar_editions_v1
 FOR EACH ROW EXECUTE FUNCTION private.guard_grammar_edition_v1();

INSERT INTO private.grammar_editions_v1(edition,goal,entry_id,revision_id,content_hash) VALUES
('89b3ea3e26c3063d48e58d19fcc1b5a9895c1219ae12704455861a5d76b7911c','be','ecfd8329-d8cf-44c4-9255-8e4ae3fe616a','5ddd8cf4-8cfc-4c14-958c-d2ce8a39acdb','d7b24ca221abe8f35db195d321e5f371bd0e30ccc0971cd64ce4d3d876bc5a63'),
('05e13965fb04289319d5843b409c6d6cd75d6160857273ffa324678eed29fe40','possession','983de501-29f5-4e07-a705-f896039f9500','8d552087-ee2f-41f8-a67b-48dac01729fa','2cf66794fc6cbc84bbf213e997e5061a6c7ce913f15178e1cadc14ebc84e754d'),
('67970fced7f31be386f0541c142ee723ef38e7ad6e56f89123b6dc0a7e38c196','agreement','f07455cf-0fc2-41bb-bcb5-1d44a8d0f341','a35c400f-3a59-44b7-9867-97a27eb405d0','c4dea320861a8136c08c5784f3c9585891482b655b386629114bc84f9e752883'),
('982a2d2d544fe82fbacb2fed322427e4228c4e350a2ce8db1231d4412c0b90f2','cat-article','24eb06fa-37d6-44f7-aeeb-04dc7bc43bf2','7876bbca-19a8-52bb-973f-39a61b3dd1bf','bb3a01a05a0eb32eb4d763875462f8d8289c4198817a4f55ea76d5fd398fbc80'),
('887acea890fe8fede0a71b9792ff0a2156e2225a88a3f92369efd8baf3c13f79','article','5beae263-202f-4e0f-a82e-bcbb065a90a1','7f6bfb0e-5ec5-4227-8e60-a362c9d84988','7cd14fd0f671786e9c41dddfd3c0ef56789da64fd360f4d1590159c2b66f4f60'),
('6cdd9308fdfce4f8997c903e80551a8c3baaea690ee0227f172f5ba8cf18a4e1','spelling','c4000e31-0189-4ecd-940c-2514f9aa8ab0','96432850-e911-42da-8da2-5bfb3d4b4494','5a063c91c13e70069a5c75131e1c6df38f26e5dd419807c9ffe833f7ae4057c6'),
('3ab1960ad7aeecfd902e74185d4f4571d5edca0acb58b42b49fc31c010e4e918','listen','de952d5e-33f0-4043-a309-885ee4616a30','d13417bc-a7fb-46b1-b9c3-157d985bc49a','5c8c25c6df2ad285cc7a86fb9aae5975b20dd1376199b60b6816bdae36ec9df2'),
('958e19f19e410258587f53f05b030309462d9761052e3bc8abdd9f772667cb46','familiar','b6f8cb4e-ab19-4a44-aaee-7e4983b782d3','5c1f1966-fb3d-457b-b82d-958ad20f079c','5113d039f3cc65fbc65642c330aa14c31843ee02a0d0dd90924bf8e7c622d98b'),
('9b3e3c6f566353ec362ef85fccabd13973d45b0bdf9be46760eb6fb5e46bbef7','children','d34bf7fa-9d08-4c23-973a-2f7cc312dfd5','b4cc7185-e59c-42cc-949f-73857f53be45','97a97dc42909601a6dfc1aa64c9eeb0497d161d8d6932f4bc964d856333cb80b'),
('3414e195a4bc0b0444bf84f4f4de8401b9378e5c904629ecec148c5d0dd1588c','ending','318e34fb-c550-4f83-a329-9236c3679201','863c77e1-fa07-48a5-80e9-d425a6f6c1bf','21d2fbe674b66dfe44a7bf7f9ead5de08dc70382027621d52bc2cc15f3d22498'),
('47e7eef93111a0ad25e3dc2d24d46d5420cc0f080e10455c9d8ff829fce6aff5','fronting','f07455cf-0fc2-41bb-bcb5-1d44a8d0f341','a35c400f-3a59-44b7-9867-97a27eb405d0','c4dea320861a8136c08c5784f3c9585891482b655b386629114bc84f9e752883'),
('3d8acae9cd6b23affc2f80957e7b12ee1719f3c551dc2a2be4792152d66d7620','ask','8638fc8e-fb07-46ec-af0f-54d062aaa1c0','b484d775-badb-4065-aa15-8ab1672a5ae2','91d29025e577f23d247059274cecc26c6fbf5936e5bbc6726b690e6d8f663e38'),
('e9aac91f59304b60bc3151fcd0c88219effce34a448be86c97519631e4ab069c','absence','ff7ee5de-1725-40c9-a2a1-1db54764fcdc','032255ae-8336-4857-a5e8-5a770aab2009','56269a07e66d29055f7c35e4222576f3084ad150add661ec8c233fb4ef20d24c'),
('bc299499bc654ae0bbafe3f647b91ec6fd3b4ff5873196aaaa3419475e1fe03a','ability','5c7d74b3-4556-421b-badd-ae9e64757002','52e03b2e-eafe-429a-abd6-62f75e7f3bd3','1cbb2065eafa057abb7a6eed62f6f44c64c67daf75355eb5c225231bb9fa2fd4'),
('5f5abc53da8045f03e694b6f76a0f07b0aff099a7c432366c033438d623b3811','telephone','e8b732c2-2614-4ba6-a35a-6c699bb08a39','d3e2bcb5-96a5-5c4f-9ce6-85f3df6ea1e2','eedc3d7d0a21833e1553df7b4e81621b7923195e60403aaabb77a97902778fb7'),
('45c39f0f3bbd315c718a2a9acbeeddf361d0310da92300e802b2ae1f07151fec','feeling','15df7e4c-f02a-4d53-bc79-5beed390a28a','62321844-dc7f-4caa-9cb9-c218d519e610','ded8ec8976f5a139ac1c6abb08c59073b3170411c165e7f394c172352a283f35'),
('ddff4e345f7b579222674eb3e990f5a164ee81c0a56a4a3483e3d6c2d36c0425','read-past','8638fc8e-fb07-46ec-af0f-54d062aaa1c0','b484d775-badb-4065-aa15-8ab1672a5ae2','91d29025e577f23d247059274cecc26c6fbf5936e5bbc6726b690e6d8f663e38'),
('bd9bf099aab87fd03e23e626041fcd1565ec94595773e1ea1f9ecb1257dda0af','motion','6faa4327-1a12-45c7-8f72-390709ee6914','88c001a2-9efd-4a44-bca9-e3b32855426a','7edb99ea5df56e820e143e7851d35db0a830e4f953308416c1a8b8e3cf1473d2'),
('4a7a2de5eda613e3269da5f1801cd1d8cacfa159601004e25972083bb9b8bb31','before','c4000e31-0189-4ecd-940c-2514f9aa8ab0','96432850-e911-42da-8da2-5bfb3d4b4494','5a063c91c13e70069a5c75131e1c6df38f26e5dd419807c9ffe833f7ae4057c6'),
('a4e8f17d2d7f891b0bcf09c47e625412ac54ec2c755337863072006964e15530','promise','f07455cf-0fc2-41bb-bcb5-1d44a8d0f341','a35c400f-3a59-44b7-9867-97a27eb405d0','c4dea320861a8136c08c5784f3c9585891482b655b386629114bc84f9e752883'),
('a5055616a4b635e4b74abaeeb949acb5452184834626ba7f9dd562c6ffb00780','reason','11651d08-7790-4d8a-9d94-027b628a8013','bd442ee6-5934-4cc6-8b04-b1e71d3be2fc','63b83e7516a89aa6bb89aba054a0e6248ca532afdb290fb0e75fed3678053474'),
('7d341f9283d405f52d3e66aa1822229af68c3bd859778ea1910977f8158e11d9','would','7c052bae-f428-48d2-8893-40b41443ecc6','fb59cb8c-9d15-4e9f-bc6b-bc074adcb3d1','50eb28e63a85649fcf676793d833d1a01b431de7119a6e974ec8d3036ba8cad9'),
('c37abf08b20f1a1b0e2386d9832047eaa96c050d063917e75502508827ac726c','passive','c4000e31-0189-4ecd-940c-2514f9aa8ab0','96432850-e911-42da-8da2-5bfb3d4b4494','5a063c91c13e70069a5c75131e1c6df38f26e5dd419807c9ffe833f7ae4057c6'),
('bb4fba995646162774966bff0b695e3f3ec53f5fd0792adedc01e0b594117c4b','count','5beae263-202f-4e0f-a82e-bcbb065a90a1','7f6bfb0e-5ec5-4227-8e60-a362c9d84988','7cd14fd0f671786e9c41dddfd3c0ef56789da64fd360f4d1590159c2b66f4f60');

-- Send the same compact manifest to everyone. No per-card queries.
CREATE FUNCTION public.grammar_catalog_v1()
RETURNS text[] LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
 SELECT coalesce(array_agg(g.edition ORDER BY g.goal), ARRAY[]::text[])
 FROM private.grammar_editions_v1 g
 JOIN public.dictionary_entries d ON d.entry_id=g.entry_id
 JOIN public.dictionary_entry_heads h ON h.entry_id=g.entry_id AND h.revision_id=g.revision_id
 JOIN public.dictionary_revisions r ON r.entry_id=g.entry_id AND r.revision_id=g.revision_id
 WHERE g.withdrawn_at IS NULL AND d.language_code='nl' AND d.state='published'
   AND r.review_status='published' AND r.content_sha256=g.content_hash
   AND auth.uid() IS NOT NULL
   AND coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')<>'true'
$$;
REVOKE ALL ON FUNCTION public.grammar_catalog_v1() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.grammar_catalog_v1() TO authenticated;

-- Old clients omit both columns. Offline attempts retain the edition that was
-- actually shown even if it is now withdrawn. No write to cards or review history.
ALTER TABLE private.mini_attempts_v1
 ADD COLUMN edition text REFERENCES private.grammar_editions_v1(edition),
 ADD COLUMN phase text CHECK (phase IN ('lesson','independent','transfer')),
 ADD CONSTRAINT grammar_pair CHECK ((edition IS NULL) = (phase IS NULL));

CREATE OR REPLACE FUNCTION public.sync_mini_lessons_v1(p_user_id uuid, p_events jsonb)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
 actor uuid := auth.uid();
 e jsonb;
BEGIN
 IF actor IS NULL OR actor IS DISTINCT FROM p_user_id OR
   coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'is_anonymous','false')='true' THEN
   RAISE EXCEPTION 'Invalid practice owner' USING ERRCODE='42501';
 END IF;
 IF jsonb_typeof(p_events) IS DISTINCT FROM 'array' OR octet_length(p_events::text)>32000 OR jsonb_array_length(p_events)>100 THEN
   RAISE EXCEPTION 'Invalid practice batch' USING ERRCODE='23514';
 END IF;
 FOR e IN SELECT value FROM jsonb_array_elements(p_events) LOOP
   IF jsonb_typeof(e)<>'object'
      OR (e ? 'edition') IS DISTINCT FROM (e ? 'phase')
      OR (e ? 'edition' AND (jsonb_typeof(e->'edition') <> 'string' OR jsonb_typeof(e->'phase') <> 'string')) OR e-ARRAY['id','session','day','version','step','kind','attempt','help','matched','result','platform','edition','phase']<>'{}'::jsonb
      OR e->>'day' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' OR (e->>'day')::date NOT BETWEEN date '2026-01-01' AND current_date+1 THEN
     RAISE EXCEPTION 'Invalid practice event' USING ERRCODE='23514';
   END IF;
   INSERT INTO private.mini_attempts_v1(owner_id,id,session_id,version,step,kind,attempt,help,matched,result,platform,day,edition,phase)
    VALUES(actor,(e->>'id')::uuid,(e->>'session')::uuid,(e->>'version')::smallint,(e->>'step')::smallint,e->>'kind',
      (e->>'attempt')::smallint,(e->>'help')::smallint,(e->>'matched')::smallint,e->>'result',e->>'platform',(e->>'day')::date,e->>'edition',e->>'phase')
    ON CONFLICT(owner_id,id) DO NOTHING;
 END LOOP;
 RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.sync_mini_lessons_v1(uuid,jsonb) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sync_mini_lessons_v1(uuid,jsonb) TO authenticated;
NOTIFY pgrst,'reload schema';
COMMIT;
