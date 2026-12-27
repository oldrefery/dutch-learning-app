import { items, hash } from './goals.mjs'
import { canonical } from '../graded-eval/references.mjs'
import { repeats } from '../graded-eval/checks.mjs'

export function examplesQuery() {
  const ids = Array.from(new Set(items.map(i => "'" + i.source.pin + "'")))
  return `with starter as (
 select distinct m.entry_id,m.revision_id from public.official_content_packs p
 join public.official_content_pack_versions v on v.pack_id=p.pack_id and v.version=p.current_version
 join private.official_dictionary_mappings m on m.pack_id=v.pack_id and m.version=v.version
 where p.pack_id='dutch-a1-01' and p.published_at is not null and v.review_status='published'
 and v.manifest#>>'{content_review,status}'='approved')
 select ex->>'nl' nl,ex->>'ru' ru,ex->>'en' en from public.dictionary_entries d
 join public.dictionary_revisions r using(entry_id)
 left join public.dictionary_entry_heads h using(entry_id,revision_id)
 left join starter s using(entry_id,revision_id)
 cross join lateral jsonb_array_elements(case when jsonb_typeof(r.content->'examples')='array'
 then r.content->'examples' else '[]' end) ex
 where d.state='published' and d.language_code='nl' and r.review_status='published'
 and (s.entry_id is not null or (h.entry_id is not null and encode(sha256(convert_to(
 h.entry_id::text||'|'||h.revision_id::text||'|'||r.content_sha256,'UTF8')),'hex') in (${ids})))
 and ex->>'nl' is not null order by 1,2,3`
}
export function overlap(rows, examples) {
  const matches = []
  for (const { i, v } of rows) {
    if (!v) continue
    const nl = v.nl.replace(/[\[\]]/gu, '')
    const exact = examples.some(e =>
      ['nl', 'ru', 'en'].some(k => e[k] && canonical(e[k]) === canonical(v[k]))
    )
    if (exact || examples.some(e => repeats(e.nl, nl)))
      matches.push({ id: i.id, exact })
  }
  return { compared: examples.length, signature: hash(examples), matches }
}
