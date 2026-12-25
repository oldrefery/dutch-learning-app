import type { MiniEvent } from '../mini-history'
import { calendarDay } from '../preposition-progress'
import { toLocalDateKey } from '../review-insights'
import { activeMilliseconds } from './activity'
import {
  type Evidence,
  type GrammarSkill,
  grammarSkillLabels,
} from './evidence'

type Row = Pick<
  MiniEvent,
  'session' | 'id' | 'step' | 'day' | 'kind' | 'attempt' | 'help' | 'result'
> &
  Evidence & { edition: string; phase: 'lesson' | 'independent' | 'transfer' }
export type ProgressSource = (
  day: string,
  signal: AbortSignal,
  claim?: string
) => Promise<unknown>
export type ProgressConnection = {
  owner: string
  revision: number
  read: ProgressSource
}
export type GrammarProgress = {
  day: string
  events: Row[]
  opened: string[]
  recent: Record<string, string>
}
export async function readProgress(
  source?: ProgressConnection,
  claim?: string
): Promise<GrammarProgress | undefined> {
  if (!source) return
  const day = toLocalDateKey(new Date())
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      source.read(day, ctrl.signal, claim),
      new Promise<null>(resolve => {
        timer = setTimeout(() => {
          ctrl.abort()
          resolve(null)
        }, 4200)
      }),
    ])
    if (claim)
      return result === true
        ? { day, events: [], opened: [claim], recent: {} }
        : undefined
    const p = result as GrammarProgress & {
      version: number
      owner: string
      revision: number
    }
    if (
      !p ||
      p.version !== 1 ||
      p.owner !== source.owner ||
      p.revision !== source.revision ||
      p.day !== day ||
      !Array.isArray(p.events) ||
      !Array.isArray(p.opened) ||
      !p.recent ||
      typeof p.recent !== 'object'
    )
      return
    const events = p.events.filter(e => !!e.channel)
    for (const e of events) {
      if (
        !Object.hasOwn(grammarSkillLabels, e.skill) ||
        !['choice', 'blocks', 'gap', 'writing', 'repair'].includes(e.channel) ||
        !['lesson', 'independent', 'transfer'].includes(e.phase) ||
        !Number.isFinite(calendarDay(e.day)) ||
        !e.session ||
        !e.id ||
        !e.edition
      )
        return
    }
    return { day, events, opened: p.opened, recent: p.recent }
  } catch {
    return
  } finally {
    clearTimeout(timer)
  }
}
// A valid paraphrase can leave the requested skill untested. Neither it
// nor a later rewrite of that answer is a first independent assessment.
function scored(e: Row) {
  return e.result === 'revealed'
    ? e.attempt === 0
    : e.attempt === 1 && ['right', 'wrong', 'helped'].includes(e.result)
}
// Resolve by task and attempt number, not by device clock or delivery order.
// A dispute cancels the entire task, including a late arriving first answer.
function evidence(p: GrammarProgress) {
  const byStep = new Map<string, Row[]>()
  for (const e of new Map(p.events.map(r => [r.id, r])).values()) {
    const key = e.session + ':' + e.step
    const rows = byStep.get(key) ?? []
    rows.push(e)
    byStep.set(key, rows)
  }
  return [...byStep.values()]
    .flatMap(rows => {
      if (rows.some(r => r.result === 'disputed')) return []
      const first = rows.filter(scored)
      const r = first[0]
      if (
        !r ||
        first.length !== 1 ||
        r.day > p.day ||
        rows.some(e => e.result === 'target' && e.attempt === 1)
      )
        return []
      const failed = r.result === 'wrong'
      const helped = rows.some(
        e => e.help > 0 || e.result === 'revealed' || e.result === 'helped'
      )
      const solo =
        r.result === 'right' &&
        r.attempt === 1 &&
        !r.help &&
        (r.channel === 'gap' || r.channel === 'writing')
      return [
        { ...r, failed, helped, solo, context: r.edition + ':' + r.phase },
      ]
    })
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) ||
        Number(a.failed) - Number(b.failed) ||
        a.id.localeCompare(b.id)
    )
}
type Sample = ReturnType<typeof evidence>[number]
function summarize(rows: Sample[]) {
  const recent = rows.slice(-10)
  const clean = recent.filter(
    e =>
      e.solo &&
      !rows.some(x => x.day === e.day && x.edition === e.edition && !x.solo)
  )
  const solo = [...new Map(clean.map(e => [e.day + e.context, e])).values()]
  const independent = solo.some(a =>
    solo.some(b => a.day !== b.day && a.context !== b.context)
  )
  const struggling = recent.length >= 2 && recent.slice(-2).every(e => e.failed)
  const ready = independent && !struggling && !recent.at(-1)?.failed
  return {
    attempts: rows.length,
    solo: solo.length,
    errors: rows.filter(r => r.failed).length,
    ready,
    struggling,
  }
}
export function grammarProgress(p: GrammarProgress) {
  const rows = evidence(p)
  const day = calendarDay(p.day)
  const last = rows.at(-1)?.day
  const gentle = !!last && day - calendarDay(last) >= 7
  const skills = (Object.keys(grammarSkillLabels) as GrammarSkill[]).map(
    skill => ({
      skill,
      ...summarize(rows.filter(e => e.skill === skill)),
    })
  )
  const goals = new Map<string, ReturnType<typeof goal>>()
  function goal(edition: string) {
    const all = rows.filter(e => e.edition === edition)
    const first = all[0],
      latest = all.at(-1)
    if (!first || !latest) return
    const age = day - calendarDay(first.day)
    // A later failure can start a new review cycle, never a new transfer.
    let anchor = calendarDay(first.day)
    for (const answer of all) {
      const date = calendarDay(answer.day)
      if (answer.failed && date - anchor >= 7) anchor = date
    }
    const due = [7, 3, 1].find(
      n => day - anchor >= n && calendarDay(latest.day) - anchor < n
    )
    const difficulty = summarize(all.filter(e => e.skill === latest.skill))
    return {
      firstDay: first.day,
      latest: latest.day,
      phase: latest.phase,
      skill: latest.skill,
      failed: latest.failed,
      due,
      age,
      ...difficulty,
      canTransfer:
        age >= 7 && !p.opened.includes(edition) && latest.day !== p.day,
    }
  }
  for (const id of new Set(rows.map(r => r.edition))) goals.set(id, goal(id))
  const corrected = new Set(
    p.events
      .filter(e => e.result === 'corrected')
      .map(e => e.session + ':' + e.step)
  )
  return {
    skills,
    goals,
    gentle,
    day: p.day,
    recent: p.recent,
    active: activeMilliseconds(p.events.flatMap(e => e.spans ?? [])),
    counts: {
      total: rows.length,
      helped: rows.filter(e => e.helped).length,
      corrected: rows.filter(
        e => e.failed && corrected.has(e.session + ':' + e.step)
      ).length,
      transfers: rows.filter(e => e.phase === 'transfer' && e.solo).length,
    },
  }
}
