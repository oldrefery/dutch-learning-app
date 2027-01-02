import { arrange } from './situations.mjs'
// Reviewed inflections and fixed slots. The model supplies contexts, never
// an answer key. * stands for zero or more visible words. [] is one gap.
const take = 'haal haalt halen'
const groups = {
  noun: 'dienblad neus oog speelplaats touw appel bakker bus bril kaas melk brood',
  verb: {
    aaien: 'aai aait aaien',
    zwaaien: 'zwaai zwaait zwaaien',
    bellen: 'bel belt bellen',
    betalen: 'betaal betaalt betalen',
    drinken: 'drink drinkt drinken',
    dansen: 'dans danst dansen',
    verkopen: 'verkoop verkoopt verkopen',
    koken: 'kook kookt koken',
  },
  modifier: 'duur goedkoop warm samen graag',
  phrase: {
    'boodschappen doen': ['doe doet doen', '* [boodschappen] *'],
    'afscheid nemen': ['neem neemt nemen', '* afscheid [van] *'],
    'contant betalen': ['betaal betaalt betalen', '* [contant] *'],
    'de trein halen': [take, '* de [trein] *'],
    'een examen halen': [take, '* een [examen] *'],
    'een fooi geven': ['geef geeft geven', '* een [fooi] *'],
    'een geheim verklappen': [
      'verklap verklapt verklappen',
      '* een [geheim] *',
    ],
    'een vraag stellen': ['stel stelt stellen', '* een vraag [aan] *'],
    'zin hebben in': ['heb heeft hebben', '* zin [in] *'],
    'rekening houden met': ['houd/hou houdt houden', '* rekening [met] *'],
    'zich zorgen maken': ['maak maakt maken', '@ * [zorgen] over *'],
    'aan de beurt zijn': ['ben is zijn', '* aan de [beurt] *'],
  },
  reflexive: {
    'zich haasten': ['haast haast haasten', '[@] *'],
    'zich vervelen': ['verveel verveelt vervelen', '[@] *'],
    'zich ontspannen': ['ontspan ontspant ontspannen', '[@] *'],
    'zich concentreren': [
      'concentreer concentreert concentreren',
      '@ * [op] *',
    ],
    'zich schamen': ['schaam schaamt schamen', '@ * [voor] *'],
    'zich ergeren': ['erger ergert ergeren', '@ * [aan] *'],
    'zich inschrijven': ['schrijf schrijft schrijven', '@ * [in]'],
  },
  separable: {
    afhalen: take,
    meenemen: 'neem neemt nemen',
    opstaan: 'sta staat staan',
    wegbrengen: 'breng brengt brengen',
    inpakken: 'pak pakt pakken',
    uitrusten: 'rust rust rusten',
  },
}
export const targets = Object.entries(groups).flatMap(([group, list]) =>
  (typeof list === 'string' ? list.split(' ') : Object.keys(list)).map(
    lemma => ({ lemma, group })
  )
)
export function patterns(w) {
  if (['noun', 'modifier'].includes(w.group)) return
  const entry = groups[w.group][w.lemma]
  const [verbs, tail] = Array.isArray(entry)
    ? entry
    : [
        entry,
        w.group === 'separable'
          ? '* [' + w.prefix + ']'
          : w.prep
            ? '* [' + w.prep + '] *'
            : '*',
      ]
  return ['ik', 'hij', 'wij'].map((subject, i) =>
    arrange(
      w,
      subject +
        ' [' +
        verbs.split(' ')[i] +
        '] ' +
        tail.replace('@', ['me', 'zich', 'ons'][i]),
      i
    )
  )
}
