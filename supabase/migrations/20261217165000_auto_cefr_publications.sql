-- Only the rolling batch worker can assess validated publications. Keep
-- editorial queues, source approvals and restricted runs unchanged.
BEGIN;
SET LOCAL lock_timeout='3s';

CREATE FUNCTION private.cefr_published_meaning(c jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE STRICT SET search_path='' AS $$
  -- Preserve every gloss. Normalize typography only in the projection.
  -- Never send original input, examples, notes or media for automated sources.
  SELECT private.cefr_recheck_projection(jsonb_set(c,'{translations}',
    replace(replace(replace((c->'translations')::text,'—','-'),'…',' '),'...',' ')::jsonb));
$$;

CREATE FUNCTION private.cefr_batch_revision_eligible(rev uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT private.dictionary_cefr_revision_eligible_v1(rev) OR EXISTS (
    SELECT FROM public.dictionary_revisions r
    JOIN public.dictionary_entries e USING(entry_id)
    JOIN private.dictionary_sources s USING(source_id)
    WHERE r.revision_id=rev AND e.language_code='nl' AND e.state='published'
      AND r.review_status='published' AND r.schema_version=1
      AND s.source_kind='provider' AND s.review_state='machine_validated'
      AND octet_length(r.content::text)<=8192
      AND private.valid_dictionary_analysis_content(r.content)
      AND private.dictionary_canonical_sha256(r.content)=r.content_sha256
      AND private.dictionary_cefr_content_sha256(r.content)=r.cefr_input_sha256
      AND private.cefr_published_meaning(r.content) IS NOT NULL
      AND (
        EXISTS (SELECT FROM private.dictionary_cache_publications p
          WHERE (p.entry_id,p.revision_id,p.source_id,p.content_hash)=
            (r.entry_id,r.revision_id,r.source_id,r.content_sha256))
        OR EXISTS (SELECT FROM private.dictionary_analysis_publications p
          JOIN private.dictionary_analysis_validations v USING(validation_id)
          WHERE (p.entry_id,p.revision_id,p.source_id,p.validation_id)=
            (r.entry_id,r.revision_id,r.source_id,s.automated_validation_id)
          AND v.outcome='accepted' AND v.content=r.content
          AND v.content_sha256=r.content_sha256 AND v.cefr_input_sha256=r.cefr_input_sha256)
        OR EXISTS (SELECT FROM private.dictionary_creation_publications p
          JOIN private.dictionary_creation_validations v USING(validation_id)
          WHERE (p.entry_id,p.revision_id,p.source_id,p.validation_id)=
            (r.entry_id,r.revision_id,r.source_id,s.creation_validation_id)
          AND v.proof->>'outcome'='accepted' AND v.proof->'content'=r.content
          AND v.proof->>'content_sha256'=r.content_sha256
          AND v.proof->>'cefr_input_sha256'=r.cefr_input_sha256)
      )
  );
$$;

REVOKE ALL ON FUNCTION private.cefr_published_meaning(jsonb),
  private.cefr_batch_revision_eligible(uuid) FROM PUBLIC,anon,authenticated,service_role;

-- Apply narrow edits to the installed routines, checking each anchor once.
-- Fail closed if a subsequent migration has changed the surrounding contract.
DO $migration$
DECLARE
  reserve text:=pg_get_functiondef('public.next_dictionary_cefr_batch_v1()'::regprocedure);
  finish text:=pg_get_functiondef('private.finish_dictionary_cefr_batch_v1(uuid,jsonb)'::regprocedure);
  cards text:=pg_get_functiondef('private.reserve_card_cefr_first_v1(uuid,text,integer)'::regprocedure);
  edit record;
BEGIN
  FOR edit IN SELECT * FROM (VALUES
    ('src.review_state = ''approved''
        AND src.approved_content_sha256 = r.content_sha256)',
     '((src.review_state = ''approved'' AND src.approved_content_sha256 = r.content_sha256)
        OR (src.review_state = ''machine_validated'' AND settings.pilot_entry_ids IS NULL
          AND settings.remaining_batches IS NULL)))'),
    ('private.dictionary_cefr_revision_eligible_v1(revision_id)',
     'private.cefr_batch_revision_eligible(revision_id)'),
    ('''meaning'', jsonb_build_object(',
     '''meaning'', CASE WHEN src.review_state=''machine_validated''
       THEN private.cefr_published_meaning(r.content) ELSE jsonb_build_object('),
    ('''examples'', r.content->''examples'')) ORDER BY i.entry_id)',
     '''examples'', r.content->''examples'') END) ORDER BY i.entry_id)'),
    ('WHERE i.batch_id = new_batch;',
     'JOIN private.dictionary_sources src ON src.source_id=r.source_id
  WHERE i.batch_id = new_batch;')
  ) AS edits(anchor,replacement) LOOP
    IF array_length(string_to_array(reserve,edit.anchor),1) IS DISTINCT FROM 2 THEN
      RAISE EXCEPTION 'Unexpected CEFR reservation function: %',edit.anchor;
    END IF;
    reserve:=replace(reserve,edit.anchor,edit.replacement);
  END LOOP;
  IF array_length(string_to_array(finish,'private.dictionary_cefr_revision_eligible_v1('),1) IS DISTINCT FROM 3
    OR array_length(string_to_array(cards,'payload:=private.cefr_card_meaning_v1(item.content);'),1) IS DISTINCT FROM 2 THEN
    RAISE EXCEPTION 'Unexpected CEFR settlement or card reservation function';
  END IF;
  EXECUTE reserve;
  EXECUTE replace(finish,'private.dictionary_cefr_revision_eligible_v1(','private.cefr_batch_revision_eligible(');
  -- Avoid two requests for identical content in the same reservation.
  -- A private edit still gets its own request. If the public estimate is
  -- inconclusive, the private path remains available on the following tick.
  EXECUTE replace(cards,'payload:=private.cefr_card_meaning_v1(item.content);',
    'CONTINUE WHEN EXISTS (SELECT FROM private.dictionary_cefr_batch_items bi
      JOIN public.dictionary_revisions r USING(entry_id,revision_id)
      WHERE bi.batch_id=batch AND bi.entry_id=item.dictionary_entry_id AND r.content=item.content);
    payload:=private.cefr_card_meaning_v1(item.content);');
END
$migration$;
COMMIT;
