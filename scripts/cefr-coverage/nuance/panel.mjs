import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { anchorRun } from '../anchors/panel.mjs'
import { bandWorker } from '../bands/panel.mjs'
import { formats } from '../external/panel.mjs'
import { digest } from '../external/select.mjs'
import { pairs } from './select.mjs'
const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const protocol = read('./protocol.json')
export const entries = read('./selection.json')
export const profiles = ['nuance-base', 'nuance-match', 'nuance-strict']
const strict = [
  'Controleer alle velden afzonderlijk vóór de schatting. Behandel reference_sense als de bedoelde specifieke lezing van dit woord, niet als aanwijzing voor een niveau.',
  'Formuleer stil voor elk van de twee vertalingen én voor het gebruik in de Nederlandse zin apart wat er precies wordt bedoeld. Controleer ook de Engelse zin. Ieder aanwezig onderdeel moet op zichzelf verenigbaar zijn met dezelfde lezing. Als de zin een andere lezing laat zien, verwerp dan het geheel, ook als beide vertalingen perfect overeenkomen.',
  'Hetzelfde onderwerp of een eigenschap die toevallig tegelijk kan gelden is geen synoniem. Let op wat de handeling beoogt, de rol van de betrokkenen en het onderscheid tussen letterlijk en figuurlijk. Een andere toepassing met een ander doel telt als een andere lezing.',
  'Een synoniem of vrije omschrijving van dezelfde betekenis is wél geldig. Geef bij een andere lezing conflict, bij niet op te lossen twijfel uncertain, in beide gevallen met level en confidence null.',
].join(' ')
function cases(pair, withCue) {
  const { lemma, group, original, alternate, paraphrase, reference } = pair
  const entry = entries.find(x => x.lemma === lemma)
  const out = []
  function add(kind, format, translations, example) {
    const [en, ru] = translations
    const value = {
      lemma,
      part_of_speech: entry.pos,
      article: entry.article,
      translations: { en: [en], ru: [ru] },
    }
    if (format === 'context')
      Object.assign(value, {
        original: lemma,
        expression_type: null,
        examples: [{ nl: example[2], en: example[3], ru: null }],
      })
    const meaning = withCue ? { ...value, reference_sense: reference } : value
    out.push({
      id: digest(meaning).slice(0, 16),
      sourceId: digest(value).slice(0, 16),
      kind,
      format,
      group,
      meaning,
    })
  }
  for (const format of formats) {
    add('original', format, original, original)
    add('paraphrase', format, paraphrase, original)
    add('alternate', format, alternate, alternate)
  }
  add('wrong-example', 'context', original, alternate)
  add('wrong-glosses', 'context', alternate, original)
  add('wrong-en', 'compact', [alternate[0], original[1]])
  add('wrong-ru', 'compact', [original[0], alternate[1]])
  return out
}
export function buildNuance(profile) {
  assert.ok(profiles.includes(profile))
  const withCue = profile !== profiles[0]
  const { prompt: base, contract } = anchorRun(
    withCue ? 'anchor-match' : 'anchor-base'
  )
  const prompt = profile === profiles[2] ? base + ' ' + strict : base
  const items = pairs
    .flatMap(x => cases(x, withCue))
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
  assert.equal(new Set(items.map(x => x.id)).size, 240)
  const groups = Array.from({ length: 10 }, (_, i) =>
    items.slice(24 * i, 24 * i + 24)
  )
  return {
    groups,
    prompt,
    contract,
    hash: digest({
      profile,
      protocol,
      entries,
      bandWorker,
      groups,
      prompt,
      contract,
    }),
  }
}
const frozen = {
  'nuance-base':
    '255bb98935baa5483dabaa25ccc9a93f6e9dcea21b04f8cded730c1578ce6f82',
  'nuance-match':
    'e219ce00167a6fb41c461b59aca687e3f366043d3da1000f874d8c5c5b407d57',
  'nuance-strict':
    '9670a10438f80740fd10146e466cc3359e8a776d20d3542412d7d34f3fcc17c3',
}
export function nuanceRun(profile) {
  const result = buildNuance(profile)
  assert.equal(result.hash, frozen[profile])
  return result
}
