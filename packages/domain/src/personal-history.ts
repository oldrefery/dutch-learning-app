import { eligiblePrompts, permits } from './scope-material'
import {
  prepositionCatalog,
  prepositionExpression,
} from './preposition-catalog'
import type { PrepositionMaterial } from './preposition-practice'
import {
  calendarDay,
  type PrepositionPracticeState,
} from './preposition-progress'
import { prepositionSessionKey } from './preposition-session'
import type { Storage } from './practice-storage'
import { toLocalDateKey } from './review-insights'
import { spellingProgress, type PracticeDay } from './spelling-history'
import { type SpellingQuestion } from './spelling-practice'
import {
  readPracticeHistory,
  type PracticeAnswer,
  type VocabularyPracticeQuestion,
} from './vocabulary-practice'

export const skillLabels = {
  articles: 'Articles',
  prepositions: 'Prepositions',
  spelling: 'Spelling',
}
export const skillLabelsRu = {
  articles: 'Артикли',
  prepositions: 'Предлоги',
  spelling: 'Правописание',
}
export type Skill = keyof typeof skillLabels
export interface PersonalMaterial {
  articles: VocabularyPracticeQuestion[]
  prepositions?: PrepositionMaterial
  spelling: SpellingQuestion[]
}

export type Exercise = {
  wordId: string
  skill: Skill
  prompt: string
  answer: string
  withPreposition?: boolean
  fixedPreposition?: string
  equivalents?: string[]
  title: string
  cue?: string
  reason?: string
  recall?: boolean
  explanation?: string
  options?: readonly string[]
}
const legacyGoals = new Map([
  ['op', 'wachten-op'],
  ['van', 'houden-van'],
  ['naar', 'luisteren-naar'],
])
export function skillDay({ questionId, attempt }: PracticeAnswer): PracticeDay {
  const goal =
    questionId.startsWith('prepositions:') &&
    legacyGoals.get(questionId.split(':')[2])
  return {
    word_id: goal ? 'prepositions:' + goal : questionId,
    day: attempt.date,
    correct: attempt.correct,
  }
}
export function prepositionDay(
  goalId: string,
  result: PrepositionPracticeState['completed'][string]['result']
): PracticeDay {
  const hinted = result.method === 'hint'
  return {
    word_id: 'prepositions:' + goalId,
    day: result.day,
    correct: result.correct && !hinted,
    ...(hinted && { hinted }),
  }
}

// Older clients only kept selected attempts. Import those days without
// manufacturing successes for gaps or rewriting the original measurement.
export async function savedSkillDays(
  storage: Storage,
  owner: string,
  legacyKey: string,
  material: PersonalMaterial
) {
  const legacy = readPracticeHistory(await storage.read(legacyKey))
  const ids = new Set(material.articles.map(q => q.id))
  for (const word of material.prepositions?.legacyWords ?? []) {
    for (const answer of legacyGoals.keys())
      ids.add('prepositions:' + word.word_id + ':' + answer)
  }
  const days: PracticeDay[] = []
  for (const [questionId, entry] of Object.entries(legacy)) {
    if (!ids.has(questionId)) continue
    for (const attempt of [entry.first, entry.afterWeek, entry.latest]) {
      if (attempt) days.push(skillDay({ questionId, attempt }))
    }
  }
  const raw = await storage.read(prepositionSessionKey(owner))
  if (raw) {
    const progress: PrepositionPracticeState = JSON.parse(raw).progress
    if (progress?.version !== 2) throw new Error('Unsupported practice history')
    const goals = new Set(prepositionCatalog.map(g => g.id))
    for (const { goalId, result } of Object.values(progress.completed)) {
      if (goals.has(goalId)) days.push(prepositionDay(goalId, result))
    }
    for (const [id, goal] of Object.entries(progress.goals)) {
      if (!goals.has(id)) continue
      for (const result of [goal.first, goal.transfer])
        if (result) days.push(prepositionDay(id, result))
    }
  }
  return days
}

export function exercises(material: PersonalMaterial): Exercise[] {
  const scope = material.prepositions?.scope
  const items: Exercise[] = (
    permits(scope, 'articles', [], 'independent') ? material.articles : []
  ).map(q => ({
    wordId: q.id,
    skill: 'articles',
    prompt: q.prompt,
    answer: q.answer,
    title: q.explanation,
    options: q.options,
  }))
  for (const q of permits(scope, 'spelling', [], 'independent')
    ? material.spelling
    : [])
    items.push({
      wordId: 'spelling:' + q.wordId,
      skill: 'spelling',
      prompt: q.prompt,
      answer: q.answer,
      ...(q.equivalents && { equivalents: q.equivalents }),
      title: q.answer,
      ...(q.withPreposition && {
        withPreposition: true,
        fixedPreposition: q.fixedPreposition,
      }),
      cue: q.context ?? undefined,
    })
  for (const goal of prepositionCatalog) {
    // Leave all reserved transfer contexts for the separate weekly check.
    const [prompt] = eligiblePrompts(
      scope,
      goal,
      material.prepositions?.personal[goal.id] ?? []
    )
    if (!prompt) continue
    items.push({
      wordId: 'prepositions:' + goal.id,
      skill: 'prepositions',
      prompt,
      answer: goal.answer,
      title: prepositionExpression(goal.id),
      cue: goal.meaning[scope?.language ?? 'en'],
      options: goal.options,
      explanation: goal.explanation[scope?.language ?? 'en'],
    })
  }
  return items
}

export function personalProgress(
  material: PersonalMaterial,
  spelling: PracticeDay[],
  skills: PracticeDay[],
  today = toLocalDateKey(new Date())
) {
  const current = calendarDay(today)
  const rows = skills.concat(
    spelling.map(d => ({ ...d, word_id: 'spelling:' + d.word_id }))
  )
  const { items, due } = spellingProgress(
    exercises(material),
    rows,
    today,
    material.prepositions?.scope?.language
  )
  const active = items.filter(m => m.next !== null)
  const counts = { articles: 0, prepositions: 0, spelling: 0 }
  for (const m of active) counts[m.question.skill]++
  const recovered = items.filter(
    m => m.recoveredOn && current - calendarDay(m.recoveredOn) < 7
  ).length
  const deck = prioritisePractice(active, current)
  return {
    items,
    counts,
    recovered,
    due: due.length,
    active: active.length,
    deck,
  }
}

export const personalSchedule =
  'Answer without help on days 1, 3 and 7 to recover an item. A mistake, hint or reveal restarts the schedule. Extra practice never changes your card reviews.'
export const personalLabel = (count: number) =>
  'Practise my mistakes · ' +
  count +
  (count === 1 ? ' question' : ' questions') +
  ' · ~' +
  Math.ceil(count / 2) +
  ' min'
export function mistakeDetails(
  item: ReturnType<typeof personalProgress>['items'][number],
  language: 'en' | 'ru' = 'en'
) {
  if (language === 'ru')
    return [
      skillLabelsRu[item.question.skill],
      item.status,
      'Дней с ошибками — ' + item.missed,
      item.hints ? 'Дней с подсказками — ' + item.hints : null,
      'Последняя ошибка ' + item.lastMiss,
    ]
      .filter(Boolean)
      .join(' · ')
  return [
    skillLabels[item.question.skill],
    item.status,
    item.missed + (item.missed === 1 ? ' day missed' : ' days missed'),
    item.hints
      ? 'Hints on ' + item.hints + (item.hints === 1 ? ' day' : ' days')
      : null,
    'Last miss ' + item.lastMiss,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function prioritisePractice<
  Q extends Pick<Exercise, 'wordId' | 'skill'>,
>(active: ReturnType<typeof spellingProgress<Q>>['items'], current: number) {
  // Give every available skill a turn within each priority tier. Overdue
  // items always precede optional early practice, even for a single skill.
  const deck: Q[] = []
  for (const ready of [true, false]) {
    const pool = active.filter(
      m => (m.next !== null && m.next <= current) === ready
    )
    const priority = (m: (typeof pool)[number]) =>
      Math.min(m.missed, 5) * 2 +
      Math.min(m.hints, 3) +
      Math.max(0, 7 - (current - calendarDay(m.lastMiss))) +
      Math.max(0, current - (m.next ?? current)) / 2
    pool.sort(
      (a, b) =>
        priority(b) - priority(a) ||
        a.question.wordId.localeCompare(b.question.wordId)
    )
    while (pool.length && deck.length < 10) {
      const seen = new Set<Skill>()
      for (let i = 0; i < pool.length && deck.length < 10;) {
        const q = pool[i].question
        if (seen.has(q.skill)) {
          i++
          continue
        }
        seen.add(q.skill)
        deck.push(q)
        pool.splice(i, 1)
      }
    }
  }
  return deck
}
