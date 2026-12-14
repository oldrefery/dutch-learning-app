import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import {
  canonicalizeJson,
  CEFR_LEVELS,
} from '../../../packages/domain/src/shared-dictionary.ts'
import { sample } from '../sample.mjs'
import { contentFor } from '../review/packet.mjs'
import { frozenSeries, instruction } from './series.mjs'

export const anchored =
  instruction +
  ' ' +
  [
    'Gebruik de volgende ijkpunten voor dezelfde begripsdrempel, ook bij een eenvoudige voorbeeldzin.',
    'A1 adres. A2 emmer, band van een fiets. B1 zich voorbereiden, een emotionele band, een huurovereenkomst.',
    'B2 daarentegen, naarmate, beleidsmaatregel, spijsvertering, iets onder de knie hebben.',
    'C1 bewerkstelligen, hoogdravend, er geen doekjes om winden.',
    'Denk aan wat de leerling zelf al moet herkennen zonder af te leiden uit de zin. Eenvoudige alledaagse begrippen blijven op hun eigen niveau.',
  ].join(' ')

// Two fresh panels, selected before either arm runs. Panel ratings never enter requests.
const first = JSON.parse(
  readFileSync(new URL('./panels.json', import.meta.url), 'utf8')
)
const hash = value =>
  createHash('sha256').update(canonicalizeJson(value)).digest('hex')
const confirmation = JSON.parse(
  readFileSync(new URL('./confirmation.json', import.meta.url), 'utf8')
)
export function fresh(confirm = false) {
  const panels = confirm ? confirmation : first
  const original = frozenSeries().flat()
  const previous = new Set([...sample, ...original].map(x => x.meaning.lemma))
  if (confirm) for (const row of first.flat()) previous.add(row[1])
  const stress = confirm ? [] : original.filter(x => x.split === 'stress')
  const groups = panels.map((panel, i) => {
    const rows = panel.map(([expected, lemma, tag, gloss, nl, en]) => {
      assert.ok(!previous.has(lemma), lemma)
      assert.ok(expected === null || CEFR_LEVELS.includes(expected))
      const article = ['de', 'het'].includes(tag) ? tag : null
      const c = contentFor({
        lemma,
        article,
        pos: article ? 'noun' : tag,
        gloss,
        nl,
        en,
      })
      const meaning = {
        lemma,
        original: c.dutch_original,
        part_of_speech: c.part_of_speech,
        article,
        expression_type: c.expression_type,
        translations: c.translations,
        examples: c.examples,
      }
      return {
        id: hash(meaning).slice(0, 16),
        meaning,
        expected,
        split: i ? 'held_out' : 'calibration',
        local: !meaning.examples.length && meaning.translations.en.length > 1,
      }
    })
    return [...rows, ...stress.slice(i * 6, i * 6 + 6)].sort((a, b) =>
      a.id.localeCompare(b.id, 'en')
    )
  })
  assert.equal(new Set(groups.flat().map(x => x.id)).size, confirm ? 28 : 52)
  const lemmas = new Set(panels[0].map(x => x[1]))
  assert.ok(panels[1].every(x => !lemmas.has(x[1])))
  if (confirm) groups.splice(0, groups.length, groups.flat())
  return {
    groups,
    base: hash({ groups, instruction }),
    anchored: hash({ groups, instruction: anchored }),
  }
}
export function paired(profile, confirm = false) {
  assert.ok(['base', 'anchored'].includes(profile))
  const run = fresh(confirm)
  assert.equal(
    run.base,
    confirm
      ? '15ca14a8a79b12ac71ab8e073ef275d7b8b7b3312fc3e5ae97a0b24d49a1dca5'
      : '339d84f6c45e0d6a33d9a7e2a6ebc389c429611d76cf827291ff725525eaf58a'
  )
  assert.equal(
    run.anchored,
    confirm
      ? '838136a7f82b620166ff30a7c6bded17bce140662ad43fcf824fdc340cdf16e7'
      : 'f83a852db82b0b596ad25a1b52a93294f479bc7608d1eea5b222a1adf0364c7e'
  )
  return {
    groups: run.groups,
    hash: run[profile],
    prompt: profile === 'base' ? instruction : anchored,
  }
}
