import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { anchored } from '../automatic/fresh.mjs'
import { digest } from '../external/select.mjs'

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const selection = read('./selection.json')
const meanings = read('./meanings.json')
const criteria = read('../automatic/criteria.json')
const protocol = read('./protocol.json')
const guard = read('./agreement.json') + ' ' + anchored
export const bandWorker =
  '62cbdfc7aa7bf7c644272563e3ffc4452d9efb4708be5a9f487abdac92f00387'
export const bandProfiles = ['bands-anchor', 'bands-guard', 'bands-focus']
const focus =
  guard +
  ' ' +
  [
    'Toets grensgevallen in twee stappen. Is dit alleen basiswoordenschat voor een concrete dagelijkse routine? Dan kan A2. Anders: kan een zelfstandige leerling dit begrip al nodig hebben om vertrouwde ervaringen, situaties en eenvoudige oorzaken precies te beschrijven? Dan B1.',
    'Kies B2 voor minder frequente precieze beschrijvingen en begrippen uit maatschappelijke discussies, processen en vakoverstijgende teksten die ook buiten een vertrouwd onderwerp begrepen moeten worden. Ook een concreet woord kan B2 zijn. Een herkenbaar leenwoord of een doorzichtige samenstelling is op zichzelf geen reden om lager te schatten.',
    'Vergelijk B1 winst met B2 achteruitgang, B1 overleggen met B2 versterken en B1 indrukwekkend met B2 grondig. Behoud A1-A2 en C1-C2 waar passend.',
  ].join(' ')
function payload({ lemma, pos, article }, format, corrupt, entries) {
  const [en, ru, nl, example, wrongEn, wrongRu] = entries[lemma]
  const meaning = {
    lemma,
    part_of_speech: pos,
    article,
    translations: {
      en: [corrupt === 'en' ? wrongEn : en],
      ru: [corrupt === 'ru' ? wrongRu : ru],
    },
  }
  if (format === 'context')
    Object.assign(meaning, {
      original: lemma,
      expression_type: null,
      examples: [{ nl, en: example, ru: null }],
    })
  return meaning
}
export function variants(row, entries, control) {
  const items = []
  const { lemma, kardamone, cefrNl, half } = row
  const [en, ru, nl, example, wrongEn, wrongRu] = entries[lemma]
  assert.ok([en, ru, nl, example].every(x => typeof x === 'string' && x.trim()))
  if (control) assert.ok(wrongEn && wrongRu)
  for (const format of ['context', 'compact']) {
    for (const corrupt of control ? [null, 'en', 'ru'] : [null]) {
      const meaning = payload(row, format, corrupt, entries)
      items.push({
        id: digest(meaning).slice(0, 16),
        meaning,
        expected: corrupt ? null : kardamone,
        secondary: cefrNl,
        format,
        half,
        corrupt,
        local: false,
      })
    }
  }
  return items
}
export function buildBands(profile) {
  assert.ok(bandProfiles.includes(profile))
  const prompt = {
    'bands-anchor': anchored,
    'bands-guard': guard,
    'bands-focus': focus,
  }[profile]
  const contract = profile === 'bands-anchor' ? 'legacy-eval' : 'agreement-v2'
  const items = selection.rows.flatMap(row =>
    variants(row, meanings, row.kardamone === 'A2')
  )
  assert.equal(new Set(items.map(x => x.id)).size, 144)
  // Never group by target level, source, or whether the translation was replaced.
  items.sort((a, b) => a.id.localeCompare(b.id, 'en'))
  const groups = Array.from({ length: 6 }, (_, i) =>
    items.slice(24 * i, 24 * i + 24)
  )
  return {
    groups,
    prompt,
    contract,
    hash: digest({
      selection,
      criteria,
      protocol,
      bandWorker,
      contract,
      prompt,
      groups,
    }),
  }
}

const frozen = {
  'bands-anchor':
    '6a77a7706b81e63eb50cc5a9e3be84d922722dd85b85c525a266821f23720c83',
  'bands-guard':
    '7f6940f3465bda901cc25707b483f5b25cdb7ade861cd0c982b3ba447c7e8a12',
  'bands-focus':
    '51bc9ed06acce1d92b6e8a45b22716dfcce89623cdbf17e5b1c7492945b42747',
}
export function bandRun(profile) {
  const run = buildBands(profile)
  assert.equal(run.hash, frozen[profile])
  return run
}
