import { getHeadwordArticle } from './dutch-headword'

export type VocabularyPracticeKind = 'articles' | 'prepositions'

export interface VocabularyPracticeWord {
  word_id: string
  dutch_lemma: string
  part_of_speech: string | null
  article: string | null
  preposition: string | null
  examples: unknown
}

export interface VocabularyPracticeQuestion {
  id: string
  prompt: string
  options: readonly string[]
  answer: string
  explanation: string
}

const ARTICLES = ['de', 'het'] as const
const PREPOSITIONS = ['naar', 'op', 'van'] as const
const wordKey = (word: string) =>
  word.normalize('NFC').trim().toLocaleLowerCase('nl').replace(/\s+/gu, ' ')

// These approved A1 examples have a single answer among the offered choices.
const APPROVED_PREPOSITIONS = [
  { lemma: 'wachten', answer: 'op', example: 'Ik wacht op de bus.' },
  { lemma: 'houden', answer: 'van', example: 'Wij houden van muziek.' },
  { lemma: 'luisteren', answer: 'naar', example: 'Ik luister naar de radio.' },
]

function articleQuestion(word: VocabularyPracticeWord) {
  if (word.part_of_speech !== 'noun') return null
  const headword = word.dutch_lemma.trim()
  const supplied = /^(de|het)\s+/iu.exec(headword)
  const noun = supplied ? headword.slice(supplied[0].length) : headword
  const answer = getHeadwordArticle(noun, word.article)?.trim().toLowerCase()
  if (
    !noun ||
    (answer !== 'de' && answer !== 'het') ||
    (supplied && supplied[1].toLowerCase() !== answer)
  )
    return null
  return {
    key: wordKey(noun),
    id: `articles:${word.word_id}:${answer}`,
    prompt: `___ ${noun}`,
    options: ARTICLES,
    answer,
    explanation: `${answer} ${noun}`,
  }
}

function prepositionQuestion(word: VocabularyPracticeWord) {
  const examples = word.examples
  if (!Array.isArray(examples)) return null
  const lemma = wordKey(word.dutch_lemma)
  const row = APPROVED_PREPOSITIONS.find(
    item =>
      (item.lemma === lemma || `${item.lemma} ${item.answer}` === lemma) &&
      word.preposition?.trim().toLowerCase() === item.answer
  )
  if (
    !row ||
    !examples.some(
      example =>
        example && typeof example === 'object' && example.nl === row.example
    )
  )
    return null
  const token = new RegExp(`\\b${row.answer}\\b`, 'gu')
  if (Array.from(row.example.matchAll(token)).length !== 1) return null
  return {
    key: row.example,
    id: `prepositions:${word.word_id}:${row.answer}`,
    prompt: row.example.replace(token, '___'),
    options: PREPOSITIONS,
    answer: row.answer,
    explanation: row.example,
  }
}

export function buildVocabularyPracticeQuestions(
  words: readonly VocabularyPracticeWord[],
  kind: VocabularyPracticeKind
): VocabularyPracticeQuestion[] {
  const build = kind === 'articles' ? articleQuestion : prepositionQuestion
  const distinct = new Map<string, VocabularyPracticeQuestion | null>()
  for (const word of words) {
    const candidate = build(word)
    if (!candidate) continue
    const { key, ...question } = candidate
    const previous = distinct.get(key)
    if (previous === null) continue
    if (previous && previous.answer !== question.answer) distinct.set(key, null)
    else if (!previous || question.id < previous.id) distinct.set(key, question)
  }
  return [...distinct.values()].filter(question => question !== null)
}

interface PracticeAttempt {
  date: string
  correct: boolean
}

interface PracticeHistory {
  first: PracticeAttempt
  latest: PracticeAttempt
  afterWeek?: PracticeAttempt
}

export type VocabularyPracticeHistory = Record<string, PracticeHistory>

const weekElapsed = (first: string, current: string) =>
  Date.parse(current) - Date.parse(first) >= 7 * 24 * 60 * 60 * 1000

export function recordVocabularyPracticeAttempt(
  history: VocabularyPracticeHistory,
  questionId: string,
  attempt: PracticeAttempt
): VocabularyPracticeHistory {
  const prior = history[questionId]
  if (prior && prior.latest.date >= attempt.date) return history
  return {
    ...history,
    [questionId]: prior
      ? {
          ...prior,
          latest: attempt,
          afterWeek:
            prior.afterWeek ??
            (weekElapsed(prior.first.date, attempt.date) ? attempt : undefined),
        }
      : { first: attempt, latest: attempt },
  }
}

export function selectVocabularyPracticeDeck(
  questions: readonly VocabularyPracticeQuestion[],
  history: VocabularyPracticeHistory,
  date: string
) {
  const priority = (question: VocabularyPracticeQuestion) => {
    const prior = history[question.id]
    if (!prior) return 1
    return !prior.afterWeek && weekElapsed(prior.first.date, date) ? 0 : 2
  }
  return [...questions]
    .sort(
      (left, right) =>
        priority(left) - priority(right) ||
        (history[left.id]?.latest.date ?? '').localeCompare(
          history[right.id]?.latest.date ?? ''
        ) ||
        left.id.localeCompare(right.id)
    )
    .slice(0, 10)
}

export function summarizeVocabularyPractice(
  history: VocabularyPracticeHistory,
  questions: readonly Pick<VocabularyPracticeQuestion, 'id'>[]
) {
  let total = 0
  let first = 0
  let afterWeek = 0
  for (const { id } of questions) {
    const result = history[id]
    if (!result?.afterWeek) continue
    total++
    if (result.first.correct) first++
    if (result.afterWeek.correct) afterWeek++
  }
  return { total, first, afterWeek }
}

export function summarizeVocabularyPracticeMetrics(
  history: VocabularyPracticeHistory
) {
  const ids = Object.keys(history)
  const kinds = ['articles', 'prepositions'] as const
  return kinds.map(kind => ({
    kind,
    ...summarizeVocabularyPractice(
      history,
      ids.filter(id => id.startsWith(`${kind}:`)).map(id => ({ id }))
    ),
  }))
}

// A read failure must never turn an existing history into an empty one.
export function readPracticeHistory(
  value: string | null
): VocabularyPracticeHistory {
  if (value === null) return {}
  const history = JSON.parse(value)
  if (!history || typeof history !== 'object' || Array.isArray(history))
    throw new Error('Invalid practice history')
  for (const entry of Object.values(history as VocabularyPracticeHistory)) {
    if (!entry?.first || typeof entry.latest?.date !== 'string')
      throw new Error('Invalid practice attempt')
  }
  return history
}

export interface PracticeAnswer {
  questionId: string
  attempt: PracticeAttempt
}

// Reapply only this attempt to the latest history, even after midnight or a retry.
export function preparePracticeSave(
  saved: string | null,
  answer: PracticeAnswer
) {
  const history = readPracticeHistory(saved)
  const { questionId, attempt } = answer
  const next = recordVocabularyPracticeAttempt(history, questionId, attempt)
  return {
    next,
    changed: next !== history,
    paired:
      !history[questionId]?.afterWeek && Boolean(next[questionId]?.afterWeek),
  }
}
