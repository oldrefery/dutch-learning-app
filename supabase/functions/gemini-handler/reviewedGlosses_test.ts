import { assertEquals } from '@std/assert'
import { reviewedExamples, reviewedGlosses } from './reviewedGlosses.ts'

Deno.test(
  'deduplicates whole gloss pairs without merging distinct senses',
  () => {
    const raw = { en: ['her', 'her', 'her '], ru: ['её', 'ей', 'её'] }
    const distinct = { en: ['her', 'her'], ru: ['её', 'ей'] }
    assertEquals(reviewedGlosses('haar', 'pronoun', raw), distinct)
    assertEquals(reviewedGlosses('haar', 'pronoun', distinct), distinct)
    assertEquals(raw.ru.length, 3)
    for (const other of [
      { en: ['her', 'hers'], ru: ['её', 'её'] },
      { en: ['her', 'her'], ru: ['её'] },
      { en: ['her', 'her'], ru: ['', ''] },
    ])
      assertEquals(reviewedGlosses('haar', 'pronoun', other), other)
  }
)

Deno.test(
  'only restores the dative of haar from aligned evidence in one example',
  () => {
    const raw = { en: ['her', 'her'], ru: ['её', 'её'] }
    const single = { en: ['her'], ru: ['её'] }
    const example = {
      nl: 'Geef het boek maar aan haar.',
      en: 'Give her the book.',
      ru: 'Отдай книгу ей.',
    }
    const fixed = reviewedGlosses('Haar', 'pronoun', raw, [example])
    assertEquals(fixed.ru, ['её', 'ей'])
    assertEquals(reviewedGlosses('haar', 'pronoun', fixed, [example]), fixed)
    assertEquals(raw.ru, ['её', 'её'])
    assertEquals(reviewedGlosses('haar', 'noun', raw, [example]), single)
    assertEquals(
      reviewedGlosses('haar', 'pronoun', raw, [
        { ...example, ru: 'Отдай книгу моей сестре.' },
        { ...example, nl: 'Geef het boek aan haar zus.' },
      ]),
      single
    )
  }
)

Deno.test(
  'repairs only the reviewed alsof predicate, keeping the rest of the example',
  () => {
    const lemma = 'Ik ben het zwarte schaap van de familie'
    const raw = {
      nl: 'Soms voelt het alsof ik ben het zwarte schaap van de familie, maar dat deert me niet.',
      en: 'Example',
      ru: 'Пример',
    }
    const fixed = reviewedExamples(lemma, [raw])
    assertEquals(fixed, [
      {
        ...raw,
        nl: 'Soms voelt het alsof ik het zwarte schaap van de familie ben, maar dat deert me niet.',
      },
    ])
    assertEquals(reviewedExamples(lemma, fixed), fixed)
    assertEquals(reviewedExamples('anders', [raw]), [raw])
    assertEquals(raw.nl.includes('alsof ik ben'), true)
    for (const nl of [
      'Ik ben het zwarte schaap van de familie.',
      'Alsof ik ben vergeten wie het zwarte schaap is.',
      'Alsof ik het zwarte schaap ben geworden.',
      'Alsof ik ben het zwarte schaap van de klas.',
    ])
      assertEquals(reviewedExamples(lemma, [{ ...raw, nl }]), [{ ...raw, nl }])
  }
)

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
