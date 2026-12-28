import {
  changeTopic,
  constructionNames,
  courseSteps,
  emptyCourse,
  knowledge,
  scopeKey,
  starterScope,
  topicNames,
  type CourseStep,
  type Knowledge,
  type LearningScope,
  type TopicStage,
} from './learning-scope'

export const curriculum: Record<CourseStep, readonly Knowledge[]> = {
  'A1.1': [
    'present',
    'articles',
    'spelling',
    'prepositions',
    'plural',
    'negative',
    'modal',
    'question',
    'inversion',
  ],
  'A1.2': ['adjective', 'comparison', 'perfect', 'separable', 'subordinate'],
  'A2.1': [
    'diminutive',
    'superlative',
    'future',
    'imperative',
    'infinitiveTe',
    'separable',
    'subordinate',
  ],
  'A2.2': [
    'ordinal',
    'past',
    'reflexive',
    'necessity',
    'infinitiveTe',
    'imperative',
  ],
  'B1.1': ['quantityEr', 'articles', 'prepositions', 'imperative'],
  'B1.2': ['temporal', 'indefinite', 'pluperfect'],
  'B1.3': ['passive', 'conditional', 'relative', 'erPrep'],
  'B2.1': ['formal', 'passive', 'prepositions'],
  'B2.2': ['tenseContrast', 'quantityEr', 'erPrep'],
  'B2.3': ['nuance', 'formal', 'tenseContrast'],
}
export const knowledgeNames = { ...topicNames, ...constructionNames }
export const courseFields = {
  completed: 'Последняя завершённая ступень',
  current: 'Сейчас изучаю',
}
export type CourseField = keyof typeof courseFields
export const courseHelp =
  'Ступень подсказывает темы. Чтобы открыть задания, отметьте, что уже проходили.'
export function stepOptions(p: LearningScope, field: CourseField) {
  const { completed, current } = p.course ?? emptyCourse
  return courseSteps.filter((_, i) =>
    field === 'current'
      ? !completed || i > courseSteps.indexOf(completed)
      : !current || i < courseSteps.indexOf(current)
  )
}
export function changeStep(
  p: LearningScope,
  key: CourseField,
  step: CourseStep | null
) {
  if (step && !stepOptions(p, key).includes(step)) return p
  return { ...p, course: { ...(p.course ?? emptyCourse), [key]: step } }
}
export function changeKnowledge(
  p: LearningScope,
  key: Knowledge,
  value: TopicStage
): LearningScope {
  if (key in topicNames)
    return changeTopic(p, key as keyof typeof topicNames, value)
  const course = p.course ?? emptyCourse
  const skills = { ...course.skills }
  if (value) skills[key as keyof typeof skills] = value
  else delete skills[key as keyof typeof skills]
  return { ...p, mode: 'guided', course: { ...course, skills } }
}
export function resetTopics(p: LearningScope): LearningScope {
  return {
    ...starterScope,
    language: p.language,
    ...(p.course && { course: { ...p.course, skills: {} } }),
  }
}
export function scopeSummary(p: LearningScope) {
  const ru = p.language === 'ru'
  const label =
    p.mode === 'open'
      ? ru
        ? 'Все материалы'
        : 'All materials'
      : scopeKey(p) === scopeKey(resetTopics(p))
        ? ru
          ? 'Пока только настоящее'
          : 'Present tense only'
        : ru
          ? 'Свои темы'
          : 'Custom topics'
  return p.course?.current ? p.course.current + ' · ' + label : label
}
export function knowledgeGroups(p: LearningScope) {
  const step = p.course?.current
  const suggested = step ? curriculum[step] : []
  const rest = (Object.keys(knowledgeNames) as Knowledge[]).filter(
    k => !suggested.includes(k)
  )
  return [
    { name: 'Темы ' + step, keys: suggested },
    {
      name: step ? 'Другие темы' : 'Основные темы',
      keys: rest.filter(k => k in topicNames),
    },
    {
      name: 'Дополнительные темы',
      keys: rest.filter(k => k in constructionNames),
    },
  ]
    .filter(g => g.keys.length)
    .map(g => ({
      ...g,
      topics: g.keys.map(key => ({
        key,
        label: knowledgeNames[key],
        stage: knowledge(p, key),
      })),
    }))
}
