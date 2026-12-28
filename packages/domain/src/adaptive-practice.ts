import {
  exercises,
  type Exercise,
  type PersonalMaterial,
  type Skill,
} from './personal-history'
import { eligiblePrompts } from './scope-material'
import { prepositionCatalog } from './preposition-catalog'
import { calendarDay } from './preposition-progress'
import {
  DIFFICULT_EASINESS_FACTOR_THRESHOLD,
  toLocalDateKey,
} from './review-insights'
import { spellingProgress, type PracticeDay } from './spelling-history'

interface Memory {
  easinessFactor: number
  nextReviewDate: string
  repetitionCount: number
  lastReviewedAt: string | null
}

// Rank only already-due cards in the daily block. Reserve a place for
// the oldest one so a stream of difficult cards cannot starve the rest.
export function dailyReviews<T>(
  due: readonly T[],
  limit: number,
  memory: (card: T) => Memory
) {
  if (limit <= 0 || !due.length) return []
  const ordered = due
    .map(card => {
      const m = memory(card)
      const lapse = m.lastReviewedAt && !m.repetitionCount
      const rank = lapse
        ? 2
        : m.easinessFactor <= DIFFICULT_EASINESS_FACTOR_THRESHOLD
          ? 1
          : 0
      return { card, rank, date: m.nextReviewDate }
    })
    .sort((a, b) => a.date.localeCompare(b.date))
  const oldest = ordered[0]
  const selected = ordered.sort((a, b) => b.rank - a.rank).slice(0, limit)
  if (limit > 1 && !selected.includes(oldest))
    selected[selected.length - 1] = oldest
  return selected.map(row => row.card)
}

const goals = new Map(prepositionCatalog.map(goal => [goal.id, goal]))
const seconds = { articles: 20, prepositions: 30, spelling: 40 }
const normal = (s: string) => s.normalize('NFC').trim().toLowerCase()

// Rotate equally useful cards across days without depending on SQLite or
// network row order. No user identifiers leave the client.
function rotation(id: string, day: number) {
  let hash = day
  for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619)
  return hash >>> 0
}

export function adaptiveDeck(
  material: PersonalMaterial,
  spelling: PracticeDay[],
  skills: PracticeDay[],
  today: string
) {
  const day = calendarDay(today)
  const questions = exercises(material)
  const ids = new Map(questions.map(q => [q.wordId, q.skill]))
  const rows = skills
    .concat(
      spelling.map(row => ({ ...row, word_id: 'spelling:' + row.word_id }))
    )
    .filter(row => ids.has(row.word_id) && row.day <= today)
  const mistakes = new Map(
    spellingProgress(questions, rows, today).items.map(m => [
      m.question.wordId,
      m,
    ])
  )
  const history = new Map<string, PracticeDay[]>()
  const areas: Record<Skill, { tries: number; misses: number }> = {
    articles: { tries: 0, misses: 0 },
    prepositions: { tries: 0, misses: 0 },
    spelling: { tries: 0, misses: 0 },
  }
  let last = 0
  for (const row of rows.sort((a, b) => a.day.localeCompare(b.day))) {
    const attempts = history.get(row.word_id) ?? []
    attempts.push(row)
    history.set(row.word_id, attempts)
    const date = calendarDay(row.day)
    last = Math.max(last, date)
    if (day - date < 30) {
      const area = areas[ids.get(row.word_id)!]
      area.tries++
      if (row.hinted || !row.correct) area.misses++
    }
  }
  const cards = new Map(material.spelling.map(q => [q.wordId, q]))
  const prompts = new Set<string>()
  const ambiguous = new Set<string>()
  for (const word of cards.values()) {
    const key = normal(word.prompt)
    if (prompts.has(key)) ambiguous.add(key)
    prompts.add(key)
    if (word.reviewed) {
      const date = new Date(word.reviewed)
      if (Number.isFinite(date.getTime()))
        last = Math.max(last, calendarDay(toLocalDateKey(date)))
    }
  }
  const gentle = last > 0 && day - last >= 7
  let available = false
  const candidates = questions.flatMap(q => {
    const id = q.wordId
    const key = id.split(':')[1]
    const goal = q.skill === 'prepositions' ? goals.get(key) : undefined
    const personal = goal ? (material.prepositions?.personal[key] ?? []) : []
    const attempts = history.get(id) ?? []
    const previous = attempts.at(-1)
    if (goal && !personal.length && !previous) return []
    available = true
    const due = mistakes.get(id)?.next
    const age = previous ? day - calendarDay(previous.day) : 0
    if (previous && (due != null ? due > day : age < 7)) return []
    const area = areas[q.skill]
    // Two clean attempts worth of smoothing for sparsely tried skills.
    const weakness = area.misses / (area.tries + 2)
    const word = goal ? undefined : cards.get(key)
    const difficult = word?.topics.includes('difficult')
    const familiar = word?.familiar && q.skill === 'spelling'
    const lapse = mistakes.get(id)
    const t = (ru: string, en: string) =>
      material.prepositions?.scope?.language === 'ru' ? ru : en
    const reason =
      due != null
        ? t(
            'Пора проверить прошлую ошибку.',
            'An earlier mistake is due again.'
          )
        : difficult
          ? t('Эта карточка вызывала трудности.', 'A difficult review card.')
          : weakness > 0
            ? t(
                'Закрепим то, что недавно не получилось.',
                'More practice for a skill you missed recently.'
              )
            : familiar
              ? t(
                  'Вы уже повторяли это слово. Попробуйте его написать.',
                  'You’ve reviewed this word. Try writing it.'
                )
              : previous
                ? t('Проверьте, что запомнили.', 'Check what you remember.')
                : t('Из вашего словаря.', 'From your vocabulary.')
    const question: Exercise = { ...q, reason }
    const confident = previous?.correct && !previous.hinted
    let source = personal[0]?.wordId
    if (goal) {
      const contexts = eligiblePrompts(
        material.prepositions?.scope,
        goal,
        personal
      )
      if (!contexts.length) return []
      question.prompt = contexts[attempts.length % contexts.length]
      source =
        personal.find(item => item.prompt === question.prompt)?.wordId ?? source
    } else if (word) {
      const context =
        word.contexts?.[attempts.length % word.contexts.length] ?? word.context
      if (
        q.skill === 'articles' &&
        context &&
        normal(q.prompt.replace('___', q.answer)) === normal(word.answer)
      ) {
        question.prompt = context.replace('…', () => q.prompt)
      } else if (q.skill === 'spelling' && !ambiguous.has(normal(q.prompt))) {
        question.cue = context ?? undefined
        question.recall =
          !!confident &&
          !!context &&
          (!word.contexts ||
            (attempts.length >= word.contexts.length &&
              attempts.at(-2)?.correct === true))
      }
    }
    const score =
      (due != null
        ? 100 + Math.min(14, day - due) + Math.min(5, lapse?.missed ?? 0)
        : 0) +
      weakness * 12 +
      (difficult ? 4 : 0) +
      (familiar && !previous ? 2 : 0) +
      Math.min(3, age / 7)
    return [{ question, score, order: rotation(id, day), card: source ?? key }]
  })
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      a.order - b.order ||
      a.question.wordId.localeCompare(b.question.wordId)
  )
  const seen = new Set<string>()
  const forms = new Set<string>()
  const deck: Exercise[] = []
  let budget = 300
  for (const { question, card } of candidates) {
    const cost = seconds[question.skill]
    const form = normal(question.title)
    if (seen.has(card) || forms.has(form) || cost > budget) continue
    forms.add(form)
    seen.add(card)
    deck.push(question)
    budget -= cost
    if (deck.length === (gentle ? 5 : 10)) break
  }
  return { deck, gentle, available }
}
