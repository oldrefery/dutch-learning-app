import {
  type LearningScope,
  type Topic,
  topicNames,
  topicKeys,
  admits,
  materialVersion,
} from '../learning-scope'
import type { MiniTask } from '../mini-lesson'
import { presentBank } from '../present-bank'
import { grammarPractice, grammarTransfer } from './bank'
import { grammarSkillLabels, primarySkill } from './evidence'
import { published } from './release'
import { grammarProgress, type GrammarProgress } from './progression'
import type { GrammarEntry } from './types'
import type { GrammarFormat } from './formats'

type Option = {
  id: string
  title: string
  owned: boolean
  byFormat: (mode: GrammarFormat) => MiniTask[]
}
const target = (id: string) => published.find(e => e.id === id)!
export function taskTopic(task: MiniTask) {
  if (task.bank && topicKeys.some(t => t === task.bank?.target))
    return task.bank.target as Topic
  return published.find(e => e.edition === task.grammar?.edition)?.target
}
const compact = (q: MiniTask): MiniTask => ({ ...q, example: undefined })
function hideChoice(q: MiniTask, e: GrammarEntry, p: LearningScope) {
  // Only the reviewed free-entry version may replace a closed question.
  if (!q.choices || p.topics.spelling !== 2 || p.topics[e.target] !== 2)
    return q
  const alt = e.tasks[1]
  if (alt.options) return q
  return { ...q, choices: undefined }
}
type ReturnPath = ReturnType<typeof grammarProgress>
const overlap: Record<string, string> = {
  possession: 'have',
  'cat-article': 'cat',
  agreement: 'work',
  listen: 'listen',
}
function ordered(options: Option[], state?: ReturnPath) {
  const misses = [...(state?.goals.values() ?? [])].filter(g => g?.failed)
  return options
    .flatMap(o => {
      const e = target(o.id),
        skill = primarySkill(e)
      const g = state?.goals.get(e.edition)
      const tasks = o.byFormat('gap').map(compact)
      if (!tasks.length) return []
      const previous = state?.recent[overlap[e.id]]
      const today =
        !!state && (previous === state.day || g?.latest === state.day)
      const due = !today && g?.due
      const level = state?.skills.find(s => s.skill === skill)
      const hard = g?.struggling || level?.struggling
      const ready = !g?.failed && (g?.ready || level?.ready)
      const routed = misses.some(
        m => m?.skill === skill && m?.latest && m.latest > (g?.latest ?? '')
      )
      const rank = today
        ? 6
        : due
          ? 0
          : hard
            ? 1
            : g?.failed || routed
              ? 2
              : o.owned && !g?.ready
                ? 3
                : !g?.ready
                  ? 4
                  : 5
      if (g?.phase === 'lesson' && tasks.length === 2) tasks.reverse()
      return [{ o, e, skill, g, tasks, hard, ready, routed, due, today, rank }]
    })
    .sort(
      (a, b) =>
        a.rank - b.rank ||
        Number(b.o.owned) - Number(a.o.owned) ||
        Number(b.due || 0) - Number(a.due || 0) ||
        (a.g?.latest ?? '').localeCompare(b.g?.latest ?? '')
    )
}
function simple(tasks: MiniTask[]) {
  return tasks.find(q => q.choices) ?? tasks[0]
}
function build(
  row: ReturnType<typeof ordered>[number],
  p: LearningScope,
  easy: boolean
) {
  const { o, tasks, e, g, hard } = row
  if (easy || hard) {
    const q = simple(tasks)
    return q.choices ? q : { ...q, scaffold: true }
  }
  const q = tasks[0]
  if (g?.skill === 'order' && g.failed) {
    const blocks = o
      .byFormat('order')
      .find(b => b.grammar?.phase === q.grammar?.phase)
    if (blocks) return compact(blocks)
  }
  if (row.ready) return hideChoice(q, e, p)
  return q
}
export function learningPath(
  p: LearningScope,
  active: string[],
  options: Option[],
  seen: string[],
  history?: GrammarProgress,
  familiar: readonly string[] = []
) {
  const ru = p.language === 'ru'
  const t = (r: string, en: string) => (ru ? r : en)
  // Filters constrain the deck. Other examples of this skill still
  // count when their own revision and topic remain eligible.
  const allowed = new Set(
    grammarPractice(p, active, [], 'lesson').map(o => o.task.grammar?.edition)
  )
  const state =
    history &&
    grammarProgress({
      ...history,
      events: history.events.filter(e => allowed.has(e.edition)),
    })
  const rows = ordered(options, state)
  const gentle = state?.gentle ?? false
  const focus = rows[0]
  const adaptive = rows.slice(0, gentle ? 2 : 4).map(r => build(r, p, gentle))
  const less = rows
    .slice(0, 4)
    .map(({ tasks, e }) => hideChoice(tasks[0], e, p))
  const mistakes = rows
    .filter(r => p.topics[r.e.target] === 2 && (r.g?.failed || r.routed))
    .sort(
      (a, b) =>
        Number(!!b.g?.failed && b.g.skill === b.skill) -
        Number(!!a.g?.failed && a.g.skill === a.skill)
    )
    .slice(0, gentle ? 2 : 4)
    .map(r => build(r, p, gentle))
  const easier = [...rows]
    .sort(
      (a, b) =>
        Number(!!simple(b.tasks).choices) - Number(!!simple(a.tasks).choices) ||
        simple(a.tasks).answers[0].length - simple(b.tasks).answers[0].length
    )
    .slice(0, 2)
    .map(row => build(row, p, true))
  // At most one occurrence of an edition per pass. Do not show the other
  // diagnostic question as an explanatory example or repeat the same answer.
  const diagnostic: MiniTask[] = []
  for (const n of [0, 1]) {
    for (const row of rows) {
      const q = row.tasks[n]
      if (!q || p.topics[row.e.target] !== 2 || diagnostic.length === 12)
        continue
      if (
        n &&
        row.tasks[0].answers.some(a =>
          q.answers.some(b => a.join(' ') === b.join(' '))
        )
      )
        continue
      diagnostic.push({ ...q, diagnostic: true })
    }
  }
  if (diagnostic.length < 10) diagnostic.length = 0
  const weekly = rows.find(
    ({ e, g, today }) =>
      !!state &&
      !today &&
      g?.canTransfer &&
      !seen.includes(e.edition) &&
      !!grammarTransfer(p, active, {
        edition: e.edition,
        familiar,
        firstDay: g.firstDay,
        today: state.day,
        online: true,
        opened: false,
        seen: [],
      })
  )
  const transfer = weekly?.g
    ? { edition: weekly.e.edition, firstDay: weekly.g.firstDay, familiar }
    : undefined
  const skill = focus?.g?.skill ?? focus?.skill
  const name = skill ? grammarSkillLabels[skill][ru ? 0 : 1] : ''
  const note = !state
    ? t(
        'История не синхронизирована. Доступны обычные задания.',
        'History unavailable. Standard practice is available.'
      )
    : gentle
      ? t(
          'После перерыва начнём с двух коротких вопросов.',
          'Let’s ease back in with two short questions.'
        )
      : focus?.hard
        ? name +
          t(
            ' · После двух ошибок попробуем с опорой.',
            ' · After two misses, try some support.'
          )
        : focus?.due
          ? focus.o.title +
            t(' · Пора повторить. День ', ' · Time to revisit. Day ') +
            focus.due
          : focus?.ready
            ? name +
              t(
                ' · Два самостоятельных ответа в разные дни. Попробуем без вариантов.',
                ' · Independent answers on two days. Try without choices.'
              )
            : focus?.g?.failed || focus?.routed
              ? name +
                t(
                  ' · Повторим в другом примере.',
                  ' · Try a different context.'
                )
              : t(
                  diagnostic.length
                    ? 'Пока мало примеров. Можно сразу начать или пройти диагностику.'
                    : 'Пока мало примеров. Начните с короткой практики.',
                  diagnostic.length
                    ? 'Not enough examples yet. Start practising or take the optional check.'
                    : 'Not enough examples yet. Try a short practice.'
                )
  return {
    adaptive,
    easier,
    less,
    mistakes,
    diagnostic,
    transfer,
    note,
    automatic:
      !!state &&
      (gentle ||
        rows.some(r => r.g || r.today || r.hard || r.ready || r.routed)),
    labels: {
      mistakes:
        t('Разобрать ошибки', 'Review mistakes') + ' · ' + mistakes.length,
      easier: t('Проще', 'Easier'),
      diagnostic: t('Диагностика', 'Quick check') + ' · ' + diagnostic.length,
      weekly: t('Проверка через неделю', 'One-week check'),
      retry: t(
        'Задание недоступно. Обновите список.',
        'Task unavailable. Refresh the list.'
      ),
    },
  }
}

// A teacher may request a short, scoped lesson. It receives no card IDs,
// private sentences, attempt identifiers, device times or reserve material.
export function teacherProfile(
  scope: LearningScope,
  history?: GrammarProgress
) {
  const allowed = topicKeys.filter(k => scope.topics[k] > 0)
  const skills = history
    ? grammarProgress({
        ...history,
        events: history.events.filter(r => {
          const e = published.find(x => x.edition === r.edition)
          return (
            e &&
            allowed.includes(e.target) &&
            (!e.openOnly || scope.mode === 'open') &&
            e.needs.every(k => scope.topics[k] === 2)
          )
        }),
      }).skills.filter(s => s.attempts)
    : []
  return {
    language: scope.language,
    topics: allowed.map(topic => ({ topic, stage: scope.topics[topic] })),
    skills,
  }
}
export function travelExercise(
  scope: LearningScope,
  tense: 'present' | 'perfect' = 'present',
  harder = false
) {
  const needs: Topic[] = ['prepositions', 'articles', 'present']
  if (harder) needs.push('spelling')
  if (
    !admits(scope, {
      target: tense,
      requires: needs,
      language: scope.language,
      role: 'independent',
      format: harder ? 'word' : 'choice',
      reviewed: true,
      version: materialVersion,
    })
  )
    return { locked: true } as const
  const item = presentBank.find(i => i.id === 'wait')!
  const perfect = tense === 'perfect'
  return {
    locked: false,
    prompt: perfect ? 'Ik heb ___ de bus gewacht.' : item.learn[0],
    choices: harder ? [] : [...item.options],
    answer: item.answer,
    why: item.why[scope.language === 'ru' ? 0 : 1],
    example: perfect
      ? 'Ik heb op de trein gewacht.'
      : item.repeat[0].replace('___', item.answer),
  } as const
}
export function lessonHeader(
  scope: LearningScope,
  q?: MiniTask,
  route?: import('./session').PracticeRoute
) {
  const ru = scope.language === 'ru'
  const topic = q && taskTopic(q)
  const title =
    route === 'mistakes'
      ? ru
        ? 'Работа над ошибками'
        : 'Review mistakes'
      : route === 'diagnostic'
        ? ru
          ? 'Диагностика'
          : 'Quick check'
        : route === 'weekly'
          ? ru
            ? 'Проверка через неделю'
            : 'One-week check'
          : ru
            ? 'Грамматика'
            : 'Grammar'
  const excludeLabel = topic
    ? ru
      ? 'Не проходили · ' + topicNames[topic]
      : 'Not studied · ' + topic
    : ''
  return {
    topic,
    excludeLabel,
    header: { title, back: ru ? 'К темам' : 'Back to topics' },
  }
}
