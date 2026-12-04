import { getMnemonicIllustration } from '../mnemonicIllustrations'

describe('bundled review illustrations', () => {
  it.each([
    'het zwarte schaap',
    'de sleutel',
    'het huis',
    'de tafel',
    'de afspraak',
    'wachten op',
    'luisteren naar',
    'de draad kwijt zijn',
    'de kat uit de boom kijken',
    'het regent pijpenstelen',
  ])('has an illustration and description for %s', dutch_lemma => {
    expect(
      getMnemonicIllustration({ dutch_lemma, article: null, preposition: null })
    ).toEqual(
      expect.objectContaining({
        source: expect.anything(),
        description: expect.any(String),
      })
    )
  })

  it('uses the same asset when the article is stored separately', () => {
    const storedArticle = { article: 'het', preposition: null } as const
    const illustration = getMnemonicIllustration({
      ...storedArticle,
      dutch_lemma: 'zwarte schaap',
    })
    expect(illustration).toBeDefined()
    expect(
      getMnemonicIllustration({
        ...storedArticle,
        dutch_lemma: ' Het  zwarte schaap! ',
      })
    ).toEqual(illustration)
  })

  it('supports starter pack verbs with a separately stored preposition', () => {
    const verb = { article: null, preposition: 'naar' }
    const illustration = getMnemonicIllustration({
      ...verb,
      dutch_lemma: 'luisteren',
    })
    expect(illustration).toBeDefined()
    expect(
      getMnemonicIllustration({ ...verb, dutch_lemma: 'luisteren naar' })
    ).toEqual(illustration)
    expect(
      getMnemonicIllustration({
        ...verb,
        dutch_lemma: 'luisteren',
        preposition: null,
      })
    ).toEqual(illustration)
    expect(
      getMnemonicIllustration({
        ...verb,
        dutch_lemma: 'luisteren',
        preposition: 'op',
      })
    ).toBeUndefined()
  })

  it('keeps vocabulary outside the trial on the regular image path', () => {
    expect(
      getMnemonicIllustration({
        dutch_lemma: 'stoel',
        article: 'de',
        preposition: null,
      })
    ).toBeUndefined()
  })
})
