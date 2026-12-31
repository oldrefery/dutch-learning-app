BEGIN;
-- Same closed classes as knownHelpers. A course label or the open mode alone
-- never establishes independent knowledge of a function word for D7.
CREATE FUNCTION private.graded_support_v1(skills jsonb) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path='' AS $$
 SELECT ARRAY(SELECT unnest(string_to_array(words,' ')) FROM (VALUES
   ('articles','de het een'),
   ('present','ik jij je u hij zij ze we wij jullie ben bent is zijn heb hebt heeft hebben mij me jou hem haar ons hun mijn jouw uw onze dit dat deze die en of'),
   ('prepositions','aan achter bij boven door in met naar naast om onder op over te tot uit van voor zonder na'),
   ('negative','niet geen niets'),
   ('reflexive','zich'),
   ('subordinate','omdat'),
   ('temporal','toen terwijl'),
   ('erPrep','er erop'),
   ('comparison','dan')
 ) AS groups(skill,words) WHERE skills->>skill='2')
$$;
REVOKE ALL ON FUNCTION private.graded_support_v1(jsonb) FROM PUBLIC,anon,authenticated,service_role;

CREATE OR REPLACE FUNCTION private.graded_admit_v1(actor uuid,lang text,skill text,s jsonb)
 RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
 WITH scope AS (
 SELECT coalesce(l.profile,'{"mode":"guided","language":"ru","topics":{"present":2,"articles":2,"spelling":2,"prepositions":2}}'::jsonb) p,
   l.course c FROM (SELECT 1) x LEFT JOIN private.learning_scopes l ON l.owner_id=actor
 )
 SELECT lang=p->>'language' AND s->>'format'='word' AND
  (p->>'mode'='open' OR NOT EXISTS (
   SELECT FROM (SELECT jsonb_array_elements_text(s->'requires') k UNION SELECT skill UNION SELECT 'spelling') keys
    WHERE coalesce(p->'topics'->>k,c->'skills'->>k,'0')<>'2'))
 AND NOT EXISTS (
    SELECT FROM jsonb_array_elements_text(s->'helpers') h
    WHERE lower(trim(h)) <> ALL(private.graded_support_v1(
       coalesce(c->'skills','{}'::jsonb) || (p->'topics')))
      AND NOT EXISTS (
       SELECT FROM public.words w CROSS JOIN LATERAL unnest(ARRAY[w.dutch_lemma,w.plural,
        w.conjugation->>'present',w.conjugation->>'simple_past',w.conjugation->>'simple_past_plural',
        w.conjugation->>'past_participle']) form
       WHERE w.user_id=actor AND w.deleted_at IS NULL AND w.repetition_count>0
         AND lower(trim(form))=lower(trim(h))))
 FROM scope
$$;

COMMIT;
