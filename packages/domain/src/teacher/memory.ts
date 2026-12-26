import { calendarDay } from '../preposition-progress'
import {
  teacherSkills,
  type TeacherFact,
  type TeacherTarget,
  type TeacherSkill,
  type TeacherSnapshot,
} from './facts'

type Verdict =
  'right' | 'wrong' | 'typo' | 'assisted' | 'choice' | 'practice' | 'neutral'
export type TeacherEvidence = Pick<
  TeacherFact,
  'at' | 'task' | 'day' | 'skill' | 'context' | 'language' | 'format' | 'source'
> & {
  verdict: Verdict
  corrected: boolean
  result: TeacherFact['result']
}
const cancelled = (e: TeacherFact) =>
  e.result === 'disputed' || e.result === 'void'
const support = (e: TeacherFact) =>
  ['hint', 'helped', 'hinted_miss', 'revealed', 'seen'].includes(e.result)
const independent = (e: TeacherFact) =>
  e.result === 'right' || e.result === 'wrong' || e.result === 'typo'

function verdict(rows: TeacherFact[], seen: boolean): Verdict {
  const firsts = rows.filter(e => e.attempt === 1 && independent(e))
  if (
    rows.some(cancelled) ||
    firsts.length > 1 ||
    rows.some(
      e =>
        e.attempt === 1 && ['target', 'skipped', 'unchecked'].includes(e.result)
    )
  )
    return 'neutral'
  if (rows.some(e => e.attempt === 1 && support(e))) return 'assisted'
  const answer = firsts[0]
  if (!answer) return 'neutral'
  if (seen) return 'practice'
  if (answer.format === 'choice') return 'choice'
  return answer.result === 'right'
    ? 'right'
    : answer.result === 'typo'
      ? 'typo'
      : 'wrong'
}

function evidence(data: TeacherSnapshot, target: TeacherTarget) {
  const groups = new Map<string, TeacherFact[]>()
  const exposures = new Map<string, { at: number; id?: string }>()
  function mark(day: string, at: number, id?: string) {
    const earlier = exposures.get(day)
    if (!earlier || earlier.at > at) exposures.set(day, { at, id })
    else if (earlier.at === at && earlier.id !== id) exposures.set(day, { at })
  }
  const recognized = new Set<string>()
  const today = calendarDay(data.day)
  // Older Review events have no sense version. Do not borrow them across
  // a known different revision, even if an old device uploads it late.
  const changed = data.events.reduce(
    (latest, e) =>
      e.word === target.word &&
      e.meaning !== target.meaning &&
      e.day <= data.day
        ? Math.max(latest, e.at)
        : latest,
    0
  )
  for (const r of data.reviews) {
    if (r.word !== target.word || r.day > data.day) continue
    mark(r.day, r.at)
    if (r.at > changed && r.recognized && today - calendarDay(r.day) < 30)
      recognized.add(r.day)
  }
  const events = new Map<string, TeacherFact>()
  for (const e of data.events) {
    if (e.word !== target.word || e.meaning !== target.meaning) continue
    const prev = events.get(e.id)
    if (
      prev &&
      (Object.keys(prev) as (keyof TeacherFact)[]).some(k => prev[k] !== e[k])
    )
      return
    events.set(e.id, e)
  }
  for (const e of events.values()) {
    const batch = groups.get(e.task) ?? []
    batch.push(e)
    groups.set(e.task, batch)
    // Even a disputed task may have displayed the answer. A later
    // independent success on that day cannot establish retention.
    if (
      e.day <= data.day &&
      !['skipped', 'void', 'unchecked', 'disputed'].includes(e.result)
    )
      mark(e.day, e.at, e.id)
  }
  const rows: TeacherEvidence[] = []
  for (const batch of groups.values()) {
    const sorted = batch.sort(
      (a, b) => a.attempt - b.attempt || a.at - b.at || a.id.localeCompare(b.id)
    )
    const e = sorted.find(r => r.attempt === 1 && independent(r)) ?? sorted[0]
    if (e.day > data.day || today - calendarDay(e.day) >= 90) continue
    const conflict = batch.some(
      r =>
        r.skill !== e.skill ||
        r.format !== e.format ||
        r.context !== e.context ||
        r.language !== e.language ||
        r.source !== e.source
    )
    const seen = exposures.get(e.day)?.id !== e.id
    const result =
      conflict || batch.every(r => r.result === 'seen')
        ? 'neutral'
        : verdict(batch, seen)
    rows.push({
      at: e.at,
      task: e.task,
      day: e.day,
      skill: e.skill,
      context: e.context,
      source: e.source,
      language: e.language,
      format: e.format,
      verdict: result,
      result:
        batch.find(cancelled)?.result ??
        batch.find(r => r.result === 'helped' || r.result === 'hinted_miss')
          ?.result ??
        e.result,
      corrected:
        (result === 'wrong' || result === 'typo') &&
        batch.some(r => r.attempt > 1 && r.result === 'corrected'),
    })
  }
  rows.sort(
    (a, b) =>
      a.day.localeCompare(b.day) || a.at - b.at || a.task.localeCompare(b.task)
  )
  return {
    rows,
    recognitionDays: [...recognized].sort(),
    seenToday: exposures.has(data.day),
  }
}

function skillMemory(
  rows: TeacherEvidence[],
  skill: TeacherSkill,
  today: number,
  recognized?: string
) {
  const history = rows.filter(e => e.skill === skill && e.verdict !== 'neutral')
  const recent = history.filter(e => today - calendarDay(e.day) < 30)
  const successes = new Set<string>()
  const failures = new Set<string>()
  const contexts = new Set<string>()
  for (const row of recent) {
    if (row.verdict === 'wrong') {
      successes.clear()
      contexts.clear()
      if (recognized && row.day > recognized) failures.add(row.day)
    }
    if (row.verdict === 'right') {
      successes.add(row.day)
      contexts.add(row.context)
      if (successes.size >= 2) failures.clear()
    }
  }
  const last = history.at(-1)
  return {
    skill,
    last: last?.verdict,
    ageDays: last ? today - calendarDay(last.day) : undefined,
    stale: !!last && !recent.length,
    priority: failures.size >= 2,
    independentDays: successes.size,
    differentContexts: contexts.size > 1,
    difficultyDays: failures.size,
  }
}

// 'undefined' is an unavailable snapshot. A valid snapshot with no attempts
// is an untested meaning. This projection never grants topics or changes SRS.
export function teacherMemory(
  data: TeacherSnapshot,
  owner: string,
  target: TeacherTarget,
  recallLanguage?: 'ru' | 'en'
) {
  if (data.owner !== owner || !data.words.includes(target.word)) return
  const facts = evidence(data, target)
  if (!facts) return
  const today = calendarDay(data.day)
  // Exposure and recognition are shared. Only a typed Teacher prompt in
  // the current language can establish (or disprove) recall from that cue.
  const rows = recallLanguage
    ? facts.rows.filter(
        e =>
          e.skill !== 'recall' ||
          (e.source === 'teacher' &&
            e.format === 'typed' &&
            e.language === recallLanguage)
      )
    : facts.rows
  const skills = teacherSkills.map(s =>
    skillMemory(rows, s, today, facts.recognitionDays[1])
  )
  const recall = skills.find(s => s.skill === 'recall')!
  return {
    ...target,
    ...facts,
    rows,
    skills,
    suggestRecall:
      !facts.seenToday &&
      facts.recognitionDays.length >= 2 &&
      !recall.independentDays,
  }
}
