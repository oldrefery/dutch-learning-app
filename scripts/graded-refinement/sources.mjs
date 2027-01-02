import assert from 'node:assert/strict'
import { query, json } from '../graded-batch/ledger.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { targets, patterns } from './targets.mjs'

export function snapshot() {
  const rows =
    query(`select i.entry_id,i.revision_id,i.content_sha256,i.step,i.pos,i.lemma,i.article,i.ru,i.en,
    r.content->>'preposition' prep,r.content->>'prefix_part' prefix
    from private.graded_inputs_v1 i join public.dictionary_revisions r using(entry_id,revision_id)
    where i.step is not null and i.lemma in(select jsonb_array_elements_text(${json(targets.map(t => t.lemma))}))`)
  const words = targets.map(t => {
    const found = rows.filter(r => r.lemma === t.lemma)
    assert.equal(found.length, 1, t.lemma)
    const w = { ...found[0], ...t }
    assert(
      t.group === 'noun'
        ? w.pos === 'noun' && ['de', 'het'].includes(w.article)
        : t.group === 'modifier'
          ? ['adjective', 'adverb'].includes(w.pos)
          : w.pos === (t.group === 'phrase' ? 'expression' : 'verb')
    )
    if (w.group === 'separable')
      assert(w.prefix && w.lemma.startsWith(w.prefix))
    for (const s of [w.ru, w.en])
      assert(
        typeof s === 'string' &&
          s.length > 0 &&
          s.length <= 70 &&
          !/[<>\p{C}]|:\/\//u.test(s)
      )
    if (w.prep)
      assert(
        patterns(w).every(p =>
          p
            .replaceAll(/[\[\]]/g, '')
            .split(' ')
            .includes(w.prep)
        )
      )
    return w
  })
  assert.equal(new Set(words.map(w => w.entry_id)).size, 50)
  return words
}
export const fingerprint = words => hash(words)
export const expected =
  'bc7691f9da7ca1bb2b5d00665c204de44aa005bed25d45e8c60199d4cbdde873'
export function checked() {
  const rows = snapshot()
  assert.equal(
    fingerprint(rows),
    expected,
    'Changed dictionary. Review sources before submitting.'
  )
  return rows
}
// Look for collisions with all published dictionary examples, past catalog
// boundaries and other drafts. Never retrieve a held-out sentence.
export function screen(rows) {
  const work = rows.flatMap(({ w, draft }) =>
    draft
      ? draft.ru.flatMap(s =>
          [
            s.prompt,
            ...s.answers.map(a =>
              a.reduce((p, k) => p.replace('___', k), s.prompt)
            ),
          ].map(phrase => ({ n: w.entry_id, scene: s.id, phrase }))
        )
      : []
  )
  if (!work.length) return rows
  const clashes = query(`with incoming as materialized (
  select n,scene,lower(regexp_replace(phrase,'[[:space:][:punct:]]','','g')) phrase
  from jsonb_to_recordset(${json(work)}) f(n uuid,scene text,phrase text)
 ), duplicates as (select phrase from incoming group by phrase having count(distinct (n,scene))>1),
 examples as (
  select lower(regexp_replace(x->>'nl','[[:space:][:punct:]]','','g')) phrase
  from public.dictionary_entry_heads h join public.dictionary_revisions r using(entry_id,revision_id)
  cross join lateral jsonb_array_elements(case when jsonb_typeof(r.content->'examples')='array'
    then r.content->'examples' else '[]' end) x
 )
 select distinct n from incoming i join private.graded_boundaries_v2 b on b.token=sha256(convert_to(i.phrase,'UTF8'))
 union select distinct n from incoming join duplicates using(phrase)
 union select distinct n from incoming join examples using(phrase)`)
  return rows.map(r =>
    clashes.some(x => x.n === r.w.entry_id)
      ? { w: r.w, extended: r.extended, reason: 'collision' }
      : r
  )
}

// Mirror only the helper-vocabulary gate of the operational publisher. The
// closed trials have their own receipts and cannot be promoted by this code.
export function helperCoverage(accepted, receipts = []) {
  if (!accepted.length) return { covered: 0, missing: 0, avoidable: 0 }
  const costs = new Map(receipts.map(r => [r.job, Number(r.charged)]))
  const entries = accepted.map(({ w, draft, exams = [], critics = [] }) => ({
    paid: [...exams, ...critics].reduce(
      (s, j) => s + (costs.get(j.job) ?? 0),
      0
    ),
    id: w.entry_id,
    step: w.step,
    helpers: [...new Set(draft.ru.flatMap(s => s.helpers))],
  }))
  const [counts] = query(`with forms as materialized (
    select distinct lower(trim(form)) word,i.step from private.graded_inputs_v1 i
    join public.dictionary_revisions r using(entry_id,revision_id)
    cross join lateral unnest(array[i.lemma,r.content->>'plural',r.content#>>'{conjugation,present}']) form
    where form is not null
 ), absent as (
    select id,paid,h from jsonb_to_recordset(${json(entries)}) x(id uuid,paid bigint,step text,helpers text[]),
    lateral unnest(helpers) h
    where h<>all(string_to_array('de het een ik jij je u hij zij ze we wij jullie ben bent is zijn heb hebt heeft hebben mij me jou hem haar ons hun mijn jouw uw onze dit dat deze die en of aan achter bij boven door in met naar naast om onder op over te tot uit van voor zonder na',' '))
      and not exists(select from forms f where f.word=h and (x.step<>'A1.1' or f.step='A1.1'))
 ) select count(distinct id) blocked,count(distinct h) missing,
    (select coalesce(sum(paid),0) from (select distinct id,paid from absent) rejected) avoidable
   from absent`)
  return {
    covered: accepted.length - Number(counts.blocked),
    missing: Number(counts.missing),
    avoidable: Number(counts.avoidable),
  }
}
