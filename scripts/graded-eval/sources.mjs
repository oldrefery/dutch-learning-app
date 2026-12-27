// Recheck only the public sense and its current revision. Never query words,
// accounts, private collections, dictionary examples or training history.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cases, pin, verify } from './references.mjs'

export function compare(rows) {
  const byPin = new Map(rows.map(r => [pin(r), r]))
  const linked = cases.filter(x => x.revision !== '-')
  const matches = linked.filter(c => {
    const row = byPin.get(c.revision)
    return row && row.lemma === c.lemma && row.sense === c.sense
  })
  return {
    linked: linked.length,
    current: matches.length,
    unique: new Set(matches.map(c => c.revision)).size,
    stale: linked.filter(c => !matches.includes(c)).map(c => c.id),
  }
}
if (import.meta.main) {
  verify()
  const names = [
    ...new Set(cases.filter(c => c.revision !== '-').map(c => c.lemma)),
  ]
  for (const name of names) assert.match(name, /^[\p{L} ?-]+$/u)
  const query = `SELECT h.entry_id,h.revision_id,r.content_sha256,
 r.content->>'dutch_lemma' lemma,r.content#>>'{translations,ru,0}' sense
 FROM public.dictionary_entry_heads h
 JOIN public.dictionary_entries d USING(entry_id)
 JOIN public.dictionary_revisions r USING(entry_id,revision_id)
 WHERE d.state='published' AND d.language_code='nl' AND r.review_status='published'
 AND r.content->>'dutch_lemma' IN (`.concat(
    names.map(s => "'" + s + "'").join(','),
    ')'
  )
  const data = execFileSync(
    'supabase',
    [
      'db',
      'query',
      '--remote=josxavjbcjbcjgulwcyy',
      '--read-only',
      '-o',
      'json',
      query,
    ],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
  )
  const report = compare(JSON.parse(data).rows)
  console.log(report)
  assert.equal(report.current, report.linked)
}
