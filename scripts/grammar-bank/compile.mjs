import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { topicKeys } from '../../packages/domain/src/learning-scope.ts'
import { presentBank } from '../../packages/domain/src/present-bank.ts'
import { prepositionCatalog } from '../../packages/domain/src/preposition-catalog.ts'
import {
  choices,
  conditions,
  groups,
  paradigms,
  prerequisites,
} from './forms.mjs'
const pins = JSON.parse(
  readFileSync(new URL('./pins.json', import.meta.url), 'utf8')
)
const hash = value =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex')
const key = s =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}]+/gu, ' ')
    .trim()
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const digest = /^[a-f0-9]{64}$/
const bankReserves = [
  ...presentBank.map(g => g.reserve[0].replace('___', g.answer)),
  ...prepositionCatalog.flatMap(g =>
    g.reserve.map(x => x.replace('___', g.answer))
  ),
].map(key)

function pair(ru, en) {
  assert.match(ru, /[а-яё]/iu)
  assert.match(en, /[a-z]/i)
  for (const line of [ru, en]) {
    assert(line.trim() === line && line.length <= 230 && !/[<>_{}]/u.test(line))
  }
  return { ru, en }
}
function verifyForms(pin, code, answers, nl) {
  const a = answers[0],
    forms = pin.forms
  if (pin.pos === 'verb') assert(forms?.present)
  if (code === 'article') assert.equal(a[0], pin.article)
  if (code === 'plural') assert.equal(a[0], pin.plural)
  if (code === 'prep') assert.equal(a[0], pin.prep)
  if (code === 'past') assert.equal(a[0], forms.simple_past)
  if (code === 'pastPlural') assert.equal(a[0], forms.simple_past_plural)
  if (code === 'ik' && pin.reflexive !== 'true')
    assert.equal(a.join(' '), forms.present)
  if (code === 'inv2') {
    assert.equal(a[0], forms.present)
    assert(nl.includes('] jij '))
  }
  if (code === 'inv3') assert.match(nl, /\] (hij|mijn zus)/)
  if (pin.separable === 'true') {
    assert.equal(a.length, 2)
    assert.equal(a[1], forms.present.split(' ')[1])
    assert(nl.endsWith('[' + a[1] + '].'))
  }
  if (pin.reflexive === 'true') {
    const [subject, finite, pronoun] = nl.split(' ')
    assert.deepEqual(
      [subject, finite, pronoun],
      {
        ik: ['Ik', 'voel', '[me]'],
        jij: ['Jij', 'voelt', '[je]'],
        hij: ['Hij', 'voelt', '[zich]'],
      }[code]
    )
  }
  if (
    [
      'before',
      'beforePlural',
      'activity',
      'destination',
      'arrival',
      'passive',
      'passivePlural',
    ].includes(code)
  ) {
    assert.equal(a[1], forms.past_participle)
    assert(nl.endsWith('[' + a[1] + '].'))
  }
  if (['activity', 'destination', 'arrival'].includes(code)) {
    assert.equal(nl.includes(' naar '), code !== 'activity')
  }
  if (['will', 'would', 'wouldPlural'].includes(code))
    assert.equal(a[1], pin.lemma)
}

function compile(row, sources) {
  const [
    id,
    lemma,
    target,
    needs,
    ruleRu,
    ruleEn,
    instructionRu,
    instructionEn,
    ...contexts
  ] = row
  const pin = sources[lemma]
  assert(pin?.lemma === lemma && pin.gloss.ru && pin.gloss.en, id)
  assert.match(pin.entry_id, uuid)
  assert.match(pin.revision_id, uuid)
  assert.match(pin.content_sha256, digest)
  const group = Object.keys(groups).find(k => groups[k].includes(id))
  assert(
    group &&
      topicKeys.includes(target) &&
      needs.every(x => topicKeys.includes(x) && x !== target),
    id
  )
  assert(
    (prerequisites[target] ?? []).every(k => needs.includes(k)),
    id
  )
  assert.equal(contexts.length, 3)
  assert.equal(new Set(contexts.map(c => c[0])).size, 3)
  const rule = pair(ruleRu, ruleEn)
  const instruction = pair(instructionRu, instructionEn)
  const tasks = contexts.map(([scene, code, nl, ru, en, bad], i) => {
    assert.match(scene, /^[a-z-]+$/)
    const raw = paradigms[lemma]?.[code]
    assert(raw, id + ' missing form ' + code)
    const answers = raw.split('|').map(v => v.split(' '))
    const captured = Array.from(nl.matchAll(/\[([a-z]+)\]/gi), m =>
      m[1].toLowerCase()
    )
    assert.deepEqual(captured, answers[0], id)
    assert(
      answers.every(
        tuple => tuple.length === captured.length && tuple.length <= 2
      )
    )
    assert.equal(bad.split(' ').length, captured.length)
    assert(!answers.some(a => key(a.join(' ')) === key(bad)), id)
    const prompt = nl.replace(/\[[a-z]+\]/gi, '___')
    assert(
      !/[\[\]<>]/.test(prompt) && !nl.includes('_') && /[?.!]$/.test(prompt)
    )
    assert(!bankReserves.includes(key(nl)), id + ' uses existing reserve')
    verifyForms(pin, code, answers, nl)
    const options = i === 0 ? choices[id] : undefined
    if (options) {
      assert.equal(new Set(options).size, options.length)
      assert.equal(answers.length, 1)
      assert(options.includes(captured[0]) && options.includes(bad))
    }
    return {
      scene,
      form: code,
      condition: conditions[code] ?? code,
      prompt,
      cue: pair(ru, en),
      answers,
      options,
    }
  })
  const entry = {
    id,
    group,
    target,
    needs,
    openOnly: id === 'count',
    pin,
    rule,
    instruction,
    ruleVersion: hash(rule),
    translationVersion: hash(tasks.map(t => t.cue)),
    tasks,
  }
  // A change to a prerequisite, negative control, translation or source invalidates review.
  return { ...entry, edition: hash(['grammar-v1', entry, contexts]) }
}

export function inspect(rows, sources = pins) {
  const entries = rows.map(r => compile(r, sources))
  assert.equal(entries.length, new Set(entries.map(e => e.id)).size)
  const lines = entries.flatMap(e =>
    e.tasks.map((t, i) => ({
      role: i,
      scene: t.scene,
      text: key(t.answers[0].reduce((s, a) => s.replace('___', a), t.prompt)),
    }))
  )
  assert.equal(lines.length, new Set(lines.map(l => l.text)).size)
  for (const a of lines.filter(l => l.role === 2)) {
    const tokens = a.text.split(' ')
    for (const b of lines) {
      if (a === b) continue
      const other = b.text.split(' ')
      assert(
        tokens.length !== other.length ||
          tokens.filter((w, i) => w !== other[i]).length > 1,
        'near reserve ' + a.text
      )
    }
  }
  return entries
}
export function publish(entries, decisions) {
  return entries.filter(e => {
    const decision = decisions[e.id]
    if (!decision || ['withdrawn', 'draft'].includes(decision.state))
      return false
    assert.equal(decision.state, 'published')
    assert.equal(decision.edition, e.edition, 'review required for ' + e.id)
    assert(
      decision.reason?.trim() && decision.reviewedOn?.match(/^\d{4}-\d\d-\d\d$/)
    )
    return true
  })
}
