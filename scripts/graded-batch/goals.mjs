import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { targets } from '../grammar-bank/requests.mjs'
export const version = '7.4.0'
export function stable(value) {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map(k => [k, v[k]])
        )
      : v
  )
}
export const hash = v => createHash('sha256').update(stable(v)).digest('hex')
const pins = JSON.parse(readFileSync(new URL('sources.json', import.meta.url)))
// Human-specified constraints on missing contexts. Never use as release reserves.
const groups = [
  [
    'wait',
    'A1.1',
    'wachten',
    'prepositions',
    'op',
    'naar',
    'wachten + object',
    'an exam result|guests at home|hot soup at a cafe',
  ],
  [
    'think',
    'A1.1',
    'denken',
    'prepositions',
    'aan',
    'naar',
    'think of a particular person or thing, not an opinion',
    'a birthday|a person at sea|a house key',
  ],
  [
    'love',
    'A1.1',
    'houden',
    'prepositions',
    'van',
    'op',
    'houden meaning love',
    'a pet|the sound of rain|reading in bed',
  ],
  [
    'ring',
    'A1.2',
    'aanbellen',
    'separable',
    'bel aan',
    'belt aan',
    'present, ik, split verb',
    'visiting grandma|collecting a parcel|a neighbour at night',
  ],
  [
    'read',
    'A1.2',
    'lezen',
    'perfect',
    'heb gelezen',
    'ben gelezen',
    'ik, perfectum',
    'a letter from home|instructions on food|a scary story',
  ],
  [
    'buy',
    'A1.2',
    'kopen',
    'perfect',
    'heeft gekocht',
    'is gekocht',
    'perfectum, singular third person',
    'a bicycle for school|bread at dawn|flowers as a gift',
  ],
  [
    'puppy',
    'A2.1',
    'hond',
    'diminutive',
    'hondje',
    'hondtje',
    'use the diminutive noun',
    'sleep under a chair|a walk in the park|stealing cheese',
  ],
  [
    'login',
    'A2.1',
    'inloggen',
    'imperative separable',
    'log in',
    'logt in',
    'imperative singular, split verb',
    'at school|before a payment|with a password',
  ],
  [
    'see',
    'A2.2',
    'zien',
    'past',
    'zag',
    'ziet',
    'ik, imperfectum',
    'a fox at dusk|a film with a friend|a mistake on a receipt',
  ],
  [
    'satisfied',
    'B1.1',
    'tevreden',
    'prepositions',
    'met',
    'naar',
    'tevreden met, select context excluding over or give both as valid',
    'a modest wage|the current arrangement|a single slice of cake',
  ],
  [
    'when',
    'B1.2',
    'komen',
    'temporal subordinate past inversion',
    'toen',
    'als',
    'gap temporal conjunction for a single event in the past, include kwam',
    'visitor at the door|start of a storm|an ambulance and a crowd',
  ],
  [
    'received',
    'B1.3',
    'ontvangen',
    'passive perfect',
    'wordt ontvangen',
    'worden ontvangen',
    'simple present passive, singular inanimate subject',
    'a digital invoice|a radio signal|a donation at a charity',
  ],
  [
    'feature',
    'B2.1',
    'zich kenmerken',
    'formal reflexive prepositions',
    'door',
    'met',
    'formal, kenmerkt zich + characteristic',
    'architecture and symmetry|a style of writing|regional climate',
  ],
  [
    'move',
    'B2.2',
    'verhuizen',
    'tenseContrast past perfect pluperfect temporal subordinate',
    'was verhuisd',
    'had verhuisd',
    'past before another past, singular, main clause gaps not adjacent, subordinate past event',
    'a letter to the old address|a change of school|a visit from a friend',
  ],
  [
    'idiom',
    'B2.3',
    'het zwarte schaap',
    'nuance adjective',
    'zwarte',
    'zwart',
    'figurative outcast, gap adjective inside fixed expression',
    'in a family|in a sports team|among colleagues',
  ],
]
const hard = [
  [
    'agreement',
    'A1.1',
    'werken',
    'present',
    'werkt',
    'werk',
    'present hij, distinct from changing workplace in Jij werkt in een hotel',
  ],
  [
    'telephone',
    'A1.2',
    'opbellen',
    'separable',
    'bel op',
    'belt op',
    'ik, split opbellen, contact a taxi company by telephone, idiomatic English',
  ],
  [
    'motion',
    'A1.2',
    'fietsen',
    'perfect',
    'heb gefietst',
    'ben gefietst',
    'ik, cycling as exercise, not merely a new duration',
  ],
  [
    'children',
    'A1.1',
    'kind',
    'plural',
    'kinderen',
    'kinden',
    'plural noun, no adjectives or comparison',
  ],
  [
    'feeling',
    'A2.2',
    'zich voelen',
    'reflexive',
    'zich',
    'je',
    'hij feels happy, gap reflexive pronoun',
  ],
]
function create([goal, step, lemma, skills, key, bad, focus], role, context) {
  const source = pins.find(r => r.lemma === lemma)
  assert(source)
  return {
    id: goal + '-' + role,
    goal,
    step,
    source,
    skills: skills.split(' '),
    key: key.split(' '),
    bad: bad.split(' '),
    focus,
    role,
    context,
  }
}
export const items = [
  ...groups.flatMap(g =>
    g[7]
      .split('|')
      .map((context, i) =>
        create(g, ['lesson', 'independent', 'transfer'][i], context)
      )
  ),
  ...hard.map(g => create(g, 'challenge', targets.find(t => t[0] === g[0])[2])),
]
assert.equal(new Set(items.map(i => i.id)).size, 50)
assert.equal(new Set(items.map(i => i.step)).size, 10)
assert.equal(pins.length, new Set(items.map(i => i.source.lemma)).size)
export function sourcesMatch(rows) {
  return pins.every(p =>
    rows.some(
      r =>
        r.lemma === p.lemma && r.ru === p.ru && r.en === p.en && r.pin === p.pin
    )
  )
}
export function sourcesQuery() {
  const names = pins.map(p => {
    assert.match(p.lemma, /^[a-z ]+$/)
    return "'" + p.lemma + "'"
  })
  return `select r.content->>'dutch_lemma' lemma,r.content#>>'{translations,ru,0}' ru,
  r.content#>>'{translations,en,0}' en,encode(sha256(convert_to(h.entry_id::text||'|'||h.revision_id::text||'|'||r.content_sha256,'UTF8')),'hex') pin
 from public.dictionary_entry_heads h join public.dictionary_entries d using(entry_id)
 join public.dictionary_revisions r using(entry_id,revision_id)
 where d.state='published' and d.language_code='nl' and r.review_status='published'
 and r.content->>'dutch_lemma' in (${names})`
}
