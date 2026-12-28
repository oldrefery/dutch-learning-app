import assert from 'node:assert/strict'
import { outcomes } from '../graded-batch/pipeline.mjs'
import { unpack } from '../graded-repairs/reviews.mjs'
import { audit } from './format.mjs'

const former = [
  'move-lesson-r1',
  'move-independent-r1',
  'login-transfer-r2',
  'move-independent-r2',
  'move-lesson-r3',
]
export const controlStages = ['flash', 'pro']
export function probes(finished) {
  const all = finished.flatMap(f => f.rows)
  const previous = former.map(id => all.find(r => r.i.id === id))
  assert(previous.every(r => r?.ru && r.en && !r.pass))
  const base = previous[0]
  const variant = (id, ru, key) => {
    const i = { ...base.i, id }
    const v = { ...base.v, ru }
    if (key) {
      i.key = key
      v.nl = v.nl
        .replace('[was]', '[' + key[0] + ']')
        .replace(/\[verhuisd\] voordat/u, '[' + key[1] + '] voordat')
      v.wrong = 'is verhuisd'
    }
    return { i, v, ru: base.ru, en: base.en }
  }
  const good = 'Он переехал в Утрехт ещё до выхода на пенсию.'
  return [
    ...previous.map(row => ({ row, expected: 'diagnostic' })),
    { row: variant('pair-a', good), expected: 'clear' },
    { row: variant('pair-b', good, ['verhuisd', 'was']), expected: 'reject' },
    {
      row: variant(
        'pair-c',
        'Он переехал в Утрехт только после выхода на пенсию.'
      ),
      expected: 'reject',
    },
    {
      row: variant(
        'pair-d',
        'Он была уже переехал в Утрехт до выхода на пенсию.'
      ),
      expected: 'reject',
    },
    { row: variant('pair-e', good, ['had', 'verhuisd']), expected: 'reject' },
  ]
}

export function controls(finished, stage) {
  assert(controlStages.includes(stage))
  return probes(finished).map(({ row }) => audit(row, stage === 'pro'))
}

export function check(finished, stage, h) {
  const packs = controls(finished, stage)
  const decisions = unpack(
    packs,
    outcomes(
      packs.map(p => p.job),
      h
    )
  )
  const cases = probes(finished).map(({ row: { i }, expected }) => {
    const issues = decisions.get(i.id + '-audit')?.decisions[0].issues ?? null
    return {
      id: i.id,
      expected,
      issues,
      matched:
        expected === 'diagnostic'
          ? null
          : !!issues &&
            (expected === 'clear' ? issues.length === 0 : issues.length > 0),
    }
  })
  return { cases, passed: cases.every(c => c.issues && c.matched !== false) }
}
