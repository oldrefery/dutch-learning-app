-- Read-only. Count candidates, not errors. Repetition alone does not establish
-- valency. Only show headwords and tokens already in the public dictionary.
WITH inventory AS (
SELECT 'published' AS src, r.content AS c FROM public.dictionary_entry_heads h JOIN public.dictionary_entries d USING(entry_id) JOIN public.dictionary_revisions r USING(entry_id,revision_id) WHERE d.state='published' AND r.review_status='published'

UNION ALL
SELECT 'cache',jsonb_build_object('dutch_lemma',dutch_lemma,'part_of_speech',part_of_speech,'examples',examples,'preposition',preposition) FROM public.word_analysis_cache

UNION ALL
SELECT 'cards',coalesce(r.content,s.fallback_content,jsonb_build_object('dutch_lemma',w.dutch_lemma,'part_of_speech',w.part_of_speech,'examples',w.examples,'preposition',w.preposition,'usage_notes',w.usage_notes,'is_reflexive',w.is_reflexive)) || coalesce((select jsonb_object_agg(k, v->'value') from jsonb_each(s.overrides) ov(k,v)), '{}')
FROM public.words w LEFT JOIN public.word_content_state s USING(word_id)
LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=w.dictionary_entry_id
LEFT JOIN public.dictionary_revisions r ON r.revision_id=CASE WHEN w.dictionary_content_mode='follow' THEN h.revision_id ELSE w.dictionary_revision_id END
WHERE w.deleted_at IS NULL
), words AS (
SELECT src,lower(trim(c->>'dutch_lemma')) lemma,c->>'part_of_speech' pos, nullif(trim(c->>'preposition'),'') prep,CASE WHEN jsonb_typeof(c->'examples')='array' THEN c->'examples' ELSE '[]' END ex FROM inventory), signals AS (
SELECT w.*,p.token,j.n FROM words w CROSS JOIN LATERAL (select count(*) n from jsonb_array_elements(ex) e where btrim(e->>'nl')<>'') j
CROSS JOIN LATERAL (select match[1] token from jsonb_array_elements(ex) with ordinality t(e,i) cross join lateral regexp_matches(lower(e->>'nl'),'\m(aan|achter|bij|binnen|boven|buiten|door|in|langs|met|naar|na|om|onder|op|over|tegen|tot|tussen|uit|van|voor|zonder)\M','g') match group by 1 having count(distinct i)=j.n) p
WHERE prep is null AND j.n>=2 AND NOT (' '||lemma) like '% '||p.token
)
SELECT src, pos,
  CASE WHEN src='published' THEN lemma END AS published_lemma,
  CASE WHEN src='published' THEN token END AS candidate,
  count(*) AS signals
FROM signals
GROUP BY 1,2,3,4 ORDER BY 1,2,3,4;
