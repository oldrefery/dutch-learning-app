-- Private QA input. No student, history, release mutation or transfer join.
SELECT e.edition,e.goal,e.language,e.target,e.step,e.scope_version,
 e.entry_id,e.revision_id,e.content_hash,e.scenes,
 jsonb_build_object('lemma',r.content->>'dutch_lemma',
   'ru',r.content#>>'{translations,ru,0}','en',r.content#>>'{translations,en,0}') AS pin
FROM private.graded_editions_v2 e
JOIN private.graded_status_v2 s ON s.edition=e.edition
JOIN private.graded_checks_v2 c ON c.edition=e.edition
JOIN public.dictionary_entry_heads h ON h.entry_id=e.entry_id AND h.revision_id=e.revision_id
JOIN public.dictionary_revisions r ON r.entry_id=e.entry_id AND r.revision_id=e.revision_id
WHERE s.state='ready' AND c.accepted AND r.review_status='published'
  AND r.content_sha256=e.content_hash
ORDER BY e.language,e.goal;
