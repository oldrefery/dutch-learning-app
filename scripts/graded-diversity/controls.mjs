import { controls as first } from '../graded-batch/contexts.mjs'
import { combined } from '../graded-contexts/recheck.mjs'
import { hash } from '../graded-batch/goals.mjs'
import { compare } from './events.mjs'

const single =
  'agreement motion wait telephone children buy write wait motion agreement telephone children'.split(
    ' '
  )
const multi =
  'wait telephone buy see write agreement open wear find stop play build'.split(
    ' '
  )
const legacy = [
  ...first.map(([a, b, label], n) => [single[n], [a], b, label]),
  ...combined.map(([a, b, label], n) => [
    multi[Math.floor(n / 2)],
    a,
    b,
    label,
  ]),
]

// Novel sentences exercise the controlled vocabulary on both nearest and
// non-nearest collisions. No control is used as a model example.
const probes = [
  [
    'wait',
    'Ik wacht op mijn bestelling.',
    'Wij wachten op de metro.',
    'De reiziger wacht op de pont.',
    'De firma wacht op een vergunning.',
  ],
  [
    'love',
    'Wij houden van een kat.',
    'Ik hou van een liedje met gitaar.',
    'De muzikant houdt van opera.',
    'Mijn vriend houdt van hockey.',
  ],
  [
    'ring',
    'Hij belt voor de collecte aan.',
    'Ik bel aan bij opa.',
    'De student belt aan voor een inzameling.',
    'Zij belt aan vanwege een gaslek.',
  ],
  [
    'read',
    'Ik heb het menu gelezen.',
    'Hij heeft het etiket gelezen.',
    'Wij hebben de handleiding gelezen.',
    'Zij heeft de vertrektijd gelezen.',
  ],
  [
    'buy',
    'Jij koopt een jurk.',
    'Het kind koopt kaas.',
    'Ik koop een mantel in de stad.',
    'De ondernemer koopt een octrooi.',
  ],
  [
    'login',
    'Log in met je gezichtsscan.',
    'Log op je telefoon in voor een boeking.',
    'Log in met een pincode.',
    'Log in voor je examenresultaten.',
  ],
  [
    'see',
    'Ik zag een vogel in het riet.',
    'Zij zag een vergissing in de opgave.',
    'Hij zag een hert in de verte.',
    'De keeper zag de strafschop.',
  ],
  [
    'satisfied',
    'We zijn tevreden over de bediening.',
    'Ik ben tevreden met mijn salaris.',
    'Zij is tevreden over de service.',
    'De boer is tevreden met de oogst.',
  ],
  [
    'agreement',
    'De printer werkt.',
    'De pil werkt snel.',
    'De koelkast werkt uitstekend.',
    'Mijn broer werkt als vrijwilliger.',
  ],
  [
    'telephone',
    'Zij belt haar broer op.',
    'Ik bel de taxi op.',
    'Ik bel mijn zus morgen op.',
    'De buurman belt de politie op.',
  ],
  [
    'motion',
    'Ik fiets een uur.',
    'Ik fiets naar school.',
    'Ik heb twintig minuten gefietst.',
    'Zij fietst voor een sponsoractie.',
  ],
  [
    'feeling',
    'Wij voelen ons gelukkig.',
    'Ik voel me veilig.',
    'Het meisje voelt zich blij.',
    'De reiziger voelt zich duizelig.',
  ],
].flatMap(([goal, a, b, same, different]) => [
  [goal, [a, b], same, 'repeat'],
  [goal, [b, a], different, 'distinct'],
])
const unknown = [
  ['wait', ['Ik wacht op de trein.'], 'Ik wacht op hem.'],
  ['wait', ['Ik wacht op de trein.'], 'Ik wacht op hulp bij de bus.'],
  ['wait', ['Ik wacht daar.'], 'Ik wacht op mijn bezoekers.'],
  ['read', ['Ik heb gisteren gelezen.'], 'Ik heb de krant gelezen.'],
  ['see', ['Ik zag een vogel.'], 'Ik zag het.'],
  ['buy', ['Ik koop een jas.'], 'Ik koop een jas en een fiets.'],
  ['unknown', ['De bal rolt.'], 'Het wiel rolt.'],
  ['login', [], 'Log in met je wachtwoord.'],
].map(([goal, prior, line]) => [goal, prior, line, 'unsure'])
export function calibrate() {
  const tests = [...legacy, ...probes, ...unknown]
  const results = tests.map(([goal, prior, line, expected]) => {
    const standard = compare(goal, prior, line)
    const reversed = compare(goal, [...prior].reverse(), line)
    return {
      expected,
      found: standard.label,
      stable: standard.label === reversed.label,
    }
  })
  const groups = {
    legacy: legacy.length,
    probes: probes.length,
    unknown: unknown.length,
  }
  const failures = results.flatMap((r, n) =>
    r.found === r.expected && r.stable ? [] : [n]
  )
  return { groups, digest: hash(tests), failures, passed: !failures.length }
}
