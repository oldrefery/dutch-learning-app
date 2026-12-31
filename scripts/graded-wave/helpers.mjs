// Compile reviewed *visible* inflections to dictionary lookups. A rule is
// tied to the scene's grammar. Unknown spellings stay literal, never stem by
// suffix (e.g. markt). The missing answer is never a vocabulary prerequisite.
const present = new Map(
  (
    'denkt:denken droomt:dromen staat:staan gaat:gaan komt:komen koopt:kopen ' +
    'vraagt:vragen zegt:zeggen werkt:werken maakt:maken zoekt:zoeken leest:lezen ' +
    'geeft:geven vertelt:vertellen luistert:luisteren slaapt:slapen draagt:dragen ' +
    'ontvangt:ontvangen helpt:helpen ziet:zien kijkt:kijken vindt:vinden ' +
    'stuurt:sturen drinkt:drinken doet:doen kent:kennen houdt:houden ' +
    'leert:leren schrijft:schrijven wacht:wachten brengt:brengen blijft:blijven ' +
    'verkoopt:verkopen belt:bellen bestelt:bestellen woont:wonen ' +
    'hoort:horen'
  )
    .split(' ')
    .map(pair => pair.split(':'))
)
const compounds = [
  ['zich aankleden', 'kleed kleedt kleden', 'separable'],
  ['zich scheren', 'scheer scheert scheren', 'reflexive'],
  ['zich voelen', 'voel voelt voelen', 'reflexive'],
  ['zich bezighouden', 'houdt bezig bezighouden', 'separable'],
  ['zich kenmerken', 'kenmerkt kenmerken', 'reflexive'],
  ['aanbellen', 'bel belt bellen', 'separable'],
  ['aanbellen', 'aanbelde', 'past'],
  ['het zwarte schaap', 'zwarte', 'adjective'],
  ['op zijn tandvlees lopen', 'loopt liep', 'nuance'],
]
export function canonicalHelpers(prompt, skills, lemma) {
  const tokens =
    prompt
      .normalize('NFC')
      .toLowerCase()
      .match(/[\p{L}\p{M}]+/gu) ?? []
  const known = new Set(skills)
  return [
    ...new Set(
      tokens.map(w => {
        for (const [root, forms, skill] of compounds)
          if (
            root === lemma &&
            known.has(skill) &&
            forms.split(' ').includes(w)
          )
            return root
        if (known.has('present') && present.has(w)) return present.get(w)
        return w
      })
    ),
  ]
}
