-- Stage 5.0. One read-only snapshot. Only counts and fixed group names leave SQL.
-- Sources overlap. Keep the published head, pack pin and active card distinct.
WITH published AS MATERIALIZED (
  SELECT r.entry_id, r.content AS c, coalesce(a.cefr_level::text,'?') AS level
  FROM public.dictionary_entry_heads h
  JOIN public.dictionary_entries d USING(entry_id)
  JOIN public.dictionary_revisions r USING(entry_id,revision_id)
  LEFT JOIN public.dictionary_cefr_heads ch
    ON ch.entry_id=r.entry_id AND ch.input_sha256=r.cefr_input_sha256
  LEFT JOIN public.dictionary_cefr_assessments a
    ON a.assessment_id=ch.assessment_id AND a.entry_id=ch.entry_id
      AND a.input_sha256=ch.input_sha256 AND a.status IN ('estimated','reviewed')
  WHERE d.state='published' AND d.language_code='nl' AND r.review_status='published'
), packs AS MATERIALIZED (
  SELECT m.pack_id, m.pack_entry_id, r.content AS c
  FROM public.official_content_packs p
  JOIN public.official_content_pack_versions v ON v.pack_id=p.pack_id AND v.version=p.current_version
  JOIN private.official_dictionary_mappings m ON m.pack_id=v.pack_id AND m.version=v.version
  JOIN public.dictionary_revisions r ON r.entry_id=m.entry_id AND r.revision_id=m.revision_id
  WHERE p.published_at IS NOT NULL AND v.review_status='published'
    AND v.manifest#>>'{content_review,status}'='approved' AND r.review_status='published'
), live AS MATERIALIZED (
  -- Match the examples/grammar projection of resolve_word_effective_content.
  -- Following ignores overrides. A legacy remove is explicit JSON null.
  SELECT CASE WHEN w.dictionary_content_mode='follow' THEN r.content
    ELSE coalesce(r.content,s.fallback_content,jsonb_build_object(
      'dutch_lemma',w.dutch_lemma,'article',w.article,'part_of_speech',w.part_of_speech,
      'examples',w.examples,'translations',w.translations,'conjugation',w.conjugation,
      'plural',w.plural,'is_separable',w.is_separable,'is_reflexive',w.is_reflexive,
      'is_irregular',w.is_irregular,'preposition',w.preposition,'usage_notes',w.usage_notes
    )) || coalesce((SELECT jsonb_object_agg(k,CASE WHEN v->>'op'='remove'
      THEN 'null'::jsonb ELSE v->'value' END)
      FROM jsonb_each(s.overrides) ov(k,v)
      WHERE k IN ('dutch_lemma','article','part_of_speech','examples','translations','conjugation',
                  'plural','is_separable','is_reflexive','is_irregular','preposition','usage_notes')
    ),'{}'::jsonb) END AS c
  FROM public.words w
  LEFT JOIN public.word_content_state s USING(word_id,user_id)
  LEFT JOIN public.dictionary_entry_heads h ON h.entry_id=w.dictionary_entry_id
  LEFT JOIN public.dictionary_revisions r ON r.entry_id=w.dictionary_entry_id
    AND r.revision_id=CASE WHEN w.dictionary_content_mode='follow' THEN h.revision_id ELSE w.dictionary_revision_id END
    AND (r.review_status='published' OR (r.review_status='retired' AND w.dictionary_content_mode='legacy'))
  WHERE w.deleted_at IS NULL
), sources AS (
  SELECT 'published' AS src,c FROM published
  UNION ALL SELECT 'level-'||level,c FROM published
  UNION ALL SELECT 'packs',c FROM packs
  UNION ALL SELECT 'pack-a1-01',c FROM packs WHERE pack_id='dutch-a1-01'
  UNION ALL SELECT 'first-'||(c->>'dutch_lemma'),c FROM packs
    WHERE pack_id='dutch-a1-01' AND c->>'part_of_speech'='noun'
    AND (c->>'article',c->>'dutch_lemma') IN (('de','kat'),('de','klok'),('het','bos'))
  UNION ALL SELECT 'live',c FROM live
), cards AS MATERIALIZED (
  SELECT row_number() OVER () AS n,src,c,c->>'part_of_speech' AS pos,
    nullif(btrim(c#>>'{translations,ru,0}'),'') IS NOT NULL AS ru,
    nullif(btrim(c#>>'{conjugation,present}'),'') IS NOT NULL AS present,
    nullif(btrim(c#>>'{conjugation,simple_past}'),'') IS NOT NULL AS past,
    nullif(btrim(c#>>'{conjugation,simple_past_plural}'),'') IS NOT NULL AS plur,
    nullif(btrim(c#>>'{conjugation,past_participle}'),'') IS NOT NULL AS participle
  FROM sources
), examples AS MATERIALIZED (
  SELECT n,src,ordinality,
    lower(regexp_replace(btrim(e->>'nl'),'[[:space:]]+',' ','g')) AS nl,
    nullif(btrim(e->>'ru'),'') IS NOT NULL AS translated
  FROM cards CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(c->'examples')='array' THEN c->'examples' ELSE '[]' END
  ) WITH ORDINALITY t(e,ordinality)
  WHERE nullif(btrim(e->>'nl'),'') IS NOT NULL
), marked AS MATERIALIZED (
  SELECT *,
    -- Narrow queue for manual screening, NEVER an admission rule or a tense tag.
    nl ~ '^(ik|jij|je|hij|zij|ze|wij|we|u|jullie) (ben|bent|is|zijn|heb|hebt|heeft|hebben|lees|leest|lezen|drink|drinkt|drinken|eet|eten|wacht|wachten|luister|luistert|luisteren|zie|ziet|zien|woon|woont|wonen|werk|werkt|werken|ga|gaat|gaan|loop|loopt|lopen|koop|koopt|kopen|schrijf|schrijft|schrijven|speel|speelt|spelen|leer|leert|leren|kook|kookt|koken|denk|denkt|denken|houd|houdt|houden|kom|komt|komen|slaap|slaapt|slapen)( [[:alpha:]]+){1,5}[.]?$'
      AND nl !~ '\m(ge[[:alpha:]]{3,}|morgen|gisteren|niet|geen|zich|omdat|dat|als|maar|en|toen|want|terwijl|hoewel|zal|zou)\M'
      AS short_candidate,
    nl ~ '\m(was|waren|had|hadden|ging|gingen|kwam|kwamen|moest|moesten|wilde|wilden|kon|konden|zat|zaten|liep|liepen|deed|deden|werd|werden|gisteren|omdat|hoewel|terwijl|toen|zou|zouden)\M'
      AS inspect
  FROM examples
), per_card AS (
  SELECT n,count(DISTINCT nl) AS variants,
    count(DISTINCT nl) FILTER(WHERE translated) AS bilingual,
    count(DISTINCT nl) FILTER(WHERE translated AND short_candidate) AS candidates
  FROM marked GROUP BY n
), content_totals AS (
  SELECT src,count(*) AS cards,count(*) FILTER(WHERE c IS NULL) AS unresolved,
    count(*) FILTER(WHERE NOT ru) AS missing_ru_gloss,
    count(*) FILTER(WHERE variants IS NULL) AS no_nl,
    count(*) FILTER(WHERE coalesce(bilingual,0)=0) AS no_ru_pair,
    count(*) FILTER(WHERE bilingual=1) AS one_pair,
    count(*) FILTER(WHERE bilingual>=2) AS two_plus,
    count(*) FILTER(WHERE bilingual>=3) AS three_plus,
    count(*) FILTER(WHERE candidates>=1) AS short_one_plus,
    count(*) FILTER(WHERE candidates>=2) AS short_two_plus,
    count(*) FILTER(WHERE pos='noun') AS nouns,
    count(*) FILTER(WHERE pos='noun' AND c->>'article' IN ('de','het')) AS with_article,
    count(*) FILTER(WHERE pos='noun' AND nullif(btrim(c->>'plural'),'') IS NOT NULL) AS with_plural,
    count(*) FILTER(WHERE pos='adjective') AS adjectives,
    count(*) FILTER(WHERE pos='verb') AS verbs,
    count(*) FILTER(WHERE pos='verb' AND present) AS ik,
    count(*) FILTER(WHERE pos='verb' AND past) AS past_sg,
    count(*) FILTER(WHERE pos='verb' AND plur) AS past_pl,
    count(*) FILTER(WHERE pos='verb' AND participle) AS participle,
    count(*) FILTER(WHERE pos='verb' AND present AND past AND plur AND participle) AS four_forms,
    count(*) FILTER(WHERE pos='verb' AND c->>'is_reflexive'='true') AS reflexive,
    count(*) FILTER(WHERE pos='verb' AND c->>'is_separable'='true') AS separable,
    count(*) FILTER(WHERE pos='verb' AND c->>'is_irregular'='true') AS irregular,
    count(*) FILTER(WHERE nullif(btrim(c->>'preposition'),'') IS NOT NULL) AS prep,
    count(*) FILTER(WHERE jsonb_typeof(c#>'{usage_notes,contrasts,0}')='object') AS contrasts
  FROM cards LEFT JOIN per_card USING(n) GROUP BY src
), example_totals AS (
  SELECT src,count(*) AS nl,count(DISTINCT nl) AS distinct_nl,
    count(*) FILTER(WHERE NOT translated) AS missing_ru,
    count(DISTINCT nl) FILTER(WHERE translated) AS distinct_paired_nl,
    count(*) FILTER(WHERE translated AND short_candidate) AS short_rows,
    count(DISTINCT nl) FILTER(WHERE translated AND short_candidate) AS unique_short,
    count(*) FILTER(WHERE inspect) AS inspect_rows,
    count(*) FILTER(WHERE inspect AND ordinality=1) AS inspect_first
  FROM marked GROUP BY src
)
SELECT * FROM content_totals LEFT JOIN example_totals USING(src) ORDER BY src;
