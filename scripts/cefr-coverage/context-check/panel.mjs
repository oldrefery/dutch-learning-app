import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { digest } from '../external/select.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { nuanceRun } from '../nuance/panel.mjs'
import { exampleRun, exampleId } from '../nuance/example-panel.mjs'
import { cases } from './select.mjs'
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const protocol = read('./protocol.json')
export const entries = read('./selection.json')
export const profiles = ['context-base', 'context-strict', 'context-isolated']
const combinations = {
  single: ['first'],
  double: ['first', 'second'],
  wrong: ['other'],
  firstWrong: ['other', 'first'],
  lastWrong: ['first', 'other'],
  middleWrong: ['first', 'other', 'second'],
  alternate: ['other'],
  short: ['short'],
  mixed: ['first', 'short'],
}
function variants(row, index) {
  const { lemma, reference, primary, alternate } = row
  const entry = entries.find(x => x.lemma === lemma)
  const head = { lemma, part_of_speech: entry.pos, article: entry.article }
  const example = key => ({ nl: row[key], en: null, ru: null })
  const isolate = key =>
    exampleId({ ...head, reference_sense: reference, examples: [example(key)] })
  if (index === 2)
    return ['first', 'second', 'other', 'short'].map(kind => ({
      kind,
      ...isolate(kind),
    }))
  return Object.entries(combinations).map(([kind, keys]) => {
    const [en, ru] = kind === 'alternate' ? alternate : primary
    const value = {
      ...head,
      translations: { en: [en], ru: [ru] },
      original: lemma,
      expression_type: null,
      examples: keys.map(example),
    }
    const meaning =
      index === 1 ? { ...value, reference_sense: reference } : value
    return {
      kind,
      meaning,
      id: digest(meaning).slice(0, 16),
      sourceId: digest(value).slice(0, 16),
      exampleIds: keys.map(k => isolate(k).id),
    }
  })
}
export function buildContext(profile) {
  const index = profiles.indexOf(profile)
  assert.ok(index >= 0)
  const { contract, prompt } =
    index === 2
      ? exampleRun()
      : nuanceRun(index ? 'nuance-strict' : 'nuance-base')
  const items = cases
    .flatMap(x => variants(x, index))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
  assert.equal(new Set(items.map(x => x.id)).size, index === 2 ? 96 : 216)
  const groups = Array.from({ length: items.length / 24 }, (_, i) =>
    items.slice(i * 24, i * 24 + 24)
  )
  return {
    groups,
    prompt,
    contract,
    hash: digest({
      profile,
      protocol,
      entries,
      bandWorker,
      groups,
      prompt,
      contract,
    }),
  }
}
const frozen = {
  'context-base':
    'e485696b1a1f1857783075e8fb09117e5bd2a4fbfc3992046f318a457126e928',
  'context-strict':
    '150624cfa15adce8c6e524204ece7a8a784ab0b944e12d5f9060533983c787f3',
  'context-isolated':
    '902666bfed59fa58d52c9c1581954aec8759776e32f993514a02d48b4c5d206a',
}
export function contextRun(profile) {
  const result = buildContext(profile)
  assert.equal(result.hash, frozen[profile])
  return result
}
