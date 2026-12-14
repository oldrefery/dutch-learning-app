import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  canonicalizeJson,
  CEFR_LEVELS,
} from '../../../packages/domain/src/shared-dictionary.ts'
import { previouslySeen } from '../review/packet.mjs'
import { paired, anchored } from './fresh.mjs'
import { frozenSeries } from './series.mjs'
import { createPanels } from './boundaries.mjs'

const extended =
  anchored +
  ' ' +
  [
    'Verfijn de grensgevallen. Een praktische routine zoals een jas aantrekken kan A2 zijn. Voor eigen ervaringen, afwegingen en gevoelens zoals twijfelen, zich schamen of een beslissing nemen is B1 vaak passender, ook in een eenvoudige zin.',
    'Onderscheid gangbare abstracte taal en gewone beeldspraak (B2 afwegen, B2 in kaart brengen) van een precieze waardering of een minder transparant idioom (C1 schamper, C1 ontkrachten, C1 het onderspit delven).',
    'Controleer ook bij een kort record of de Engelse en Russische vertaling dezelfde lezing toelaten; bij tegenspraak zijn beide velden null.',
  ].join(' ')
const family = x =>
  x
    .toLowerCase()
    .normalize('NFC')
    .trim()
    .replace(/^(de|het|zich) /u, '')
const hash = value =>
  createHash('sha256').update(canonicalizeJson(value)).digest('hex')

function makeItem([expected, lemma, tag, en, ru, nl, example], i) {
  assert.ok(expected === null || CEFR_LEVELS.includes(expected))
  const noun = ['de', 'het', null].includes(tag)
  const meaning = {
    lemma,
    part_of_speech: noun ? 'noun' : tag,
    article: noun ? tag : null,
    translations: { en: [].concat(en), ru: ru ? [ru] : [] },
  }
  if (nl)
    Object.assign(meaning, {
      original: lemma,
      expression_type: tag === 'expression' ? 'idiom' : null,
      examples: [{ nl, en: example, ru: null }],
    })
  return {
    id: hash(meaning).slice(0, 16),
    meaning,
    expected,
    split: i ? 'held_out' : 'calibration',
    local: !nl && Array.isArray(en) && en.length > 1,
  }
}

export function followupRun(profile) {
  assert.ok(['repeat', 'extended'].includes(profile))
  const prior = createPanels()
  const seen = new Set(
    [
      ...prior.flat(),
      ...frozenSeries().flat(),
      ...paired('base').groups.flat(),
      ...paired('base', true).groups.flat(),
    ].map(x => family(x.meaning.lemma))
  )
  const panels = JSON.parse(
    readFileSync(new URL('./followup.json', import.meta.url))
  )
  const groups = panels.map((panel, i) => {
    const rows = panel.map(row => makeItem(row, i))
    for (const {
      meaning: { lemma },
    } of rows)
      assert.ok(!seen.has(family(lemma)) && !previouslySeen(lemma), lemma)
    for (const {
      meaning: { lemma },
    } of rows)
      seen.add(family(lemma))
    // Deliberately repeat range probes, excluded from main comparisons.
    return [...rows, ...prior[i].filter(x => x.split === 'stress')].sort(
      (a, b) => a.id.localeCompare(b.id, 'en')
    )
  })
  const prompt = profile === 'repeat' ? anchored : extended
  const digest = hash({ groups, prompt })
  assert.equal(
    digest,
    profile === 'repeat'
      ? '7964ec22f60889e1918171896adec9d25e0239dc39206b28db8fe5621aaff368'
      : 'e1b00629a702fc9527a63ce5afa7b6e1fb3c731f3647b09177d1bfc63adad6ef'
  )
  return { groups, prompt, hash: digest }
}
