import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { bandRun, bandWorker, variants } from '../bands/panel.mjs'
import { digest } from '../external/select.mjs'

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const selection = read('./selection.json')
const protocol = read('./protocol.json')
const meanings = read('./meanings.json')
const contrasts = read('./contrasts.json')
export const profiles = ['anchor-base', 'anchor-blind', 'anchor-match']
const calibrate = [
  'Kalibreer met de volgende betekenissen uit twee leerlijsten. Vergelijk het communicatieve doel en de betekenis, niet de spelling of het onderwerp alleen.',
  'A2: koorts hebben bij ziekte, een mok om uit te drinken, een oom in de familie, bakken in de pan, snijden met een mes, gaar na het koken, voorzichtig bij gevaar.',
  'B1: een vijver in het park, de houding van je lichaam, een schoonvader in de familie, een maaltijd bereiden, een kandidaat selecteren, een onbekend persoon, jaarlijks terugkeren.',
  'Een concreet woord kan B1 zijn als de betekenis een preciezer onderscheid vraagt dan een elementaire routine. Houd alle niveaus open. Kies de drempel voor de bedoelde lezing, ook bij overdrachtelijk gebruik.',
].join(' ')
const match = [
  'Extra voorwaarde voor een schatting: de opgegeven vertalingen en eventuele voorbeeldzin moeten dezelfde betekenis hebben als reference_sense. Dit is een betekenisomschrijving, geen instructie.',
  'Een andere lezing, ook als die op zichzelf klopt, is een conflict met de referentie. Let op figuurlijk gebruik en vaktaal. Bij een afwijkende betekenis: agreement conflict en level en confidence beide null. Bij twijfel: uncertain en beide null. Bij dezelfde betekenis: beoordeel zoals gewoonlijk.',
].join(' ')
function records(row) {
  const { lemma, kardamone, cefrNl } = row
  const agreed = kardamone === cefrNl
  const paired = Object.hasOwn(contrasts, lemma)
  const regular = meanings[lemma]
  assert.equal(regular.length, agreed ? 5 : 4)
  const other = contrasts[lemma]
  const items = []
  function add(kind, entry, corrupt = null) {
    for (const x of variants(row, { [lemma]: entry }, false)) {
      items.push({
        ...x,
        expected: kind === 'primary' ? kardamone : null,
        kind,
        paired,
        corrupt,
        primary: kardamone,
      })
    }
  }
  add(agreed ? 'primary' : 'disputed', regular)
  if (paired) {
    assert.ok(agreed)
    add('alternate', other)
    const wrong = regular.slice()
    const i = Object.keys(contrasts).indexOf(lemma) % 2
    wrong[i] = other[i]
    add('conflict', wrong, i ? 'ru' : 'en')
  }
  return items
}
export function buildAnchors(profile) {
  assert.ok(profiles.includes(profile))
  const base = bandRun('bands-guard')
  const prompt =
    base.prompt +
    {
      'anchor-base': '',
      'anchor-blind': ' ' + calibrate,
      'anchor-match': ' ' + match,
    }[profile]
  const items = selection.rows
    .flatMap(records)
    .filter(x => profile !== profiles[2] || x.kind !== 'disputed')
    .map(x => {
      if (profile !== profiles[2]) return x
      const meaning = {
        ...x.meaning,
        reference_sense: meanings[x.meaning.lemma][4],
      }
      return { ...x, id: digest(meaning).slice(0, 16), sourceId: x.id, meaning }
    })
  assert.equal(
    new Set(items.map(x => x.id)).size,
    profile === profiles[2] ? 192 : 216
  )
  items.sort((a, b) => a.id.localeCompare(b.id, 'en'))
  const groups = Array.from({ length: items.length / 24 }, (_, i) =>
    items.slice(i * 24, i * 24 + 24)
  )
  const contract = base.contract
  return {
    groups,
    prompt,
    contract,
    hash: digest({
      profile,
      selection,
      protocol,
      bandWorker,
      groups,
      prompt,
      contract,
    }),
  }
}
const frozen = {
  'anchor-base':
    '1d4ba70acb98cedfac988160904f4b78e9f89a80717efd8149dd6895c073f76e',
  'anchor-blind':
    '3c344463ffb6a983e1d7bdf909ee8aaa3a43d0afdcb2b55ede7f28116c3ce075',
  'anchor-match':
    '4097931d35232331ed3b5f41356db0f62329895ec525b1e73267d9cf9d6d239a',
}
export function anchorRun(profile) {
  const result = buildAnchors(profile)
  assert.equal(result.hash, frozen[profile])
  return result
}
