import { assertEquals } from '@std/assert'
import { reviewedGlosses } from './reviewedGlosses.ts'

Deno.test(
  'repairs only the aligned Russian adjective and leaves provider evidence intact',
  () => {
    for (const gloss of ['робокий', 'Робость', 'робостивый']) {
      const raw = { en: ['shy', 'timid'], ru: ['застенчивый', gloss] }
      const fixed = reviewedGlosses('Schuchter', 'adjective', raw)
      assertEquals(fixed.ru, ['застенчивый', 'робкий'])
      assertEquals(raw.ru[1], gloss)
      assertEquals(reviewedGlosses('schuchter', 'adjective', fixed), fixed)
    }
  }
)
Deno.test(
  'does not rewrite nouns, adverbs, other lemmas or unaligned translations',
  () => {
    for (const [lemma, pos, en, ru] of [
      ['schuchterheid', 'noun', 'shyness', 'робость'],
      ['schuchter', 'adverb', 'timidly', 'робко'],
      ['verlegen', 'adjective', 'shy', 'робость'],
      ['schuchter', 'adjective', 'shyness', 'робость'],
      ['schuchter', 'adjective', 'shy', 'проявляющий робость'],
      ['schuchter', 'adjective', 'shy', 'застенчивый'],
    ]) {
      const value = { en: [en], ru: [ru] }
      assertEquals(reviewedGlosses(lemma, pos, value), value)
    }
    const unequal = { en: ['timid', 'shy'], ru: ['робость'] }
    assertEquals(reviewedGlosses('schuchter', 'adjective', unequal), unequal)
  }
)
