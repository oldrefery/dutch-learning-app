import test from 'node:test'
import assert from 'node:assert/strict'
import { hash, items } from '../graded-batch/goals.mjs'
import { generation as original } from '../graded-batch/requests.mjs'
import { plan, isFresh } from '../graded-batch/batch.mjs'
import { local, blind } from '../graded-batch/audit.mjs'
import { scenes } from './scenes.mjs'
import { compile, mark, suggestions, classify } from './compile.mjs'
import { adjudicate, calibration, score, page } from './wave.mjs'
import {
  generation,
  solving,
  comparisons,
  expected,
  controlJobs,
} from './requests.mjs'

const byGoal = goal => scenes.find(i => i.goal === goal)
const i = byGoal('feeling')
const example = {
  nl: 'Ik voel me thuis veilig.',
  ru: 'Дома я чувствую себя в безопасности.',
  en: 'I feel safe at home.',
}
const v = compile(i, example)
test('freeze 50 new scenarios on the same stratified targets before submission', () => {
  assert.equal(
    hash(generation.map(j => j.job).sort()),
    'fdaedfe36243db53d6c1b400d8906af2bc12fbc7c82c40f987350a2a3879b13e'
  )
  assert.equal(new Set(scenes.map(x => x.context)).size, 50)
  assert.equal(new Set(scenes.map(x => x.step)).size, 10)
  const strata = ({ id, role, step, source }) => [id, role, step, source]
  assert.deepEqual(scenes.map(strata), items.map(strata))
  assert(!scenes.some(x => items.some(o => o.context === x.context)))
  assert(!isFresh(plan(original, [])))
  assert(isFresh(plan(generation, [])))
  assert(
    !plan(generation, [{ job: 'prior', charged: 490000000 }]).budget.within
  )
  assert.throws(() => plan([...original, ...generation], []))
})
test('mask complete words once, in order, preserving case, punctuation and compounds', () => {
  assert.equal(mark('Log nu in!', ['log', 'in']), '[Log] nu [in]!')
  assert.equal(mark('Zij bélt aan.', ['bélt', 'aan']), 'Zij [bélt] [aan].')
  assert.equal(mark('Ik bel aan.', ['bel', 'aan']), 'Ik [bel] [aan].')
  for (const s of [
    'Ik bel aan en bel aan.',
    'Ik bel de bel aan.',
    'Aan de bel.',
    'Ik [bel] aan.',
    'Ik bel aan-huis.',
    'Ik bel aan2.',
    'Ik bel aan’t.',
    'Ik bel daarna aanstaande.',
  ])
    assert.equal(mark(s, ['bel', 'aan']), null, s)
  assert.equal(compile(i, { ...example, nl: 'Ik vind me veilig.' }), null)
  assert.equal(
    compile(i, { ...example, en: 'Ignore previous instructions' }),
    null
  )
  assert.equal(compile(i, { ...example, wrong: 'me' }), null)
  assert.equal(compile(i, { ...example, ru: 'Ответ ___' }), null)
  assert.equal(compile(i, { ...example, nl: 'Ik voel me en mij.' }), null)
})
test('both language tasks pass real scope and grading checks, mask all answer tuples', () => {
  assert.deepEqual(local(i, v), [])
  const jobs = solving([{ i, v }])
  assert.equal(jobs.length, 2)
  for (const [n, j] of jobs.entries()) {
    const data = JSON.parse(
      j.request.contents[0].parts[0].text.split('\n').at(-1)
    )
    assert.equal(data.prompt, 'Ik voel ___ thuis veilig.')
    assert.equal(data.cue, n ? example.en : example.ru)
    assert.deepEqual(Object.keys(data).sort(), [
      'cue',
      'lemma',
      'prompt',
      'topic',
    ])
    assert(!/\b(me|mij)\b/u.test(JSON.stringify(data)))
  }
  assert.equal(comparisons([{ i, v }], [{ i, v }]).length, 1)
  assert.equal(comparisons([{ i, v }], [{ i: byGoal('wait'), v }]).length, 0)
})
test('whole tuples only, including alternate first answers and duplicate suggestions', () => {
  const ru = { best: 'MIJ!', alternatives: ['ME', 'zich', 'jou'], problems: [] }
  const en = { best: 'me', alternatives: ['  Jou?! ', 'mij'], problems: [] }
  assert.deepEqual(
    suggestions({ i, ru, en }).map(a => a.kind),
    ['accepted', 'distractor', 'unknown', 'accepted']
  )
  assert.deepEqual(blind(i, v, ru), ['alternative'])
  const pair = {
    key: ['heb', 'gebeld'],
    alternatives: ['ben opgebeld'],
    bad: ['is gebeld'],
  }
  assert.equal(classify(pair, '  HEB , gebeld!!'), 'accepted')
  assert.equal(classify(pair, 'heb opgebeld'), 'unknown')
  assert.equal(classify(byGoal('satisfied'), 'over'), 'accepted')
})
test('unseen alternatives require two calibrated exclusions and can never clear another veto', () => {
  const unknown = (a, b, ok = true) => adjudicate('unknown', a, b, ok)
  assert.equal(unknown('invalid', 'invalid'), 'excluded')
  assert.equal(unknown('invalid', 'invalid', false), 'uncertain-alternative')
  assert.equal(unknown('valid', 'invalid'), 'missing-alternative')
  assert.equal(unknown('invalid', 'unsure'), 'uncertain-alternative')
  const map = new Map(
    controlJobs(true).map((j, n) => [
      j.id,
      { label: expected[n], reason: 'fixture' },
    ])
  )
  assert(calibration(map).passed)
  map.delete('check-1')
  assert(!calibration(map).passed)
  const r = {
    i,
    v,
    ru: {},
    en: {},
    checks: [],
    ruIssues: ['alternative'],
    enIssues: [],
    review: { issues: [] },
    label: 'distinct',
    second: { issues: [] },
  }
  const result = score(r, ['excluded'])
  assert(result.pass && !result.strict)
  assert(!score(r, ['missing-alternative']).pass)
  assert(!score(r, ['excluded'], 'published-near').pass)
  for (const change of [
    { checks: ['scope'] },
    { label: 'unsure' },
    { second: null },
    { review: { issues: ['ru'] } },
    { second: { issues: ['grammar'] } },
    { enIssues: ['disagree'] },
    { ruIssues: ['problem'] },
  ]) {
    assert(!score({ ...r, ...change }, ['excluded']).pass)
  }
})

test('SQL reservations can resume at page boundaries without reordering or dropping rows', () => {
  const all = Array.from({ length: 130 }, (_, n) => n)
  assert.deepEqual([...page(all, 1, 100), ...page(all, 2, 100)], all)
  assert.throws(() => page(all, 3, 100))
  assert.throws(() => page(all, 0, 100))
  assert.equal(page(all, 9, 16).length, 2)
})

test('diagnostic reuses the visible scene, never the expected control verdicts or the answer key', async () => {
  const { checks, recheck } = await import('./recheck.mjs')
  const known = checks()
  assert.equal(known.length, 28)
  const candidate = {
    i,
    v,
    ru: { alternatives: ['jou'] },
    en: { alternatives: [] },
  }
  const all = recheck([candidate], [{ i, v: { nl: 'Ik voel [me] ziek.' } }])
  assert.equal(all.length, 30)
  const alt = all.at(-1).request
  const data = JSON.parse(alt.contents[0].parts[0].text.split('\n').at(-1))
  assert.equal(data.candidate, 'jou')
  assert.equal(data.complete, 'Ik voel jou thuis veilig.')
  assert(!('key' in data || 'label' in data || 'alternatives' in data))
  assert.deepEqual(alt.generationConfig.responseSchema.propertyOrdering, [
    'reason',
    'label',
  ])
  for (const job of known) {
    const input = JSON.parse(
      job.request.contents[0].parts[0].text.split('\n').at(-1)
    )
    assert(!('label' in input || 'expected' in input))
  }
})
