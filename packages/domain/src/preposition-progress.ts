import { matchesGap } from './sentence-check'
import { prepositionCatalog } from './preposition-catalog'
import type { PrepositionQuestion } from './preposition-practice'
import type {
  VocabularyPracticeHistory,
  VocabularyPracticeWord,
} from './vocabulary-practice'

type Attempt = {
  opened?: string
  id?: string
  day: string
  correct: boolean
  material: 'personal' | 'theme'
  method: 'choice' | 'typed' | 'hint'
}
type GoalHistory = {
  seen: string[]
  first?: Attempt
  latestDay?: string
  transfer?: Attempt
}
interface OpenQuestion {
  opened?: string
  id: string
  question: PrepositionQuestion
  hinted: boolean
  result?: Attempt
}
export interface PrepositionPracticeState {
  version: 2
  goals: Record<string, GoalHistory>
  completed: Record<
    string,
    { goalId: string; mode: PrepositionQuestion['mode']; result: Attempt }
  >
  active?: OpenQuestion
}
export const newPrepositionPractice = (): PrepositionPracticeState => ({
  version: 2,
  goals: {},
  completed: {},
})

export const normalize = (text: string) =>
  text.normalize('NFC').trim().toLocaleLowerCase('nl')
export const contextKey = (prompt: string) =>
  normalize(prompt)
    .replace(/[.!?]+$/u, '')
    .replace(/\s+/gu, ' ')

export function calendarDay(day: string) {
  const ms = Date.parse(day + 'T00:00:00Z')
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== day)
    throw new RangeError('Expected a local calendar date in YYYY-MM-DD format')
  return ms / 86_400_000
}

/** Persist the returned state after open, hint and submit. An interrupted client resumes active. */
export function openPrepositionQuestion(
  state: PrepositionPracticeState,
  question: PrepositionQuestion,
  attemptId: string,
  opened?: string
): PrepositionPracticeState {
  if (!attemptId.trim()) throw new Error('Missing attempt ID')
  if (
    Object.prototype.hasOwnProperty.call(state.completed, attemptId) ||
    state.active?.id === attemptId
  )
    return state
  const previous = state.goals[question.goalId] ?? { seen: [] }
  const key = contextKey(question.prompt)
  // A stale deck must not convert a previously seen sentence into a fresh test.
  if (
    question.mode === 'recall' &&
    (previous.transfer || previous.seen.includes(key))
  )
    return state
  const seen = previous.seen.includes(key)
    ? previous.seen
    : [...previous.seen, key]
  return {
    ...state,
    goals: { ...state.goals, [question.goalId]: { ...previous, seen } },
    active: {
      id: attemptId,
      question,
      hinted: false,
      ...(opened ? { opened } : {}),
    },
  }
}
export function showPrepositionHint(
  state: PrepositionPracticeState,
  attemptId: string
): PrepositionPracticeState {
  const active = state.active
  if (
    !active ||
    active.id !== attemptId ||
    active.result ||
    active.hinted ||
    active.question.mode !== 'recall'
  )
    return state
  return { ...state, active: { ...active, hinted: true } }
}
export function submitPrepositionAnswer(
  state: PrepositionPracticeState,
  attemptId: string,
  input: string,
  day: string
): PrepositionPracticeState {
  const active = state.active
  const value = normalize(input)
  if (!active || active.id !== attemptId || active.result || !value)
    return state
  const { question } = active
  if (
    (question.mode === 'choice' || active.hinted) &&
    !question.options.includes(value)
  )
    return state
  calendarDay(day)
  const attempt: Attempt = {
    ...(active.opened ? { opened: active.opened, id: attemptId } : {}),
    day,
    material: question.source === 'theme' ? 'theme' : 'personal',
    correct: matchesGap(value, question.prompt, [question.answer]),
    method:
      question.mode === 'choice' ? 'choice' : active.hinted ? 'hint' : 'typed',
  }
  const previous = state.goals[question.goalId]
  const history: GoalHistory = {
    ...previous,
    first: previous.first ?? attempt,
    latestDay:
      previous.latestDay && previous.latestDay > day ? previous.latestDay : day,
  }
  if (
    question.mode === 'recall' &&
    previous.first &&
    !previous.transfer &&
    calendarDay(day) - calendarDay(previous.first.day) >= 7
  )
    history.transfer = attempt
  return {
    ...state,
    active: { ...active, result: attempt },
    completed: {
      ...state.completed,
      [attemptId]: {
        goalId: question.goalId,
        mode: question.mode,
        result: attempt,
      },
    },
    goals: { ...state.goals, [question.goalId]: history },
  }
}

// V1 compared a repeated sentence. Even its afterWeek result is never credited
// as a successful test in a new context. Copy only compatible choice history.
export function importPrepositionHistory(
  state: PrepositionPracticeState,
  legacy: VocabularyPracticeHistory,
  words: readonly Pick<VocabularyPracticeWord, 'word_id' | 'dutch_lemma'>[]
): PrepositionPracticeState {
  const goals = { ...state.goals }
  for (const word of words) {
    for (const goal of prepositionCatalog) {
      if (!['wachten-op', 'luisteren-naar', 'houden-van'].includes(goal.id))
        continue
      // The old recognizer accepted either spelling regardless of the stored POS.
      const lemma = normalize(word.dutch_lemma).replace(/\s+/gu, ' ')
      if (lemma !== goal.verb && lemma !== goal.verb + ' ' + goal.answer)
        continue
      const old = legacy['prepositions:' + word.word_id + ':' + goal.answer]
      if (!old) continue
      const history = goals[goal.id] ?? { seen: [] }
      const first: Attempt = {
        day: old.first.date,
        material: 'personal',
        correct: old.first.correct,
        method: 'choice',
      }
      const prompt = contextKey(goal.examples[0][1])
      goals[goal.id] = {
        ...history,
        seen: history.seen.includes(prompt)
          ? history.seen
          : [...history.seen, prompt],
        first:
          !history.first || first.day < history.first.day
            ? first
            : history.first,
        latestDay:
          history.latestDay && history.latestDay > old.latest.date
            ? history.latestDay
            : old.latest.date,
      }
    }
  }
  return { ...state, goals }
}
