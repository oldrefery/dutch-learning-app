-- Count all ordinary and transfer answers without exporting sentences.
WITH lines AS (
 SELECT s->>'role' AS role,s->>'prompt' AS prompt,a
 FROM private.graded_editions_v2 e JOIN private.graded_reserves_v2 r USING(reserve_id)
 JOIN private.graded_status_v2 t USING(edition)
 CROSS JOIN LATERAL jsonb_array_elements(e.scenes||r.scenes) s
 CROSS JOIN LATERAL jsonb_array_elements(s->'answers') a
 WHERE e.language='ru' AND t.state='ready'
), complete AS (
 SELECT role,lower(regexp_replace(
   regexp_replace(regexp_replace(prompt,'___',a->>0),'___',coalesce(a->>1,'')),
    '[[:space:][:punct:]]','','g')) phrase
 FROM lines
), dictionary AS MATERIALIZED(
 SELECT DISTINCT lower(regexp_replace(ex->>'nl','[[:space:][:punct:]]','','g')) phrase
 FROM public.dictionary_entry_heads h JOIN public.dictionary_entries d USING(entry_id)
 JOIN public.dictionary_revisions r USING(entry_id,revision_id)
 CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.content->'examples')='array'
   THEN r.content->'examples' ELSE '[]' END) ex
 WHERE d.state='published' AND d.language_code='nl' AND r.review_status='published' AND ex->>'nl' IS NOT NULL
)
SELECT (SELECT count(*) FROM dictionary) compared,count(*) candidates,
 count(DISTINCT complete.phrase) AS unique_forms,count(dictionary.phrase) AS collisions,
 count(dictionary.phrase) FILTER (WHERE role='transfer') AS transfer_collisions
FROM complete LEFT JOIN dictionary USING(phrase);
