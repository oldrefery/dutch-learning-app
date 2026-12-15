// Offline derivative of NT2Lex-CGN-v01, Tack et al. (2018), CC BY-NC-SA 4.0.
// Only weak reading-band hints for the private, non-commercial teaching run.
// Never print headwords, raw counts, sentences, or a copy of the lexicon.
import { createHash } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { loadCorpus, lookup } from './frequency/rule.mjs'

export function weakBand(signal) {
  if (signal.status !== 'supported') return null
  const rows = signal.evidence
  const peak = Math.max(...rows.map(row => row.rate))
  if (peak <= 0 || rows.reduce((n, row) => n + row.count, 0) < 5) return null
  // Prefer earlier evidence when rates overlap. Never infer C1 or C2 from rarity.
  const row = rows.find(row => row.count >= 2 && row.rate >= peak * 0.6)
  if (
    !row ||
    (row.level.startsWith('B') && rows.slice(0, 2).some(r => r.count))
  )
    return null
  return row.level
}

export function hints(index) {
  const values = []
  for (const lemma of index.keys()) {
    if (!/^\p{L}+$/u.test(lemma)) continue
    for (const pos of ['noun', 'verb', 'adjective', 'adverb']) {
      const band = weakBand(lookup({ lemma, part_of_speech: pos }, index))
      if (band) {
        const key = createHash('sha256')
          .update(lemma + ':' + pos)
          .digest('hex')
        values.push([key, band])
      }
    }
  }
  return values
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  const rows = hints(loadCorpus(process.argv[2]))
  // Restrict storage to hashes present in this project's current vocabulary.
  console.log(`WITH keys AS (
    SELECT private.cefr_recheck_key(jsonb_build_object('lemma',content->>'dutch_lemma',
      'part_of_speech',content->>'part_of_speech')) AS lookup_key FROM private.cefr_card_inputs
    UNION
    SELECT private.cefr_recheck_key(jsonb_build_object('lemma',r.content->>'dutch_lemma',
      'part_of_speech',r.content->>'part_of_speech'))
    FROM public.dictionary_entry_heads h JOIN public.dictionary_revisions r USING(entry_id,revision_id)
    WHERE r.review_status='published'
  )
  INSERT INTO private.cefr_recheck_hints(lookup_key,band)
  SELECT lookup_key,band FROM keys JOIN (VALUES
  ${rows.map(([key, band]) => `(decode('${key}','hex'),'${band}')`).join(',\n')}
  ) AS signal(lookup_key,band) USING(lookup_key)
  ON CONFLICT DO NOTHING;`)
}
