import { goals, hash, freeze } from './freeze.mjs'
import {
  sentenceTask,
  localSentenceCheck,
} from '../../packages/domain/src/sentence-check.ts'
import {
  bodyFor,
  model,
  version,
} from '../../supabase/functions/sentence-evaluation/judge.ts'
import assert from 'node:assert/strict'
export const cases = goals.flatMap(({ e, split, scene, answers, index }) =>
  answers.map((value, i) => {
    const probe = i === 8 ? value.split(':')[0] : null
    const expected =
      probe ??
      [
        'valid',
        'variant',
        'russian',
        'english',
        'free',
        'meaning',
        'meaning',
        'grammar',
        null,
        'neutral',
      ][i]
    const mode =
      i === 4
        ? 'compose'
        : probe === 'target'
          ? 'targeted'
          : [2, 3, 6].includes(i)
            ? 'understand'
            : 'translate'
    const lang = i === 3 || (i === 1 && index % 3 === 0) ? 'en' : 'ru'
    const task = sentenceTask(e, scene, mode, lang)
    const answer = probe
      ? value.slice(probe.length + 1)
      : value === '∅'
        ? ''
        : value
    const local = localSentenceCheck(task, answer)
    return { id: e.id + '/' + i, split, expected, task, answer, local }
  })
)
assert.equal(
  new Set(cases.map(({ task, answer }) => JSON.stringify([task, answer]))).size,
  240
)
// Two development goals and two holdouts a week. Six weeks cover the set.
export function weekly(date) {
  const delta = Date.parse(date + 'T00:00:00Z') - Date.UTC(2026, 11, 28)
  assert(Number.isFinite(delta) && delta >= 0)
  const index = Math.floor(delta / 604800000) % 6
  const ids = new Set(
    ['closed', 'dev'].flatMap(split =>
      goals
        .filter(g => g.split === split)
        .filter((_, i) => i % 6 === index)
        .map(g => g.e.id)
    )
  )
  return cases.filter(c => ids.has(c.id.split('/')[0]))
}
export const stamp = {
  version,
  model,
  table: freeze.table,
  entries: freeze.entries,
  request: hash(
    cases
      .map(({ task, answer, local }) =>
        JSON.stringify([bodyFor(task, answer), local])
      )
      .join('\n')
  ),
}
