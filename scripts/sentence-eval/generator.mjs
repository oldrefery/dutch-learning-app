import { strict as assert } from 'node:assert'
import { readFileSync } from 'node:fs'
import { check, outputs } from '../grammar-bank/review.mjs'
import { inspect, publish } from '../grammar-bank/compile.mjs'
import { foundation } from '../grammar-bank/foundation.mjs'
import { expansion } from '../grammar-bank/expansion.mjs'
import {
  admitsSentence,
  starterScope,
  openScope,
  changeTopic,
} from '../../packages/domain/src/learning-scope.ts'
import {
  localSentenceCheck,
  sentenceTask,
  sentencePrompt,
  sentenceModes,
} from '../../packages/domain/src/sentence-check.ts'

function inspectScene(e, scene, keys, band) {
  const id = e.id
  const q = e.tasks[scene]
  const dutch = sentenceTask(e, scene, 'translate', 'ru').examples
  const values = [dutch[0], q.cue.ru, q.cue.en]
  values.forEach((v, i) =>
    assert(
      v.toLowerCase().includes(keys[3 * scene + i].toLowerCase()),
      id + ' ' + scene + ' ' + v
    )
  )
  assert.equal(new Set(dutch).size, dutch.length)
  assert.equal(dutch.length, id === 'ability' && scene === 1 ? 2 : 1)

  if (band === 'start') {
    for (const s of dutch)
      assert.doesNotMatch(
        s,
        /\b(had|waren|was|omdat|dat|zal|zou|geschreven|gefietst|lazen|las)\b/i
      )
  }
  return dutch
}
function inspectPrompt(e, scene, mode, language, dutch) {
  const task = sentenceTask(e, scene, mode, language)
  const prompt = sentencePrompt(task)
  assert.deepEqual(Object.keys(prompt).sort(), [
    'language',
    'mode',
    'output',
    'required',
    'source',
  ])
  assert(!JSON.stringify(prompt).includes('___'))
  if (mode === 'compose') {
    assert.equal(prompt.source, null)
    assert.equal(task.examples.length, 0)
  } else {
    assert(task.examples.length > 0)
    for (const example of task.examples) {
      assert(!JSON.stringify(prompt).includes(example))
      assert.equal(localSentenceCheck(task, example)?.verdict, 'accept')
    }
  }
  if (mode === 'understand') assert.equal(prompt.source, dutch[0])
  if (mode === 'targeted' || mode === 'compose')
    assert.deepEqual(prompt.required, {
      lemma: e.pin.lemma,
      meaning: e.pin.gloss[language],
    })
  else assert.equal(prompt.required, null)
}
export function generator() {
  check()
  const reviewed = JSON.parse(
    readFileSync(
      new URL('../grammar-bank/reviews.json', import.meta.url),
      'utf8'
    )
  )
  const anchors = readFileSync(
    new URL('./contexts.tsv', import.meta.url),
    'utf8'
  )
    .trimEnd()
    .split('\n')
    .slice(1)
  const entries = outputs()
    .client.split('\n')
    .filter(l => l.startsWith('  {'))
    .map(l => JSON.parse(l.slice(0, -1)))
  const all = { ...openScope, mode: 'guided' }
  const ids = new Set()
  let prompts = 0,
    starter = 0,
    examples = 0
  for (const line of anchors) {
    const [id, band, ...keys] = line.split('\t')
    assert.equal(keys.length, 6)
    ids.add(id)
    const e = entries.find(x => x.id === id)
    assert.equal(admitsSentence(starterScope, e), band === 'start', id)
    assert.equal(admitsSentence(all, e), band !== 'open', id)
    assert(admitsSentence(openScope, e))
    for (const topic of [...e.needs, e.target, 'spelling'])
      assert(!admitsSentence(changeTopic(all, topic, 1), e))
    assert.throws(() => sentenceTask(e, 2, 'translate', 'ru'), /reserved/)
    for (const scene of [0, 1]) {
      const dutch = inspectScene(e, scene, keys, band)
      examples += dutch.length
      if (band === 'start') starter++
      for (const language of ['ru', 'en'])
        for (const mode of sentenceModes) {
          inspectPrompt(e, scene, mode, language, dutch)
          prompts++
        }
    }
  }
  assert.equal(ids.size, entries.length)
  assert.equal(ids.size, 24)
  return { prompts, starter, examples, traps: checkTraps(reviewed) }
}
function checkTraps(reviewed) {
  const traps = [
    row => (row[8][2] = 'Ik [ben] naar huis gefietst.'),
    row => (row[8][2] = 'Ik [ben] thuis omdat het regent.'),
    row => (row[8][2] = 'Ik [ben] gisteren thuis geweest.'),
    row => (row[8][3] = 'Меня нет дома.'),
    row => (row[9][4] = 'You were happy.'),
    row => (row[8][5] = 'ben'),
    row => (row[4] += ' Ik heb geschreven.'),
    row => (row[7] += ' Ik heb de krant gelezen.'),
    row => (row[8][3] += ' Ik ben thuis.'),
    row => (row[8] = row[10]),
    (_row, rows) =>
      (rows.find(x => x[0] === 'possession')[8][2] =
        'Jij [hebt] een hond gezien.'),
  ]
  for (const change of traps) {
    const copy = structuredClone([...foundation, ...expansion])
    change(
      copy.find(x => x[0] === 'be'),
      copy
    )
    assert.throws(() => publish(inspect(copy), reviewed), assert.AssertionError)
  }
  return traps.length
}
if (import.meta.main) console.log(generator())
