import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { anchored } from '../automatic/fresh.mjs'
import { digest, levels } from './select.mjs'
import { workerHash } from '../baseline.mjs'

const read = name => JSON.parse(readFileSync(new URL(name, import.meta.url)))
const selection = read('./selection.json')
const contexts = read('./contexts.json')
const criteria = read('../automatic/criteria.json')
const protocol = read('./protocol.json')
const conflicts = [
  [
    'bril',
    'de',
    'eyeglasses',
    'автомобильная шина',
    'Ik draag een bril om te lezen.',
    'I wear glasses to read.',
  ],
  [
    'kraai',
    'de',
    'ship',
    'ворона',
    'Een kraai zit op het dak.',
    'A crow is on the roof.',
  ],
  [
    'pijp',
    'de',
    'pipe for water',
    'нотная тетрадь',
    'Het water loopt door een pijp.',
    'The water runs through a pipe.',
  ],
  [
    'kraal',
    'de',
    'legal judgment',
    'бусина',
    'Ze rijgt een kraal aan de draad.',
    'She threads a bead onto the string.',
  ],
  [
    'tong',
    'de',
    'tongue',
    'рыба морской язык',
    'Hij stak zijn tong uit.',
    'He stuck out his tongue.',
  ],
  [
    'schep',
    'de',
    'shovel',
    'порция мороженого',
    'Hij graaft met een schep.',
    'He digs with a shovel.',
  ],
  [
    'kroon',
    'de',
    'royal crown',
    'крона дерева',
    'De boom heeft een brede kroon.',
    'The tree has a broad crown.',
  ],
  [
    'bloem',
    'de',
    'flower',
    'мука для выпечки',
    'Ik zeef de bloem voor het deeg.',
    'I sift the flour for the dough.',
  ],
]
export const method = 'kardamone-cefr-nl-20261214-v1'
export const formats = ['context', 'compact']
const rank = x => digest([method, x.lemma])
const byRank = (a, b) => rank(a).localeCompare(rank(b), 'en')
export function buildExternal(format) {
  assert.ok(formats.includes(format))
  const groups = [[], [], [], []]
  const add = (rows, kind) => {
    rows.sort(byRank).forEach((row, i) => {
      const { lemma, pos, article } = row
      const [en, ru, nl, example] = row.gloss ?? contexts[lemma]
      for (const text of [en, ru, nl, example])
        assert.ok(typeof text === 'string' && text.trim())
      const meaning = {
        lemma,
        part_of_speech: pos,
        article,
        translations: { en: [en], ru: [ru] },
      }
      if (format === 'context')
        Object.assign(meaning, {
          original: lemma,
          expression_type: null,
          examples: [{ nl, en: example, ru: null }],
        })
      // Never derive an ID from a level, list position or human-readable label.
      groups[i % 4].push({
        id: digest(meaning).slice(0, 16),
        meaning,
        kind,
        expected: row.kardamone ?? row.cefrNl ?? null,
        secondary: row.cefrNl ?? null,
        local: false,
      })
    })
  }
  for (const level of levels)
    add(
      selection.rows.filter(x => x.kardamone === level),
      'primary'
    )
  add(
    selection.upper.map(x => ({
      ...x,
      article: x.pos === 'noun' ? 'de' : null,
    })),
    'upper'
  )
  add(
    conflicts.map(([lemma, article, ...gloss]) => ({
      lemma,
      pos: 'noun',
      article,
      gloss,
    })),
    'conflict'
  )
  for (const group of groups) {
    group.sort((a, b) => a.id.localeCompare(b.id, 'en'))
    assert.equal(group.length, 24)
  }
  assert.equal(new Set(groups.flat().map(x => x.meaning.lemma)).size, 96)
  assert.equal(new Set(groups.flat().map(x => x.id)).size, 96)
  const prompt = anchored
  return {
    groups,
    prompt,
    hash: digest({
      method,
      protocol,
      selection,
      groups,
      prompt,
      workerHash,
      criteria,
      format,
    }),
  }
}

const frozen = {
  context: '13ffb0791bdf1c9a79c975995a47213988d246b8047f6ff3cd242b94299e3683',
  compact: 'ce06f880070a92d7432b75f177357ec1d14912d97a23bd47a36c3f7a21e79200',
}
export function externalRun(format) {
  const run = buildExternal(format)
  assert.equal(run.hash, frozen[format])
  return run
}
