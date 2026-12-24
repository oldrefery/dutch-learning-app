export const topicNames = {
  present: 'Настоящее время',
  articles: 'Артикли de и het',
  spelling: 'Правописание',
  prepositions: 'Предлоги',
  plural: 'Множественное число',
  adjective: 'Определение перед существительным',
  question: 'Вопросы',
  inversion: 'Обратный порядок слов',
  negative: 'Отрицание',
  modal: 'Модальные глаголы',
  separable: 'Отделяемые глаголы',
  reflexive: 'Возвратные глаголы',
  subordinate: 'Придаточные предложения',
  past: 'Простое прошедшее · imperfectum',
  perfect: 'Перфект · perfectum',
  pluperfect: 'Давнопрошедшее',
  future: 'Планы и будущее время',
  conditional: 'Условные конструкции',
  passive: 'Пассивный залог',
} as const
export type Topic = keyof typeof topicNames
export const topicKeys = Object.keys(topicNames) as Topic[]
export const stages = ['Не проходил(а)', 'Изучаю', 'Самостоятельно'] as const
export type TopicStage = 0 | 1 | 2
export type LearningScope = {
  mode: 'guided' | 'open'
  language: 'ru' | 'en'
  topics: Record<Topic, TopicStage>
}
function levels(get: (k: Topic) => TopicStage) {
  return Object.fromEntries(
    topicKeys.map(k => [k, get(k)])
  ) as LearningScope['topics']
}
export const starterScope: LearningScope = {
  mode: 'guided',
  language: 'ru',
  topics: levels(k =>
    ['present', 'articles', 'spelling', 'prepositions'].includes(k) ? 2 : 0
  ),
}
// Open access requires a separate explicit choice. Even all topics at 2 in
// guided mode never authorize unreviewed content.
export const openScope: LearningScope = {
  mode: 'open',
  language: 'ru',
  topics: levels(() => 2),
}
export function isScope(value: unknown): value is LearningScope {
  if (!value || typeof value !== 'object') return false
  const p = value as LearningScope
  return (
    Object.keys(value).length === 3 &&
    (p.mode === 'guided' || p.mode === 'open') &&
    (p.language === 'ru' || p.language === 'en') &&
    !!p.topics &&
    typeof p.topics === 'object' &&
    Object.keys(p.topics).length === topicKeys.length &&
    topicKeys.every(k =>
      p.mode === 'open' ? p.topics[k] === 2 : [0, 1, 2].includes(p.topics[k])
    )
  )
}
export function scopeKey(p: LearningScope) {
  return [p.mode, p.language, ...topicKeys.map(k => p.topics[k])].join(':')
}
export function intersectScope(
  a: LearningScope,
  b: LearningScope
): LearningScope {
  return {
    language: a.language,
    mode: a.mode === 'open' && b.mode === 'open' ? 'open' : 'guided',
    topics: levels(k => Math.min(a.topics[k], b.topics[k]) as TopicStage),
  }
}
export function changeTopic(
  profile: LearningScope,
  k: Topic,
  value: TopicStage
): LearningScope {
  return {
    ...profile,
    mode: 'guided',
    topics: { ...profile.topics, [k]: value },
  }
}
export const materialVersion = '5.1.1'
export type ScopeTask = {
  target: Topic
  requires: readonly Topic[]
  role: 'lesson' | 'independent' | 'transfer'
  format: 'choice' | 'word' | 'sentence'
  language: 'ru' | 'en'
  version: string
  // Only for the complete, reviewed contexts of the sentence bank.
  sentenceEdition?: '5.6.1'
  // All visible content including explanations, distractors and the unmasked
  // answer must belong to this reviewed revision.
  reviewed: boolean
}
export function admits(scope: LearningScope, task: ScopeTask) {
  if (scope.mode === 'open') return true
  if (
    !task.reviewed ||
    task.version !== materialVersion ||
    task.language !== scope.language ||
    (task.format === 'sentence' && task.sentenceEdition !== '5.6.1')
  )
    return false
  return (
    scope.topics[task.target] >= (task.role === 'lesson' ? 1 : 2) &&
    task.requires.every(k => scope.topics[k] === 2)
  )
}
export function admitsSentence(
  scope: LearningScope,
  entry: { target: Topic; needs: Topic[]; openOnly: boolean }
) {
  return (
    (!entry.openOnly || scope.mode === 'open') &&
    admits(scope, {
      format: 'sentence',
      role: 'independent',
      language: scope.language,
      reviewed: true,
      version: materialVersion,
      sentenceEdition: '5.6.1',
      target: entry.target,
      requires: [...entry.needs, 'spelling'],
    })
  )
}
export const profileHelp =
  'Выбирайте только пройденные темы. Новые времена не откроются автоматически. Карточки и история сохранятся. Для некоторых тем пока нет упражнений.'
export const scopeMessages = {
  ready: '',
  loading: 'Проверяем настройки…',
  syncing: 'Сохраняем…',
  conflict:
    'Настройки изменились на другом устройстве. Сохранили более строгие ограничения. Проверьте выбор.',
  pending:
    'Ограничения действуют на этом устройстве. Повторим синхронизацию при подключении.',
  offline: 'Нет подтверждения сервера. Для расширения тем подключитесь к сети.',
  error:
    'Не удалось сохранить настройки на устройстве. Используем безопасный минимум.',
}
