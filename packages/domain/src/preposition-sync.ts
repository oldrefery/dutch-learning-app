import { prepositionCatalog } from './preposition-catalog'
import { calendarDay } from './preposition-progress'
import type { PrepositionPracticeState } from './preposition-progress'
import type { PrepositionQuestion } from './preposition-practice'
import { toLocalDateKey } from './review-insights'

export type PrepositionGoals = PrepositionPracticeState['goals']
export type PracticeObservation = {
  id: string
  kind: 'visit' | 'session' | 'recall'
  day: string
  opened: string
  personal?: boolean
  source?: 'personal' | 'topic'
  finished?: boolean
  goal?: string
  hinted?: boolean
  finishedDay?: string
  hintedDay?: string
  answeredDay?: string
  correct?: boolean
}
export type PrepositionExchange = (
  owner: string,
  goals: PrepositionGoals,
  observations: PracticeObservation[],
  signal: AbortSignal
) => Promise<PrepositionGoals>

const pilotUrl = 'https://rvxykehwxjxfqckybtdg.supabase.co'
export const isLegacyPracticePilot = (url: string | undefined) =>
  url?.replace(/\/+$/u, '') === pilotUrl

export function prepositionDelivery(
  url: string | undefined,
  mode: string | undefined,
  owner?: string,
  qaAccounts?: string
) {
  if (isLegacyPracticePilot(url)) {
    const permitted =
      owner && qaAccounts?.split(',').some(id => id.trim() === owner)
    return mode === 'qa-sync' && permitted ? 'sync' : 'legacy'
  }
  if (mode === 'legacy') return 'legacy'
  return mode === 'sync' ? 'sync' : 'local'
}

export function visitObservation(
  personal: boolean,
  now = new Date()
): PracticeObservation {
  const day = toLocalDateKey(now)
  return {
    id: 'visit/' + day,
    kind: 'visit',
    day,
    opened: now.toISOString(),
    personal,
  }
}

export function sessionObservation(
  id: string,
  questions: PrepositionQuestion[],
  now = new Date()
): PracticeObservation {
  return {
    id,
    kind: 'session',
    day: toLocalDateKey(now),
    opened: now.toISOString(),
    source: questions.some(q => q.source === 'theme') ? 'topic' : 'personal',
    finished: false,
  }
}

export function recallObservation(
  id: string,
  q: PrepositionQuestion,
  now = new Date()
): PracticeObservation {
  return {
    id,
    kind: 'recall',
    goal: q.goalId,
    opened: now.toISOString(),
    day: toLocalDateKey(now),
    hinted: false,
  }
}

// Bound the initial pull even if a platform's fetch implementation ignores abort.
export async function exchangeWithDeadline(
  exchange: PrepositionExchange,
  owner: string,
  goals: PrepositionGoals,
  events: PracticeObservation[]
) {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      exchange(owner, goals, events, controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(new Error('Practice sync timed out'))
        }, 4500)
      }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

export function readPracticeGoals(value: unknown): PrepositionGoals {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid practice history')
  for (const [id, g] of Object.entries(value)) {
    if (
      !prepositionCatalog.some(x => x.id === id) ||
      !g ||
      !Array.isArray(g.seen) ||
      !g.seen.every((s: unknown) => typeof s === 'string')
    )
      throw new Error('Invalid practice goal')
    for (const answer of [g.first, g.transfer]) {
      if (!answer) continue
      calendarDay(answer.day)
      if (
        !['choice', 'hint', 'typed'].includes(answer.method) ||
        !['personal', 'theme'].includes(answer.material) ||
        typeof answer.correct !== 'boolean'
      )
        throw new Error('Invalid practice attempt')
    }
    if (g.latestDay) calendarDay(g.latestDay)
  }
  return value as PrepositionGoals
}
