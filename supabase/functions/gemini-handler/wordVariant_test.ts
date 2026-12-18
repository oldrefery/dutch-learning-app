import {
  additionalPreposition,
  wordVariantChoiceLabel,
} from '../../../packages/domain/src/dutch-headword.ts'
import { analysisPreposition } from './analysisPreposition.ts'
import { assertEquals } from '@std/assert'
import { isPhraseSpellingCorrection } from './wordVariants.ts'
import {
  exactPhraseInput,
  matchesWordVariant,
  parseWordVariantInput,
  readWordVariantChoices,
  wordVariantMeaningHint,
} from '../../../packages/domain/src/word-variant.ts'

Deno.test(
  'phrase corrections preserve surrounding words and require an explicit spelling diagnosis',
  () => {
    const correction = (typed: string, lemma: unknown, fields = {}) =>
      isPhraseSpellingCorrection(typed, {
        dutch_lemma: lemma,
        analysis_notes: 'Spelling correction: Dutch spelling.',
        ...fields,
      })
    for (const [typed, lemma] of [
      ['Wij loen', 'Wij lopen'],
      ['Wij loppen', 'Wij lopen'],
      ['Wij loken', 'Wij lopen'],
      ['met de deur in hius vallen', 'met de deur in huis vallen'],
      ['trein staasion', 'treinstation'],
      ['goede moorgen', 'goedemorgen'],
      ['Wij loppen!', 'Wij lopen!'],
      ['Heelerg fijn', 'Heel erg fijn'],
    ])
      assertEquals(correction(typed, lemma), true)
    const noun = { part_of_speech: 'noun', article: 'de' }
    assertEquals(correction('de bibliot heek', 'bibliotheek', noun), true)
    assertEquals(correction('het bibliot heek', 'bibliotheek', noun), false)
    for (const lemma of [
      'Wij lopen',
      'We liepen',
      'Wijlopen',
      'Wij lopen!',
      undefined,
    ])
      assertEquals(correction('Wij lopen', lemma), false)
    assertEquals(correction('Dat klopt niet', 'Dat klopt'), false)
    assertEquals(correction('Ik heb geen geld', 'Ik heb een geld'), false)
    assertEquals(correction('Ik heb er zin in', 'zin hebben in'), false)
    assertEquals(
      correction('Ik loop', 'Ik loopt', {
        analysis_notes: 'A different tense.',
      }),
      false
    )
  }
)

Deno.test(
  'word variant hints are recognized consistently with and without parentheses',
  () => {
    for (const [hint, partOfSpeech] of [
      ['adj', 'adjective'],
      ['adjective', 'adjective'],
      ['v', 'verb'],
      ['verb', 'verb'],
      ['n', 'noun'],
      ['noun', 'noun'],
      ['adv', 'adverb'],
      ['adverb', 'adverb'],
    ]) {
      for (const word of [
        `overleden ${hint}`,
        ` overl eden ( ${hint.toUpperCase()} ) `,
      ]) {
        const parsed = parseWordVariantInput(word)
        assertEquals(parsed.partOfSpeech, partOfSpeech)
        assertEquals(
          parsed.word,
          word.trim().startsWith('overleden') ? 'overleden' : 'overl eden'
        )
        assertEquals(parsed.error, null)
      }
    }
  }
)

Deno.test(
  'article variants are equivalent, preserve phrases and reject conflicts',
  () => {
    assertEquals(
      parseWordVariantInput('het idee'),
      parseWordVariantInput('idee ( het )')
    )
    assertEquals(
      parseWordVariantInput('de idee'),
      parseWordVariantInput('idee (de)')
    )
    assertEquals(parseWordVariantInput('ik weet het').word, 'ik weet het')
    assertEquals(parseWordVariantInput('het kan ook').word, 'het kan ook')
    assertEquals(parseWordVariantInput('idee het').word, 'idee het')
    assertEquals(
      parseWordVariantInput('iets (specifieks)').word,
      'iets (specifieks)'
    )
    assertEquals(parseWordVariantInput('verb').word, 'verb')
    assertEquals(Boolean(parseWordVariantInput('de idee (het)').error), true)
    assertEquals(Boolean(parseWordVariantInput('het idee adj').error), true)
    assertEquals(wordVariantMeaningHint('het idee'), 'idee (het)')
    assertEquals(
      wordVariantMeaningHint('het zwarte schaap (het)'),
      'het zwarte schaap (het)'
    )
  }
)

Deno.test('choices distinguish articles and reject unrelated analyses', () => {
  const idea = {
    lemma: 'idee',
    partOfSpeech: 'noun',
    article: 'het',
    translations: { en: 'idea', ru: 'идея' },
  }
  const choices = readWordVariantChoices([
    idea,
    idea,
    { ...idea, article: 'de' },
    { ...idea, article: 'een' },
  ])
  assertEquals(
    choices.map(choice => choice.article),
    ['het', 'de']
  )
  assertEquals(matchesWordVariant(choices[1], { article: 'het' }), false)
  assertEquals(matchesWordVariant(choices[1], { lemma: 'concept' }), false)
  assertEquals(
    matchesWordVariant(choices[1], { lemma: ' Idee ', partOfSpeech: 'noun' }),
    true
  )
  assertEquals(
    wordVariantChoiceLabel(choices[0], 'en'),
    'het idee · noun · idea'
  )
  assertEquals(
    wordVariantChoiceLabel(choices[1], 'en'),
    'de idee · noun · idea'
  )
  assertEquals(
    wordVariantChoiceLabel({ ...choices[0], lemma: 'het idee' }, 'en'),
    'het idee · noun · idea'
  )
})

Deno.test(
  'whole phrases and headword prepositions respect word boundaries',
  () => {
    assertEquals(exactPhraseInput('  Ik   heb er zin in '), 'Ik heb er zin in')
    assertEquals(exactPhraseInput('de eieren'), null)
    assertEquals(exactPhraseInput('overleden adj'), null)
    assertEquals(additionalPreposition('zin hebben in', 'in'), null)
    assertEquals(additionalPreposition('Ik heb er zin in!', 'in'), null)
    assertEquals(additionalPreposition('wachten', 'op'), 'op')
    assertEquals(additionalPreposition('zin', 'in'), 'in')
  }
)

Deno.test(
  'fixed reflexive complements survive cold and cached analysis without duplicate particles',
  () => {
    for (const [lemma, prep] of [
      ['zich ontfermen', 'over'],
      ['zich kenmerken', 'door'],
      ['zich baseren', 'op'],
      ['zich bekommeren', 'om'],
    ]) {
      assertEquals(analysisPreposition(lemma, 'verb', null), prep)
      assertEquals(analysisPreposition(lemma.toUpperCase(), 'verb', prep), prep)
      assertEquals(analysisPreposition(lemma + ' ' + prep, 'verb', prep), null)
      assertEquals(analysisPreposition(lemma, 'noun', null), null)
    }
    for (const lemma of [
      'kenmerken',
      'genieten',
      'opbloeien',
      'zich verheugen',
      'meebeslissen',
    ])
      assertEquals(analysisPreposition(lemma, 'verb', null), null)
  }
)
