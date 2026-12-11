import assert, { deepStrictEqual as assertEquals } from 'node:assert/strict'
import corpus from './cases.json' with { type: 'json' }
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
