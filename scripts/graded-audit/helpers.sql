-- Optimistic vocabulary ceiling. No private learner data. Model a synthetic learner
-- with one review for every pack card, then for every published head, exactly the
-- forms inspected by graded_admit_v1. Isolate lexicon from course prerequisites.
WITH source AS (
 SELECT 'pack' population, m.entry_id,m.revision_id
 FROM public.official_content_packs p
 JOIN public.official_content_pack_versions v ON v.pack_id=p.pack_id AND v.version=p.current_version
 JOIN private.official_dictionary_mappings m ON m.pack_id=v.pack_id AND m.version=v.version
 WHERE p.pack_id='dutch-a1-01' AND p.published_at IS NOT NULL AND v.review_status='published'
   AND v.manifest#>>'{content_review,status}'='approved'
 UNION SELECT 'heads',h.entry_id,h.revision_id FROM public.dictionary_entry_heads h
 JOIN public.dictionary_entries d USING(entry_id) WHERE d.state='published' AND d.language_code='nl'
), words AS MATERIALIZED (
 SELECT population,entry_id,revision_id,r.content AS c FROM source
 JOIN public.dictionary_revisions r USING(entry_id,revision_id) WHERE r.review_status='published'
), forms AS (
 SELECT DISTINCT population,lower(trim(form)) AS h FROM words
 CROSS JOIN LATERAL unnest(ARRAY[c->>'dutch_lemma',c->>'plural',
   c#>>'{conjugation,present}',c#>>'{conjugation,simple_past}',c#>>'{conjugation,simple_past_plural}',
   c#>>'{conjugation,past_participle}']) form WHERE form IS NOT NULL AND trim(form)<>''
), helpers AS (
 SELECT population,e.edition,e.step,e.goal,s->>'role' AS role,h,
   EXISTS(SELECT FROM words w WHERE w.population=p.population AND w.entry_id=e.entry_id
      AND w.revision_id=e.revision_id) pinned
 FROM private.graded_editions_v2 e JOIN private.graded_reserves_v2 r USING(reserve_id)
 JOIN private.graded_status_v2 t USING(edition)
 CROSS JOIN (SELECT DISTINCT population FROM words) p
 CROSS JOIN LATERAL jsonb_array_elements(e.scenes||r.scenes) s
 LEFT JOIN LATERAL jsonb_array_elements_text(s->'helpers') h ON true
 WHERE e.language='ru' AND t.state='ready'
), checked AS (
 SELECT h,population,edition,step,goal,role,pinned,f.h IS NULL AND
 h<>ALL(private.graded_support_v1(CASE WHEN population='pack' THEN
   '{"present":2,"articles":2,"spelling":2,"prepositions":2}'::jsonb
   ELSE '{"present":2,"articles":2,"prepositions":2,"negative":2,"reflexive":2,"subordinate":2,"temporal":2,"erPrep":2,"comparison":2}'::jsonb END)) absent
 FROM helpers LEFT JOIN forms f USING(population,h)
), missing_words AS (
 SELECT population,h,count(DISTINCT edition) AS n
 FROM checked WHERE absent GROUP BY population,h HAVING count(DISTINCT edition)>=5
), slots AS (
 SELECT population,edition,step,goal,role,pinned,count(DISTINCT h) FILTER(WHERE absent) missing
 FROM checked
 GROUP BY population,edition,step,goal,role,pinned
), goals AS (
 SELECT population,step,goal,pinned,
 min(missing) FILTER(WHERE role<>'transfer') ordinary,
 max(missing) FILTER(WHERE role='transfer') reserve,max(missing) worst
 FROM slots GROUP BY population,step,goal,pinned HAVING count(*)=3
)
SELECT population,count(*) goals,count(*) FILTER(WHERE pinned) pinned,
 count(*) FILTER(WHERE ordinary<=1) guided,
 count(*) FILTER(WHERE ordinary<=1 AND pinned) guided_pinned,
 count(*) FILTER(WHERE ordinary=0) possible_baseline,
 count(*) FILTER(WHERE ordinary=0 AND reserve=0) possible_pair,
 count(*) FILTER(WHERE worst=0) full_path,
 count(*) FILTER(WHERE step='A1.1' AND ordinary=0 AND reserve=0) starter_pair,
 (SELECT count(*) FROM forms f WHERE f.population=g.population) form_count,
 (SELECT jsonb_object_agg(h,n) FROM missing_words m WHERE m.population=g.population) frequent_missing,
 (SELECT jsonb_agg(f.h ORDER BY f.h) FROM forms f WHERE f.population=g.population AND (g.population='pack' OR EXISTS(SELECT FROM helpers x WHERE x.population=g.population AND x.h=f.h))) forms
FROM goals g GROUP BY population;
