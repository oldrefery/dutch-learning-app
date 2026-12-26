import {
  admits,
  materialVersion,
  type LearningScope,
  type Knowledge,
  type Topic,
} from './learning-scope'
import {
  prepositionCatalog,
  type PrepositionGoal,
  type PrepositionTheme,
} from './preposition-catalog'
import type {
  PrepositionMaterial,
  PrepositionQuestion,
} from './preposition-practice'
import type { SpellingQuestion } from './spelling-practice'
import type { VocabularyPracticeQuestion } from './vocabulary-practice'

// Exact, complete contexts only. A reserved line can never enter a lesson.
// Unknown forms, punctuation changes and partial matches require a new review.
type Line = { goal: string; nl: string; needs: Knowledge[]; weekly?: boolean }
const lines: Line[] = [
  { goal: 'wachten-op', nl: 'Ik wacht op de bus.', needs: ['present'] },
  {
    goal: 'luisteren-naar',
    nl: 'Ik luister naar de radio.',
    needs: ['present'],
  },
  { goal: 'denken-aan', nl: 'Ik denk aan mijn familie.', needs: ['present'] },
  {
    goal: 'houden-van',
    nl: 'Wij houden van muziek.',
    needs: ['present', 'plural'],
  },
  {
    goal: 'transport-met',
    nl: 'We gaan met de trein.',
    needs: ['present', 'plural'],
  },
  {
    goal: 'wachten-op',
    nl: 'We moesten even wachten op de kelner.',
    needs: ['past', 'modal', 'plural', 'necessity'],
  },
  {
    goal: 'rekenen-op',
    nl: 'Je kunt op mijn hulp rekenen.',
    needs: ['present', 'modal'],
  },
  {
    goal: 'rekenen-op',
    nl: 'Mijn team rekent op mijn steun.',
    needs: ['present'],
    weekly: true,
  },
  {
    goal: 'denken-aan',
    nl: 'Denk je vaak aan je jeugd?',
    needs: ['present', 'question', 'inversion'],
  },
  {
    goal: 'zich-ontfermen-over',
    nl: 'De buren ontfermen zich over de zwerfkat.',
    needs: ['present', 'plural', 'reflexive'],
  },
  {
    goal: 'zich-kenmerken-door',
    nl: 'Dit team kenmerkt zich door een open sfeer.',
    needs: ['present', 'reflexive', 'adjective'],
  },
]

type Scope = LearningScope | undefined
export function permits(
  scope: Scope,
  target: Topic,
  requires: Knowledge[] = [],
  role: 'lesson' | 'independent' | 'transfer' = 'lesson'
) {
  return (
    !scope ||
    admits(scope, {
      target,
      requires,
      role,
      support:
        role !== 'lesson' ? 'none' : target === 'spelling' ? 'hint' : 'choice',
      reviewed: true,
      language: scope.language,
      version: materialVersion,
      format: role === 'transfer' || target === 'spelling' ? 'word' : 'choice',
    })
  )
}

export function acceptsLine(
  scope: Scope,
  id: string,
  prompt: string,
  role: 'lesson' | 'independent' | 'transfer' = 'lesson'
) {
  if (!scope || scope.mode === 'open') return true
  const goal = prepositionCatalog.find(g => g.id === id)
  if (
    !goal ||
    !goal.explanation[scope.language] ||
    !goal.meaning[scope.language] ||
    !goal.options.includes(goal.answer)
  )
    return false
  if (!prompt.includes('___') || !goal.options.every(o => /^[a-z]+$/u.test(o)))
    return false
  const sentence = prompt.replace('___', goal.answer)
  if (/\b(de|het|een)\b/iu.test(sentence) && scope.topics.articles !== 2)
    return false
  const line = lines.find(
    l =>
      l.goal === id && l.nl === sentence && !!l.weekly === (role === 'transfer')
  )
  return !!line && permits(scope, 'prepositions', line.needs, role)
}
export function practiceThemes(material: PrepositionMaterial) {
  return (['travel', 'work', 'daily-life'] as PrepositionTheme[]).filter(t =>
    prepositionCatalog.some(
      g =>
        !material.personal[g.id] &&
        g.examples.some(
          ([id, p]) =>
            id === g.topics[t] && acceptsLine(material.scope, g.id, p)
        )
    )
  )
}
export function eligiblePrompts(
  scope: Scope,
  g: PrepositionGoal,
  personal: { prompt: string }[]
) {
  return [
    ...new Set([...personal.map(p => p.prompt), ...g.examples.map(e => e[1])]),
  ].filter(p => acceptsLine(scope, g.id, p, 'independent'))
}
export function eligibleQuestion(
  material: PrepositionMaterial,
  q: PrepositionQuestion
) {
  const g = prepositionCatalog.find(item => item.id === q.goalId)
  if (
    !g ||
    q.answer !== g.answer ||
    q.sentence !== q.prompt.replace('___', g.answer) ||
    JSON.stringify(q.options) !== JSON.stringify(g.options) ||
    q.meaning?.ru !== g.meaning.ru ||
    q.meaning?.en !== g.meaning.en
  )
    return false
  if (q.mode === 'recall')
    return (
      (material.scope?.mode !== 'guided' ||
        !!material.familiar?.includes(g.id)) &&
      material.reserves[g.id]?.includes(q.prompt) &&
      acceptsLine(material.scope, g.id, q.prompt, 'transfer')
    )
  return (
    acceptsLine(material.scope, g.id, q.prompt) &&
    (q.source === 'theme'
      ? g.examples.some(
          ([source, p]) => source === q.contextSource && p === q.prompt
        )
      : material.personal[g.id]?.some(
          p => p.wordId === q.wordId && p.prompt === q.prompt
        ))
  )
}
const simpleWord = /^(?:(?:de|het) )?[\p{L}\p{M}]+(?:[-'][\p{L}\p{M}]+)*$/iu
export function scopeArticles(
  rows: VocabularyPracticeQuestion[],
  scope: Scope
) {
  if (scope?.mode !== 'guided') return rows
  return rows.filter(
    q =>
      permits(scope, 'articles') &&
      simpleWord.test(q.explanation) &&
      q.prompt.startsWith('___ ') &&
      q.prompt.replace('___', q.answer) === q.explanation &&
      q.options.length === 2 &&
      q.options.includes('de') &&
      q.options.includes('het') &&
      q.options.includes(q.answer)
  )
}

// The approval binds the headword, the unmasked example and the training
// meaning. Do not copy arbitrary saved explanation text into a lesson.
const contexts: [string, string, string, string, Topic[]][] = [
  [
    'kat',
    'Ik heb een kat.',
    'У меня есть кошка.',
    'I have a cat.',
    ['present'],
  ],
  [
    'kat',
    'Ik heb een kat gezien.',
    'Я видел кошку.',
    'I have seen a cat.',
    ['perfect'],
  ],
  ['kat', 'De kat slaapt.', 'Кошка спит.', 'The cat sleeps.', ['present']],
  ['bos', 'Ik zie het bos.', 'Я вижу лес.', 'I see the forest.', ['present']],
  ['klok', 'De klok tikt.', 'Часы тикают.', 'The clock ticks.', ['present']],
  [
    'boek',
    'Ik lees een boek.',
    'Я читаю книгу.',
    'I read a book.',
    ['present'],
  ],
  [
    'wachten',
    'Ik wacht op de bus.',
    'Я жду автобус.',
    'I am waiting for the bus.',
    ['present', 'prepositions'],
  ],
  [
    'luisteren',
    'Ik luister naar de radio.',
    'Я слушаю радио.',
    'I listen to the radio.',
    ['present', 'prepositions'],
  ],
  [
    'denken',
    'Ik denk aan mijn familie.',
    'Я думаю о своей семье.',
    'I am thinking about my family.',
    ['present', 'prepositions'],
  ],
]
const lemma = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/^(de|het) /u, '')
    .replace(/ (op|aan|naar)$/u, '')
function context(scope: LearningScope, head: string, nl: string) {
  if (/\b(de|het|een)\b/iu.test(nl) && scope.topics.articles !== 2)
    return undefined
  return contexts.find(
    ([term, s, , , needs]) =>
      term === lemma(head) &&
      s.toLowerCase() === nl.toLowerCase() &&
      permits(scope, needs[0], needs.slice(1), 'independent')
  )
}
export function reviewExample<T extends { nl: string }>(
  scope: Scope,
  head: string,
  examples?: readonly T[] | null,
  gloss?: string
) {
  if (scope?.mode !== 'guided') return examples?.find(e => e.nl.trim())
  if (
    lemma(head) === 'bos' &&
    !/^(лес|forest|woods|wood)$/iu.test(gloss?.trim() ?? '')
  )
    return undefined
  for (const example of examples ?? []) {
    const approved = context(scope, head, example.nl)
    if (approved) return { nl: approved[1], ru: approved[2], en: approved[3] }
  }
  return undefined
}
export function scopeSpelling(rows: SpellingQuestion[], scope: Scope) {
  if (scope?.mode !== 'guided') return rows
  if (!permits(scope, 'spelling')) return []
  return rows.flatMap(q => {
    if (!simpleWord.test(q.answer) || q.topics.includes('phrases')) return []
    if (/^(de|het) /iu.test(q.answer) && scope.topics.articles !== 2) return []
    const cue = q.localized?.[scope.language] ?? q.prompt
    if (scope.language === 'ru' && !/[а-яё]/iu.test(cue)) return []
    if (q.topics.includes('reflexive') && scope.topics.reflexive !== 2)
      return []
    if (q.topics.includes('separable') && scope.topics.separable !== 2)
      return []
    const candidates = (q.contexts ?? (q.context ? [q.context] : [])).filter(
      p =>
        (lemma(q.answer) !== 'bos' ||
          /^(лес|forest|woods|wood)$/iu.test(cue)) &&
        context(scope, q.answer, p.replace('…', q.answer))
    )
    return [
      {
        ...q,
        context: candidates[0] ?? null,
        contexts: candidates.length > 1 ? candidates : undefined,
      },
    ]
  })
}
