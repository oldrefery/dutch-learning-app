import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import {
  canonicalizeCefrInput,
  canonicalizeJson,
  parseDictionaryContent,
  CEFR_LEVELS,
} from '../../../packages/domain/src/shared-dictionary.ts'
import { REQUIRED_SLICES } from '../../../supabase/functions/_shared/cefr-calibration/fixture.ts'
import { sample } from '../sample.mjs'

const read = path =>
  JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const hash = text => createHash('sha256').update(text).digest('hex')
const previous = ['teacher-scope', 'blind-review'].flatMap(name =>
  read(
    '../../../docs/tasks/shared-dictionary-cefr/evidence/D11-' +
      name +
      '-packet-20261004.json'
  ).items.map(x => x.content.dutch_lemma)
)
const normalize = s =>
  s
    .normalize('NFC')
    .trim()
    .toLowerCase()
    .replace(/\s+/gu, ' ')
    .replace(/^(?:de|het|zich) /u, '')
const used = new Set(
  [...previous, ...sample.map(x => x.meaning.lemma)].map(normalize)
)
export const previouslySeen = lemma => used.has(normalize(lemma))
export const revision = 'nl-review-20261214-v1'
export function contentFor(x) {
  const content = {
    dutch_lemma: x.lemma,
    dutch_original: x.form ?? x.lemma,
    part_of_speech: x.pos,
    article: x.article,
    translations: { en: [].concat(x.gloss), ru: [] },
    examples: x.nl == null ? [] : [{ nl: x.nl, en: x.en, ru: null }],
    is_irregular: false,
    is_reflexive: x.reflexive ?? false,
    is_expression: x.pos === 'expression',
    expression_type: x.pos === 'expression' ? 'idiom' : null,
    is_separable: !!x.prefix,
    prefix_part: x.prefix ?? null,
    root_verb: x.root ?? null,
    plural: x.form ?? null,
    register: null,
    synonyms: [],
    antonyms: [],
    conjugation: null,
    preposition: null,
    analysis_notes: null,
    usage_notes: null,
    image_url: null,
    tts_url: null,
  }
  const parsed = parseDictionaryContent(content)
  assert.ok(parsed.success, 'Invalid meaning ' + x.lemma)
  return parsed.data
}

// No placeholder CEFR labels. Only independently reviewed data belongs in a qualification fixture.
export function build(rows = read('./meanings.json')) {
  const families = new Map(),
    digests = new Set(),
    sources = new Set()
  const counts = {}
  for (const name of ['calibration', 'held_out'])
    counts[name] = Object.fromEntries(REQUIRED_SLICES.map(x => [x, 0]))
  const items = rows
    .map(x => {
      const family = normalize(x.lemma)
      assert.ok(!used.has(family), 'Previously seen family ' + family)
      assert.ok(['calibration', 'held_out'].includes(x.split))
      assert.ok(
        !families.has(family) || families.get(family) === x.split,
        'Family crosses splits'
      )
      families.set(family, x.split)
      assert.ok(
        x.slices.length > 0 && new Set(x.slices).size === x.slices.length
      )
      for (const slice of x.slices) {
        assert.ok(REQUIRED_SLICES.includes(slice))
        counts[x.split][slice]++
      }
      if (x.source !== null) {
        assert.match(x.source, /^[a-f0-9]{64}$/)
        assert.ok(!sources.has(x.source), 'Repeated published revision')
        sources.add(x.source)
      }
      const content = contentFor(x)
      const input_sha256 = hash(canonicalizeCefrInput(content))
      assert.ok(!digests.has(input_sha256), 'Repeated meaning')
      digests.add(input_sha256)
      return { id: input_sha256.slice(0, 12), input_sha256, content }
    })
    .sort((a, b) => a.id.localeCompare(b.id, 'en'))
  assert.equal(new Set(items.map(x => x.id)).size, items.length)
  for (const [split, coverage] of Object.entries(counts)) {
    assert.equal(rows.filter(x => x.split === split).length, 32)
    assert.ok(
      Object.values(coverage).every(n => n >= 2),
      'Missing coverage in ' + split
    )
  }
  const packet = { revision, items }
  return {
    packet: { ...packet, sha256: hash(canonicalizeJson(packet)) },
    manifest: {
      source_sha256: hash(canonicalizeJson(rows)),
      counts,
      families: families.size,
      published: sources.size,
      qualified: false,
    },
  }
}

// A valid return is still a reviewer's statement, never a deployment approval.
export function validateReturn(raw, packet = build().packet) {
  assert.equal(raw.revision, packet.revision)
  assert.equal(raw.sha256, packet.sha256)
  assert.ok(typeof raw.reviewer === 'string' && raw.reviewer.trim())
  assert.ok(
    /^\d{4}-\d{2}-\d{2}$/.test(raw.date) &&
      new Date(raw.date).toISOString().slice(0, 10) === raw.date
  )
  assert.equal(raw.blind, true, 'Prior exposure not excluded')
  assert.equal(raw.answers.length, packet.items.length)
  const expected = new Map(packet.items.map(x => [x.id, x.input_sha256]))
  let unresolved = 0
  for (const answer of raw.answers) {
    assert.ok(expected.has(answer.id), 'Unknown or duplicate ID')
    assert.equal(answer.input_sha256, expected.get(answer.id))
    expected.delete(answer.id)
    assert.ok(
      [...CEFR_LEVELS, 'abstain', 'unsure'].includes(answer.choice),
      'Missing or invalid choice'
    )
    assert.ok(
      typeof answer.reason === 'string' && answer.reason.trim(),
      'Missing reason'
    )
    if (answer.choice === 'unsure') unresolved++
    else
      assert.ok(
        typeof answer.source === 'string' && answer.source.trim(),
        'Missing evidence'
      )
  }
  return { answers: raw.answers.length, unresolved, qualified: false }
}

// Keep individual ratings and reviewer identifiers out of CLI output.
export function compareReturns(a, b, packet = build().packet) {
  validateReturn(a, packet)
  validateReturn(b, packet)
  assert.notEqual(
    normalize(a.reviewer),
    normalize(b.reviewer),
    'Reviewer codes must differ'
  )
  const second = new Map(b.answers.map(row => [row.id, row.choice]))
  const unresolved = [],
    disagreements = []
  for (const { id, choice } of a.answers) {
    const other = second.get(id)
    if ([choice, other].includes('unsure')) unresolved.push(id)
    else if (choice !== other) disagreements.push(id)
  }
  return {
    agreed: packet.items.length - unresolved.length - disagreements.length,
    unresolved,
    disagreements,
    qualified: false,
  }
}

// For the review custodian. Check the complete forms, then expose only
// aggregate calibration counts to the developer. Agreement is not adjudication.
export function calibrationSummary(a, b) {
  const rows = read('./meanings.json')
  const { packet, manifest } = build(rows)
  assert.deepEqual(
    { revision: packet.revision, packet_sha256: packet.sha256, ...manifest },
    read('./manifest.json')
  )
  compareReturns(a, b, packet)
  const choices = data =>
    new Map(data.answers.map(x => [x.input_sha256, x.choice]))
  const first = choices(a),
    second = choices(b)
  const families = new Map(CEFR_LEVELS.map(level => [level, new Set()]))
  const counts = Object.fromEntries(CEFR_LEVELS.map(level => [level, 0]))
  let unresolved = 0,
    disagreements = 0,
    abstentions = 0
  for (const row of rows.filter(x => x.split === 'calibration')) {
    const key = hash(canonicalizeCefrInput(contentFor(row)))
    const left = first.get(key),
      right = second.get(key)
    if ([left, right].includes('unsure')) unresolved++
    else if (left !== right) disagreements++
    else if (left === 'abstain') abstentions++
    else {
      families.get(left).add(normalize(row.lemma))
      counts[left]++
    }
  }
  return {
    revision: packet.revision,
    split: 'calibration',
    qualified: false,
    unresolved,
    disagreements,
    abstentions,
    agreements: Object.fromEntries(
      CEFR_LEVELS.map(level => [
        level,
        { items: counts[level], families: families.get(level).size },
      ])
    ),
  }
}
