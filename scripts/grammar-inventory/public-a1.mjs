// Optional replay of the public-only sample. Never query words or export user text.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { drafts } from './review.mjs'

const sql = readFileSync(new URL('./coverage.sql', import.meta.url), 'utf8')
function section(start, end) {
  const i = sql.indexOf(start),
    j = sql.indexOf(end, i)
  assert(i >= 0 && j > i)
  return sql.slice(i, j)
}
const head = section('WITH published AS', '), packs AS') + ')'
assert(!head.includes('public.words'))
const [command, file] = process.argv.slice(2)
if (command === 'sample') {
  const body = section('cards AS MATERIALIZED', '), per_card AS')
  assert(!body.includes('public.words'))
  console.log(
    head +
      `, sources AS (SELECT 'level-A1' as src,c FROM published WHERE level='A1'), ` +
      body +
      `)
 SELECT c->>'dutch_lemma' AS term, c->>'part_of_speech' as pos, c#>>'{translations,ru,0}' as gloss,
 nl, c->'examples'->(ordinality::int-1)->>'ru' AS ru
 FROM marked JOIN cards USING(n,src) WHERE translated AND short_candidate
 ORDER BY (c->>'dutch_lemma') COLLATE "C",nl COLLATE "C";`
  )
} else if (command === 'compare') {
  const literal = s => "'" + s.replaceAll("'", "''") + "'"
  const tuples = drafts.map(
    ([id, answer, , , reserve]) =>
      '(' +
      literal(id) +
      ',' +
      literal(
        reserve.replace('___', answer).toLowerCase().replace(/\.$/u, '')
      ) +
      ')'
  )
  console.log(
    head +
      `, lessons AS (SELECT * FROM (VALUES ` +
      tuples.join(',') +
      `) v(id,nl)),
 lines AS (
   SELECT DISTINCT regexp_split_to_array(lower(trim(both '.' from btrim(e->>'nl'))),'[[:space:]]+') AS parts
   FROM published CROSS JOIN LATERAL jsonb_array_elements(c->'examples') t(e)
 ), targets AS (SELECT id,string_to_array(nl,' ') AS p FROM lessons),
 dist AS (
   SELECT id, (SELECT count(*) FROM generate_subscripts(p,1) k WHERE p[k]<>parts[k]) AS changes
   FROM targets JOIN lines ON cardinality(p)=cardinality(parts)
 )
 SELECT id,count(*) FILTER(WHERE changes=0) AS identical,count(*) FILTER(WHERE changes=1) AS similar
 FROM dist GROUP BY id ORDER BY id;`
  )
} else if (command === 'check') {
  const { rows } = JSON.parse(readFileSync(file, 'utf8'))
  const data = rows.map(r => [r.term, r.pos, r.gloss, r.nl, r.ru])
  assert.equal(
    createHash('sha256').update(JSON.stringify(data)).digest('hex'),
    'a649cd7ca824c9bb677a12f896c92c9da742ffaa6ae2456c4c4452dd0199169c',
    'The public A1 sample changed. Review it again before assigning labels.'
  )
  // One primary decision per row, 1-based positions within the exact ordered sample only.
  const labels = {
    candidate: [
      2, 4, 8, 12, 14, 16, 17, 22, 25, 26, 35, 37, 40, 46, 47, 56, 57, 61, 64,
      73, 74, 76, 77, 78,
    ],
    perfect: [21, 41, 52, 58, 65, 79],
    timeOrIntent: [10, 19, 28, 30, 31, 44, 45, 48, 49, 50, 62, 66, 68, 72],
    meaningOrGloss: [9, 11, 23, 33, 36, 42, 51, 71],
    comparison: [6, 7, 43, 67, 75],
    construction: [27, 29, 55],
    attributive: [
      1, 3, 5, 13, 15, 18, 20, 24, 32, 34, 38, 39, 53, 54, 59, 60, 63, 69, 70,
    ],
  }
  assert.deepEqual(
    Object.values(labels)
      .flat()
      .sort((a, b) => a - b),
    rows.map((_, i) => i + 1)
  )
  for (const [label, indices] of Object.entries(labels))
    console.log(label, indices.length)
} else throw new Error('Use sample, compare, or check <sample.json>')
