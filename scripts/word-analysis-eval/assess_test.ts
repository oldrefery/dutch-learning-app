import assert, { deepStrictEqual as assertEquals } from 'node:assert/strict'
import corpus from './cases.json' with { type: 'json' }
import prepositions from './prepositions-v1.json' with { type: 'json' }
import gloss from './gloss-v1.json' with { type: 'json' }
import mixed from './mixed-v1.json' with { type: 'json' }
import { inspectCard, target } from './assess.ts'

Deno.test(
  'the corpus keeps 40 unique inputs and the predeclared strata',
  () => {
    assertEquals(new Set(corpus.map(c => c.input)).size, 40)
    assertEquals(new Set(corpus.map(c => c.id)).size, 40)
    assertEquals(corpus.filter(c => c.split === 'historical').length, 8)
    for (const split of ['development', 'holdout']) {
      const cases = corpus.filter(c => c.split === split)
      for (const category of ['typo', 'sound', 'valid', 'context'])
        assertEquals(cases.filter(c => c.kind.startsWith(category)).length, 4)
    }
    for (const c of corpus)
      assertEquals(c.targets.length === 0, c.action === 'clarify')
  }
)
Deno.test(
  'choosing a noun homograph cannot satisfy the intended pronoun',
  () => {
    const c = corpus.find(c => c.id === 'T09')!
    assert(target(c, 'haar', 'pronoun', null))
    assert(!target(c, 'haar', 'noun', 'het'))
  }
)
Deno.test(
  'shape scoring catches mismatched translations even for the right lemma',
  () => {
    const c = corpus.find(c => c.id === 'H04')!
    const card = {
      dutch_lemma: 'meneer',
      part_of_speech: 'noun',
      article: 'de',
      conjugation: null,
      translations: { en: ['gentleman'], ru: ['господин'] },
      synonyms: [],
      antonyms: [],
      examples: Array(4).fill({
        nl: 'Dag meneer.',
        en: 'Hello sir.',
        ru: 'Здравствуйте.',
      }),
    }
    assertEquals(inspectCard(c, card), [])
    assertEquals(
      inspectCard(c, {
        ...card,
        translations: { en: ['gentleman', 'sir'], ru: ['господин'] },
      }),
      ['paired-translations']
    )
  }
)

Deno.test(
  'mixed-v1 has 20 distinct observed inputs and 20 unchanged controls',
  () => {
    assertEquals(mixed.length, 40)
    assertEquals(new Set(mixed.map(c => c.input)).size, 40)
    assertEquals(new Set(mixed.map(c => c.id)).size, 40)
    assertEquals(
      mixed.filter(c => c.split === 'cache' && /^R\d{2}$/.test(c.id)).length,
      20
    )
    const controls = mixed.filter(c => c.split === 'control')
    assertEquals(controls.length, 20)
    for (const control of controls) {
      const original = corpus.find(c => c.id === control.id)
      assert(original)
      assertEquals(control, { ...original, split: 'control' })
    }
  }
)

Deno.test(
  'preposition corpus detects missing complements and double mentions',
  () => {
    assertEquals(new Set(prepositions.map(c => c.input)).size, 12)
    for (const c of prepositions) {
      const sample = { dutch_lemma: c.input, ...c.fields }
      assert(!inspectCard(c, sample).includes('preposition'))
      assert(
        inspectCard(c, {
          ...sample,
          preposition: c.fields.preposition ? null : 'over',
        }).includes('preposition')
      )
    }
  }
)

Deno.test(
  'gloss probe preserves three regressions and keeps the noun control separate',
  () => {
    assertEquals(gloss.length, 10)
    assertEquals(new Set(gloss.map(c => c.input)).size, 10)
    for (const c of gloss.filter(c => c.split === 'regression')) {
      assertEquals(c, {
        ...mixed.find(m => m.id === c.id),
        split: 'regression',
      })
    }
    const controls = gloss.filter(c => c.split === 'control')
    assertEquals(controls.length, 7)
    assert(controls.every(c => !mixed.some(m => m.input === c.input)))
    assertEquals(
      controls.find(c => c.input === 'schuchterheid')?.fields.part_of_speech,
      'noun'
    )
  }
)
