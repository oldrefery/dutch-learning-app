import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  published,
  curriculum,
  presentBank,
  prepositionCatalog,
} from '../exercise-coverage/domain.mjs'
import { hidden, repeats } from '../graded-eval/checks.mjs'
import { hash } from '../graded-batch/goals.mjs'

const read = file =>
  readFileSync(new URL('../exercise-coverage/' + file, import.meta.url), 'utf8')
export const roles = ['lesson', 'independent', 'transfer']
export const languages = ['ru', 'en']
export const goals = read('wave.txt')
  .trim()
  .split('\n')
  .flatMap(line => {
    const [step, old, ...next] = line.split('|')
    return [
      ...old
        .split(' ')
        .filter(Boolean)
        .map(goal => {
          const g = published.find(g => g.id === goal)
          return { step, goal, lemma: g.pin.lemma, legacy: g.pin.entry_id }
        }),
      ...next.map(k => ({
        step,
        goal: k.replace(/[ #]/g, '-'),
        lemma: k.split('#')[0],
      })),
    ]
  })
assert.equal(new Set(goals.map(g => g.goal)).size, 80)
export function sourcesSQL() {
  const ids = published.map(g => {
    assert.match(g.pin.entry_id, /^[a-f0-9-]{36}$/)
    return "'" + g.pin.entry_id + "'"
  })
  return read('public.sql')
    .replaceAll(
      'r.content AS c',
      'r.content_sha256 as content_hash,r.content AS c'
    )
    .replace('WHERE c->>', 'WHERE h.entry_id in (' + ids + ') OR c->>')
    .replace('SELECT source,', 'SELECT source, content_hash,')
    .replace("CASE WHEN source='pack' THEN", 'CASE WHEN true THEN')
}
const fill = (s, keys) => keys.reduce((p, k) => p.replace('___', k), s)
export const active = [
  ...published.flatMap(g =>
    g.tasks.flatMap(t => t.answers.map(a => fill(t.prompt, a)))
  ),
  ...presentBank.flatMap(g =>
    [g.learn, g.repeat, g.reserve].map(t => fill(t[0], [g.answer]))
  ),
  ...prepositionCatalog.flatMap(g =>
    [...g.examples.map(x => x[1]), ...g.reserve].map(p => fill(p, [g.answer]))
  ),
]
export function parse(nl) {
  const answer = [...nl.matchAll(/\[([\p{L}]+)\]/gu)].map(m => m[1])
  const prompt = nl.replace(/\[\p{L}+\]/gu, '___')
  assert(
    answer.length >= 1 &&
      answer.length <= 2 &&
      !/[\[\]<>\p{C}]/u.test(prompt) &&
      !nl.includes('_')
  )
  return { prompt, answer, line: fill(prompt, answer) }
}
export function drafts(lines, rows) {
  const input = lines.trim().split('\n')
  assert.equal(input.length, goals.length)
  return goals.map(({ step, goal, lemma, legacy }, i) => {
    const [slug, skills, focus, ...sentences] = input[i].split('|')
    assert.equal(slug, goal)
    assert.equal(sentences.length, 3)
    const [target, ...requires] = skills.split(' ')
    const allowed = Object.values(curriculum)
      .slice(0, Object.keys(curriculum).indexOf(step) + 1)
      .flat()
    assert(
      skills.split(' ').every(k => allowed.includes(k)),
      goal + ' scope'
    )
    const id =
      legacy ?? published.find(g => g.pin.lemma === lemma)?.pin.entry_id
    const hits = rows.filter(
      r =>
        r.source === 'shared' &&
        r.dutch_lemma === lemma &&
        (!id || r.entry_id === id)
    )
    assert.equal(hits.length, 1, goal)
    const { entry_id, revision_id, content_hash, translations } = hits[0]
    const pack = rows.find(r => r.source === 'pack' && r.entry_id === entry_id)
    const source = legacy ? 'legacy' : pack ? 'starter' : 'shared'
    const scenes = sentences.map((s, i) => ({ ...parse(s), role: roles[i] }))
    const pin = { entry_id, revision_id, content_hash }
    return {
      step,
      goal,
      source,
      pack: pack?.revision_id,
      target,
      requires,
      focus,
      lemma,
      translations,
      pin,
      scenes,
    }
  })
}
const flat = s =>
  s
    .toLowerCase()
    .normalize('NFC')
    .replace(/[^\p{L}\p{N}]/gu, '')
export function compare(goals, examples) {
  const checks = [],
    seen = [],
    mask = new Set()
  const pool = [...new Set([...active, ...examples])]
  const byText = new Set(pool.map(flat))
  for (const { g, scene } of goals.flatMap(g =>
    g.scenes.map(scene => ({ g, scene }))
  )) {
    const { prompt, line, role, answer } = scene
    const reject = why => checks.push([g.goal, role, why])
    if (hidden(line, [g.target, ...g.requires])) reject('scope')
    if (mask.has(flat(prompt))) reject('mask')
    if (byText.has(flat(line)) || pool.some(p => repeats(p, line)))
      reject('bank')
    if (seen.some(p => flat(p) === flat(line) || repeats(p, line)))
      reject('sibling')
    if (fill(prompt, answer) !== line) reject('answer')
    seen.push(line)
    mask.add(flat(prompt))
  }
  return { checks, compared: pool.length, signature: hash(pool) }
}
