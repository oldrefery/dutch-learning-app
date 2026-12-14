import { pathToFileURL } from 'node:url'
import { referenceKeys, signals } from './query.mjs'

// A standalone PostgreSQL SELECT. No project tables, functions or API keys.
const head = {
  lemma: 'bank',
  pos: 'noun',
  article: 'de',
  kardamone: 'B1',
  cefrNl: 'B1',
}
const one = {
  nl: 'Ze zit op de bank.',
  en: 'She sits on the sofa.',
  ru: 'Там диван.',
}
const two = {
  nl: 'De bank sluit vroeg.',
  en: 'The bank closes early.',
  ru: 'Банк закрывается.',
}
const repeated = [
  one,
  two,
  { ...one, nl: 'Ik koop een bank.' },
  { ...two, nl: 'De bank heeft mijn geld.', en: 'Banks have my money.' },
]
const cases = {
  reversed: repeated,
  same: [one, { ...two, nl: '  ZE zit op DE BANK!' }],
  duplicate: [
    one,
    two,
    { ...one, nl: 'Ze zit op de bank!' },
    { ...two, nl: 'de bank sluit vroeg' },
  ],
  reused: [one, { ...two, ru: one.ru }],
  overlapping: [one, { ...two, en: 'Bank and sofa' }],
  missing: [{ ...one, en: null }, { ...one, ru: null }, two],
  boundary: [one, { ...two, en: 'embankment' }],
  malformed: {},
  extra: repeated,
  article: repeated,
  third: [...repeated, { nl: 'Een derde zin.', en: 'A bench', ru: 'Скамья' }],
}
const json = Object.entries(cases).map(([kind, examples]) => {
  const extra = kind === 'extra' || kind === 'third'
  return {
    kind,
    content: {
      dutch_lemma: 'bank',
      part_of_speech: 'noun',
      article: kind === 'article' ? 'het' : 'de',
      translations: {
        en: extra ? ['bank', 'sofa', 'bench'] : ['bank', 'sofa'],
        ru: extra ? ['диван', 'банк', 'скамья'] : ['диван', 'банк'],
      },
      examples,
    },
  }
})
export const fixture = `WITH refs(key,level) AS (VALUES ${referenceKeys([head])}),
active AS (SELECT 1 WHERE false),
source AS (
  SELECT kind,content,false AS screened,false AS anchored,1 AS head_size,0 AS approved_anchors,
    false AS reviewed,0::bigint AS copies
  FROM jsonb_to_recordset($fixture$${JSON.stringify(json)}$fixture$::jsonb) AS f(kind text, content jsonb)
), ${signals}`
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  console.log(fixture)
