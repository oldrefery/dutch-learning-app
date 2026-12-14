import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { digest } from '../external/select.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { contextRun } from '../context-check/panel.mjs'
import { evidenceRun } from '../context-check/evidence.mjs'
import { exampleId } from '../nuance/example-panel.mjs'
import { cases } from './select.mjs'
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const protocol = read('./protocol.json')
const worker = createHash('sha256')
  .update(
    readFileSync(
      new URL(
        '../../../supabase/functions/_shared/cefr-worker/context-review.ts',
        import.meta.url
      )
    )
  )
  .digest('hex')
export const entries = read('./selection.json')
export const profiles = ['verify-base', 'verify-strict', 'verify-evidence']
function variants(row, index) {
  const { lemma, reference, primary, alternate } = row
  const entry = entries.find(x => x.lemma === lemma)
  const head = { lemma, part_of_speech: entry.pos, article: entry.article }
  const example = (key, en = null) => ({ nl: row[key], en, ru: null })
  const isolate = key =>
    exampleId({ ...head, reference_sense: reference, examples: [example(key)] })
  if (index === 2)
    return (
      alternate ? ['clear', 'other', 'vague', 'second'] : ['clear', 'vague']
    ).map(kind => ({ kind, ...isolate(kind) }))
  const combinations = { clear: ['clear'], vague: ['vague'] }
  if (alternate)
    Object.assign(combinations, {
      paired: ['vague', 'second'],
      mixed: ['clear', 'vague'],
      reverse: ['vague', 'clear'],
      conflict: ['clear', 'other'],
      alternate: ['other'],
      hint: ['vague'],
      wrongHint: ['vague'],
      other: ['other'],
    })
  return Object.entries(combinations).map(([kind, keys]) => {
    const [en, ru] = kind === 'alternate' ? alternate : primary
    const examples = keys.map(key =>
      example(key, ['hint', 'wrongHint'].includes(kind) ? row[kind] : null)
    )
    const value = {
      ...head,
      translations: { en: [en], ru: [ru] },
      original: lemma,
      expression_type: null,
      examples,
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
export function buildConfirmation(profile) {
  const index = profiles.indexOf(profile)
  assert.ok(index >= 0)
  const { contract, prompt } =
    index === 2
      ? evidenceRun()
      : contextRun(index ? 'context-strict' : 'context-base')
  const items = cases
    .flatMap(x => variants(x, index))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
  assert.equal(new Set(items.map(x => x.id)).size, index === 2 ? 120 : 264)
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
      worker,
      bandWorker,
      groups,
      prompt,
      contract,
    }),
  }
}
const frozen = {
  'verify-base':
    '855b260407d33a9a1bfdad5163355b60256366a043d9ac906468b3c504d7f4d5',
  'verify-strict':
    'd8f487cbaa0bdda2f29374d500aa7b9079e4a0cf62d4ad13f1a4298f5020caec',
  'verify-evidence':
    '71d0cdafccf5262f527f26689337fee9b1f614bec5b904224436adf398a9fa15',
}
export function confirmationRun(profile) {
  const result = buildConfirmation(profile)
  assert.equal(result.hash, frozen[profile])
  return result
}
