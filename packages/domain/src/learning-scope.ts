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
export const courseSteps = [
  'A1.1',
  'A1.2',
  'A2.1',
  'A2.2',
  'B1.1',
  'B1.2',
  'B1.3',
  'B2.1',
  'B2.2',
  'B2.3',
] as const
export type CourseStep = (typeof courseSteps)[number]
export const constructionNames = {
  comparison: 'Сравнение прилагательных',
  superlative: 'Превосходная степень',
  diminutive: 'Уменьшительные формы',
  imperative: 'Повелительное наклонение',
  infinitiveTe: 'Инфинитив с te',
  ordinal: 'Порядковые числительные',
  necessity: 'Moeten и hoeven',
  quantityEr: 'Количество с er',
  temporal: 'Союзы времени',
  indefinite: 'Iets leuks и похожие формы',
  relative: 'Относительные придаточные',
  erPrep: 'Er с предлогом',
  formal: 'Официальные обороты',
  tenseContrast: 'Согласование времён',
  nuance: 'Оттенки значения и сочетаемость',
} as const
export type Construction = keyof typeof constructionNames
export type Knowledge = Topic | Construction
export type Course = {
  current: CourseStep | null
  completed: CourseStep | null
  skills: Partial<Record<Construction, 1 | 2>>
}
const skillKeys = Object.keys(constructionNames) as Construction[]
export const emptyCourse: Course = {
  current: null,
  completed: null,
  skills: {},
}
function isCourse(c?: Course) {
  return (
    !!c &&
    Object.keys(c).length === 3 &&
    (c.current === null || courseSteps.includes(c.current)) &&
    (c.completed === null || courseSteps.includes(c.completed)) &&
    (!c.current ||
      !c.completed ||
      courseSteps.indexOf(c.current) > courseSteps.indexOf(c.completed)) &&
    !!c.skills &&
    typeof c.skills === 'object' &&
    !Array.isArray(c.skills) &&
    Object.entries(c.skills).every(
      ([k, v]) => Object.hasOwn(constructionNames, k) && (v === 1 || v === 2)
    )
  )
}
export function knowledge(p: LearningScope, k: Knowledge): TopicStage {
  if (Object.hasOwn(topicNames, k)) return p.topics[k as Topic]
  if (!Object.hasOwn(constructionNames, k)) return 0
  return p.mode === 'open' ? 2 : (p.course?.skills[k as Construction] ?? 0)
}
function intersectCourse(
  a: LearningScope,
  b: LearningScope
): { course?: Course } {
  const course = b.course ?? a.course
  if (!course) return {}
  const skills: Course['skills'] = {}
  for (const k of skillKeys) {
    const level = Math.min(a.course?.skills[k] ?? 0, b.course?.skills[k] ?? 0)
    if (level === 1 || level === 2) skills[k] = level
  }
  return { course: { ...course, skills } }
}
export type LearningScope = {
  course?: Course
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
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const p = value as LearningScope
  return (
    Object.keys(value).length === ('course' in p ? 4 : 3) &&
    (!('course' in p) || isCourse(p.course)) &&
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
  const c = p.course
  return [
    p.mode,
    p.language,
    ...topicKeys.map(k => p.topics[k]),
    ...(c
      ? [c.current, c.completed, ...skillKeys.map(k => c.skills[k] ?? 0)]
      : []),
  ].join(':')
}
export function intersectScope(
  a: LearningScope,
  b: LearningScope
): LearningScope {
  return {
    ...intersectCourse(a, b),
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
export const materialVersion = '7.1.0'
export type ScopeTask = {
  target: Knowledge
  requires: readonly Knowledge[]
  openOnly?: boolean
  helpers?: readonly { lemma: string; known?: boolean }[]
  support?: 'choice' | 'hint' | 'none'
  role: 'lesson' | 'independent' | 'transfer'
  format: 'choice' | 'word' | 'sentence'
  allowedFormats?: readonly ('choice' | 'word' | 'sentence')[]
  language: 'ru' | 'en'
  version: string
  // Only for the complete, reviewed contexts of the sentence bank.
  sentenceEdition?: '5.6.1'
  // All visible content including explanations, distractors and the unmasked
  // answer must belong to this reviewed revision.
  reviewed: boolean
}
// The course is a navigation aid only. Check the target, every visible
// dependency and the evidence available for THIS task before ranking it.
function validDescription(task: ScopeTask) {
  return (
    task.reviewed === true &&
    task.version === materialVersion &&
    ['choice', 'word', 'sentence'].includes(task.format) &&
    ['lesson', 'independent', 'transfer'].includes(task.role) &&
    (task.allowedFormats === undefined ||
      (Array.isArray(task.allowedFormats) &&
        task.allowedFormats.includes(task.format))) &&
    (task.support === undefined ||
      ['none', 'choice', 'hint'].includes(task.support)) &&
    (task.helpers === undefined ||
      (Array.isArray(task.helpers) &&
        task.helpers.every(
          w =>
            typeof w?.lemma === 'string' &&
            w.lemma.trim() &&
            (w.known === undefined || typeof w.known === 'boolean')
        ))) &&
    Array.isArray(task.requires) &&
    (task.format !== 'sentence' || task.sentenceEdition === '5.6.1')
  )
}
export function scopeDecision(scope: LearningScope, task: ScopeTask) {
  if (!isScope(scope) || !task || !validDescription(task)) return 'unverified'
  if (task.language !== scope.language) return 'language'
  if (
    ![task.target, ...task.requires].every(
      k => Object.hasOwn(topicNames, k) || Object.hasOwn(constructionNames, k)
    )
  )
    return 'unverified'
  if (scope.mode === 'open') return 'allowed'
  if (task.openOnly) return 'archive'
  const target = knowledge(scope, task.target)
  if (!target) return 'not-studied'
  if (
    target < 2 &&
    (task.role !== 'lesson' ||
      task.format === 'sentence' ||
      task.support === 'none' ||
      (!task.support && task.format !== 'choice'))
  )
    return 'needs-support'
  if (task.requires.some(k => knowledge(scope, k) !== 2)) return 'prerequisite'
  if (task.helpers) {
    const unknown = new Set(
      task.helpers
        .filter(w => w.known !== true)
        .map(w => w.lemma.trim().normalize('NFC').toLowerCase())
    )
    if (unknown.size > (task.role === 'transfer' ? 0 : 1)) return 'vocabulary'
  }
  return 'allowed'
}
export function admits(scope: LearningScope, task: ScopeTask) {
  return scopeDecision(scope, task) === 'allowed'
}
// Closed-class support only. No level, mode or target answer grants credit.
// Keep aligned with private.graded_support_v1 (checked against PostgreSQL).
const supportWords: Partial<Record<Knowledge, string[]>> = {
  articles: 'de het een'.split(' '),
  present:
    'ik jij je u hij zij ze we wij jullie ben bent is zijn heb hebt heeft hebben mij me jou hem haar ons hun mijn jouw uw onze dit dat deze die en of'.split(
      ' '
    ),
  prepositions:
    'aan achter bij boven door in met naar naast om onder op over te tot uit van voor zonder na'.split(
      ' '
    ),
  negative: 'niet geen niets'.split(' '),
  reflexive: 'zich'.split(' '),
  subordinate: 'omdat'.split(' '),
  temporal: 'toen terwijl'.split(' '),
  erPrep: 'er erop'.split(' '),
  comparison: 'dan'.split(' '),
}

export function knownHelpers(
  scope: LearningScope,
  familiar: readonly string[]
) {
  const known = new Set(
    familiar.map(w => w.trim().normalize('NFC').toLowerCase())
  )
  for (const [skill, words] of Object.entries(supportWords)) {
    if (
      (scope.topics[skill as Topic] ??
        scope.course?.skills[skill as Construction]) === 2
    )
      for (const word of words) known.add(word)
  }
  return known
}
// The same reviewed scene, prerequisites and vocabulary apply on both
// sides of a written check. Never infer knowledge from the course label.
export function admitsBankScene(
  scope: LearningScope,
  e: {
    target: Knowledge
    scope_version: string
    language: LearningScope['language']
  },
  s: {
    role: 'lesson' | 'independent'
    format: 'word' | 'choice'
    helpers: string[]
    requires: Knowledge[]
  },
  known: ReadonlySet<string>,
  writing: boolean
) {
  const choice = s.format === 'choice'
  return admits(scope, {
    target: e.target,
    requires:
      (!writing && choice) || e.target === 'spelling'
        ? s.requires
        : [...s.requires, 'spelling'],
    language: e.language,
    format: writing ? 'sentence' : s.format,
    role: s.role,
    support: writing
      ? 'none'
      : choice
        ? 'choice'
        : s.role === 'lesson'
          ? 'hint'
          : 'none',
    version: e.scope_version,
    reviewed: true,
    ...(writing && { sentenceEdition: '5.6.1' as const }),
    helpers: s.helpers.map(lemma => ({ lemma, known: known.has(lemma) })),
  })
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
