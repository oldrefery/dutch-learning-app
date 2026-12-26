-- Only published starter material and fixed curriculum candidates.
WITH heads AS (
  SELECT h.entry_id,h.revision_id,r.content AS c
  FROM public.dictionary_entry_heads h
  JOIN public.dictionary_entries d USING(entry_id)
  JOIN public.dictionary_revisions r USING(entry_id,revision_id)
  WHERE d.state='published' AND d.language_code='nl' AND r.review_status='published'
), starter AS (
  SELECT DISTINCT m.entry_id,m.revision_id
  FROM public.official_content_packs p
  JOIN public.official_content_pack_versions v ON v.pack_id=p.pack_id AND v.version=p.current_version
  JOIN private.official_dictionary_mappings m ON m.pack_id=v.pack_id AND m.version=v.version
  WHERE p.pack_id='dutch-a1-01' AND p.published_at IS NOT NULL AND v.review_status='published'
    AND v.manifest#>>'{content_review,status}'='approved'
), sources AS (
  SELECT 'pack' AS source,s.entry_id,s.revision_id,r.content AS c FROM starter s
  JOIN public.dictionary_revisions r USING(entry_id,revision_id)
  WHERE r.review_status='published'
  UNION ALL
  SELECT 'shared',h.* FROM heads h WHERE c->>'dutch_lemma' IN ('aanbellen', 'aanbieden', 'aankomen', 'aantikken', 'achternaam', 'adres', 'adressen', 'bedrag', 'bellen', 'beslissen', 'blijven', 'bos', 'dank je wel', 'denken', 'dienblad', 'doorgaan', 'dorp', 'dorstig', 'dromen', 'een kop koffie', 'eerste', 'felgeel', 'gaan', 'geld', 'geldautomaat', 'goed', 'graag gedaan', 'groot', 'hebben', 'helpen', 'het zwarte schaap', 'hond', 'houden', 'huis', 'inloggen', 'kamer', 'kennen', 'kerstman', 'kind', 'klein', 'klok', 'komen', 'kopen', 'kwaad', 'leeftijd', 'leuk', 'lezen', 'luisteren', 'maand', 'maken', 'meegaan', 'meenemen', 'naam', 'ondergoed', 'ontvangen', 'op tijd', 'op zijn tandvlees lopen', 'opbellen', 'opeten', 'opstaan', 'paperclip', 'postbode', 'rekenen', 'ruiken', 'schrijven', 'speelplaats', 'spiegelei', 'stad', 'stijgen', 'tevreden', 'tot ziens', 'trein', 'veel succes', 'vergeten', 'verhaal', 'verhuizen', 'voorletters', 'voornaam', 'vragen', 'wachten', 'werken', 'weten', 'willen', 'wolk', 'wonen', 'zich aankleden', 'zich bezighouden', 'zich kenmerken', 'zich ontfermen', 'zich ontfermen over', 'zich scheren', 'zich vergissen', 'zich voelen', 'zich voorbereiden', 'zien', 'zijn', 'zwaaien')
)
SELECT source, entry_id, revision_id,c->>'dutch_lemma' AS dutch_lemma,c->>'part_of_speech' AS part_of_speech,
 c->>'article' article,c->>'plural' plural,c->>'preposition' preposition,
 c->'is_reflexive' is_reflexive,c->'is_separable' is_separable,c->'is_expression' is_expression,
 c->'translations' translations,
 CASE WHEN source='pack' THEN (SELECT jsonb_agg(e->>'nl') FROM jsonb_array_elements(
   CASE WHEN jsonb_typeof(c->'examples')='array' THEN c->'examples' ELSE '[]' END) AS e) END AS examples
FROM sources ORDER BY source,entry_id;
