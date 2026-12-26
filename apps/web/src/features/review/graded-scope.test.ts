import {
  changeStep,
  changeKnowledge,
  courseSteps,
  knowledgeGroups,
  knowledgeNames,
  knowledge,
  scopeDecision,
  automatic,
  workshop,
  workshopKeys,
  grammarPractice,
  grammarTransfer,
  MiniRound,
  curriculum,
  starterScope,
  openScope,
  changeTopic,
  topicKeys,
  intersectScope,
  scopeKey,
  isScope,
  admitsSentence,
  acceptsLine,
  materialVersion,
  type LearningScope,
  type ScopeTask,
} from '@woordenaar/domain'
import { published } from '../../../../../packages/domain/src/grammar/release'

const ids = workshopKeys.split(',')
const guided: LearningScope = { ...openScope, mode: 'guided' }
const beginning = changeStep(
  changeStep(starterScope, 'completed', 'A1.1'),
  'current',
  'A1.2'
)
const task: ScopeTask = {
  target: 'present',
  requires: [],
  format: 'word',
  reviewed: true,
  role: 'lesson',
  language: 'ru',
  version: materialVersion,
  support: 'hint',
}
test('course steps only suggest topics, preserve manual restrictions and round-trip older profiles', () => {
  expect(courseSteps).toHaveLength(10)
  expect(new Set(Object.values(curriculum).flat())).toEqual(
    new Set(Object.keys(knowledgeNames))
  )
  expect(isScope(starterScope)).toBe(true)
  for (const current of courseSteps) {
    const p = changeStep(starterScope, 'current', current)
    expect(isScope(JSON.parse(JSON.stringify(p)))).toBe(true)
    expect(p.topics).toEqual(starterScope.topics)
    expect(knowledgeGroups(p)[0].topics.map(t => t.key)).toEqual(
      curriculum[current]
    )
    expect(changeStep(p, 'completed', current)).toBe(p)
    expect(scopeKey(p)).not.toBe(scopeKey(starterScope))
  }
  const a = changeKnowledge(beginning, 'comparison', 2)
  const b = changeKnowledge(changeStep(a, 'current', 'A2.2'), 'comparison', 1)
  expect(knowledge(a, 'adjective')).toBe(0)
  expect(intersectScope(a, b)).toEqual(b)
  expect(knowledge(intersectScope(starterScope, b), 'comparison')).toBe(0)
  expect(changeKnowledge(b, 'comparison', 0).course?.skills).toEqual({})
  for (const bad of [
    { current: 'A1.1' },
    { completed: 'B2.1' },
    { current: 'A2' },
    { skills: { erPrep: 0 } },
    { skills: { other: 1 } },
    { skills: [] },
  ]) {
    expect(
      isScope({ ...beginning, course: { ...beginning.course, ...bad } })
    ).toBe(false)
  }
})
test('unverified formats, unstudied branches, support and lexical limits are independent gates', () => {
  const decide = (patch: Partial<ScopeTask>, p = beginning) =>
    scopeDecision(p, { ...task, ...patch })
  expect(decide({ version: 'other' }, openScope)).toBe('unverified')
  expect(decide({ allowedFormats: ['choice'] })).toBe('unverified')
  expect(
    decide({ target: 'necessity' }, changeTopic(beginning, 'modal', 2))
  ).toBe('not-studied')
  expect(
    decide(
      { target: 'imperative' },
      changeKnowledge(beginning, 'imperative', 1)
    )
  ).toBe('allowed')
  expect(
    decide(
      { requires: ['imperative'] },
      changeKnowledge(beginning, 'imperative', 1)
    )
  ).toBe('prerequisite')
  const one = [{ lemma: 'arts' }]
  expect(decide({ helpers: one })).toBe('allowed')
  expect(decide({ helpers: [...one, { lemma: 'broer' }] })).toBe('vocabulary')
  expect(decide({ role: 'transfer', helpers: one })).toBe('vocabulary')
  expect(
    decide({ role: 'transfer', helpers: [{ lemma: 'arts', known: true }] })
  ).toBe('allowed')
  expect(decide({ helpers: [{ lemma: '' }] })).toBe('unverified')
  expect(
    decide({ support: 'none' }, changeTopic(beginning, 'present', 1))
  ).toBe('needs-support')
  expect(acceptsLine(beginning, 'wachten-op', 'Ik wacht ___ de bus.')).toBe(
    true
  )
  for (const text of [
    'Ik wachtte ___ de bus.',
    'Ik heb ___ de bus gewacht.',
    'We moesten even wachten ___ de kelner.',
  ])
    expect(acceptsLine(beginning, 'wachten-op', text)).toBe(false)
})
const cases = {
  zero: topicKeys.reduce((p, k) => changeTopic(p, k, 0), starterScope),
  present: starterScope,
  beginning,
  studying: changeTopic(beginning, 'plural', 1),
  perfect: changeTopic(beginning, 'perfect', 2),
  earlyA2: changeStep(changeTopic(beginning, 'future', 2), 'current', 'A2.1'),
  lateA2: changeStep(
    changeTopic(changeTopic(beginning, 'past', 2), 'plural', 2),
    'current',
    'A2.2'
  ),
  B1: changeStep(changeTopic(guided, 'articles', 0), 'current', 'B1.2'),
  B2: changeStep(changeTopic(guided, 'perfect', 0), 'current', 'B2.3'),
}
test.each(Object.entries(cases))(
  'all formats and phases respect actual knowledge · %s',
  (_, p) => {
    for (const language of ['ru', 'en'] as const) {
      const scope = { ...p, language }
      const menu = workshop(scope, ids, [], automatic)
      for (const e of published) {
        const level = p.topics[e.target]
        const allowed = !e.openOnly && e.needs.every(k => p.topics[k] === 2)
        const option = menu.categories
          .flatMap(c => c.items)
          .find(o => o.id === e.id)!
        const independent = allowed && level === 2 && p.topics.spelling === 2
        expect(admitsSentence(scope, e)).toBe(independent)
        for (const { id } of menu.choices) {
          for (const q of option.byFormat(id)) {
            expect(allowed && level > 0).toBe(true)
            if (level === 1) {
              expect(q.grammar?.phase).toBe('lesson')
              expect(!!(q.choices || q.scaffold || q.blocks)).toBe(true)
            }
            expect(q.grammar?.phase).not.toBe('transfer')
          }
        }
        expect(
          !!grammarTransfer(scope, ids, {
            edition: e.edition,
            firstDay: '2026-12-01',
            today: '2026-12-08',
            opened: false,
            online: true,
            seen: [],
            familiar: ids,
          })
        ).toBe(independent)
      }
    }
  }
)
test('support cannot be recorded as unaided recall or survive a stale scope', async () => {
  const p = cases.studying
  const { task: q } = grammarPractice(p, ids, [], 'lesson').find(
    e => e.goal === 'children'
  )!
  const record = jest.fn()
  const round = new MiniRound({ record }, p, [q], 'web', () => 'id')
  round.edit(0, 'de kinderen spelen')
  await round.submit()
  expect(record).toHaveBeenCalledWith(
    expect.objectContaining({ result: 'helped' })
  )
  const stale = new MiniRound(
    { record },
    p,
    [q],
    'web',
    () => 'id',
    [],
    async () => {}
  )
  stale.edit(0, 'kinderen')
  await stale.submit()
  expect(record).toHaveBeenCalledTimes(1)
  expect(stale.snapshot()).toMatchObject({ attempt: 0, busy: false })
})
