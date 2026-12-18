import { assert, assertFalse } from '@std/assert'
import { hasReviewedRegularForms } from './verbRegularity.ts'

function verb(
  dutch_lemma: string,
  present: string,
  simple_past: string,
  simple_past_plural: string,
  past_participle: string
) {
  return {
    dutch_lemma,
    part_of_speech: 'verb',
    conjugation: { present, simple_past, simple_past_plural, past_participle },
  }
}

Deno.test('regularity needs a reviewed verb and four matching forms', () => {
  const playing = verb('Spelen', 'speel', 'speelde', 'speelden', 'gespeeld')
  assert(hasReviewedRegularForms(playing))
  assert(
    hasReviewedRegularForms(verb('kennen', 'ken', 'kende', 'kenden', 'gekend'))
  )
  assert(
    hasReviewedRegularForms(
      verb('wenen', 'ween', 'weende', 'weenden', 'geweend')
    )
  )
  assert(
    hasReviewedRegularForms(
      verb('werken', 'werk', 'werkte', 'werkten', 'gewerkt')
    )
  )
  for (const key of Object.keys(playing.conjugation)) {
    assertFalse(
      hasReviewedRegularForms({
        ...playing,
        conjugation: { ...playing.conjugation, [key]: null },
      })
    )
  }
  assertFalse(hasReviewedRegularForms({ ...playing, part_of_speech: 'noun' }))
  assertFalse(
    hasReviewedRegularForms({ ...playing, dutch_lemma: 'een rol spelen' })
  )
  assertFalse(hasReviewedRegularForms({ ...playing, conjugation: null }))
  assertFalse(
    hasReviewedRegularForms(
      verb('spelen', 'speelt', 'speelde', 'speelden', 'gespeeld')
    )
  )
})

Deno.test(
  'strong, mixed and modal verbs do not lose their irregularity flag',
  () => {
    for (const entry of [
      verb('lopen', 'loop', 'liep', 'liepen', 'gelopen'),
      verb('zwemmen', 'zwem', 'zwom', 'zwommen', 'gezwommen'),
      verb('bakken', 'bak', 'bakte', 'bakten', 'gebakken'),
      verb('willen', 'wil', 'wilde', 'wilden', 'gewild'),
      verb('willen', 'wil', 'wou', 'wouden', 'gewild'),
    ])
      assertFalse(hasReviewedRegularForms(entry))
  }
)
