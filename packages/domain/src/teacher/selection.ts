import { published } from '../grammar/release'
import { calendarDay } from '../preposition-progress'
import { spellingProgress, type PracticeDay } from '../spelling-history'
import type { grammarProgress } from '../grammar/progression'
import type { teacherMemory } from './memory'
import type { TeacherJournal } from './practice'
import {
  head,
  tokens,
  type Activity,
  type Material,
  type TeacherRequest,
  activityCue,
  writingSeconds,
} from './material'

type Memory = NonNullable<ReturnType<typeof teacherMemory>>
type Grammar = ReturnType<typeof grammarProgress>
const order = [
  'priority',
  'correction',
  'recall',
  'review',
  'grammar',
  'retry',
  'support',
  'fresh',
  'practice',
  'familiar',
] as const
export type TeacherReason = (typeof order)[number]
type Candidate = {
  material: Material
  activity: Activity
  reason: TeacherReason
  rank: number
  seconds: number
}

function schedule(days: PracticeDay[], day: string) {
  const keys = new Set(days.map(d => d.word_id))
  const progress = spellingProgress(
    Array.from(keys, wordId => ({ wordId })),
    days,
    day
  )
  return {
    active: new Set(progress.active.map(x => x.wordId)),
    due: new Set(progress.due.map(x => x.wordId)),
    today: new Set(days.filter(d => d.day === day).map(d => d.word_id)),
  }
}

function keys(row: Material) {
  return [row.q.wordId, ...row.options.flatMap(a => a.schedule ?? [])]
}

const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

// Interleave the mistake queue, upcoming Review, recent recognition candidates,
// new vocabulary and a daily rotating slice before reading memory by ID.
export function shortlist(
  r: TeacherRequest,
  pool: Material[],
  days: PracticeDay[],
  grammar?: Grammar
) {
  const pending = schedule(days, r.day)
  const day = calendarDay(r.day)
  const rows = pool
    .filter(
      x =>
        ((r.focus ?? 'mixed') !== 'mixed' ||
          !r.paused?.length ||
          x.options.some(a => !r.paused?.includes(a.skill))) &&
        !(x.reviewed && x.reviewed >= r.day) &&
        !keys(x).some(k => pending.today.has(k)) &&
        !x.present.some(id => grammar?.recent[id] === r.day) &&
        !x.options.some(
          a =>
            a.task.grammar &&
            grammar?.goals.get(a.task.grammar.edition)?.latest === r.day
        ) &&
        (r.focus !== 'fresh' || day - calendarDay(x.created) < 7) &&
        (r.focus !== 'grammar' || x.options.some(a => a.task.grammar)) &&
        (r.focus !== 'recall' || x.options.some(a => a.format === 'typed'))
    )
    .sort((a, b) => compare(a.q.wordId, b.q.wordId))
  const rotate = rows.length ? (day * 11) % rows.length : 0
  const queues = [
    rows.filter(
      x =>
        keys(x).some(k => pending.due.has(k)) ||
        x.options.some(
          a => a.task.grammar && grammar?.goals.get(a.task.grammar.edition)?.due
        )
    ),
    rows.filter(x => x.due).sort((a, b) => compare(a.due!, b.due!)),
    rows
      .filter(x => x.reviewed)
      .sort((a, b) => compare(b.reviewed!, a.reviewed!)),
    rows
      .filter(x => day - calendarDay(x.created) < 7)
      .sort((a, b) => compare(b.created, a.created)),
    [...rows.slice(rotate), ...rows.slice(0, rotate)],
  ]
  const sorted = new Set<Material>()
  for (let i = 0; i < rows.length; i++)
    for (const queue of queues) if (queue[i]) sorted.add(queue[i])
  return { rows: [...sorted], pending }
}

type Schedule = ReturnType<typeof schedule>

function reasonFor(
  x: Material,
  a: Activity,
  memory: Memory,
  r: TeacherRequest,
  pending: Schedule,
  grammar?: Grammar
): TeacherReason | undefined {
  const { skill, task, schedule: id } = a
  const g = task.grammar && grammar?.goals.get(task.grammar.edition)
  const state = memory.skills.find(s => s.skill === skill)!
  if (
    (r.focus === 'grammar' && !task.grammar) ||
    (r.focus === 'recall' && a.format !== 'typed')
  )
    return
  if (id && pending.active.has(id) && !pending.due.has(id)) return
  if (state.priority) return 'priority'
  if (task.bank?.mistake) return 'retry'
  if (id && pending.due.has(id)) return 'correction'
  if (g?.due && (r.focus !== 'mistakes' || g.failed)) return 'grammar'
  if (skill === 'spelling' && needsSpelling(memory)) return 'retry'
  if (!state.stale && (state.last === 'wrong' || state.last === 'typo'))
    return 'retry'
  if (r.focus === 'mistakes') return
  if (memory.suggestRecall && skill === 'recall') return 'recall'
  if (
    !state.stale &&
    (state.last === 'assisted' || state.last === 'choice') &&
    a.format !== 'choice'
  )
    return 'support'
  if (x.due) return 'review'
  if (calendarDay(r.day) - calendarDay(x.created) < 7) return 'fresh'
  return state.independentDays ? 'familiar' : 'practice'
}

// A typo during recall calls for spelling practice. Resolve that request
// after a later independent success and never reclassify it as a forgotten meaning.
function needsSpelling(memory: Memory) {
  const recall = memory.skills.find(s => s.skill === 'recall')!
  const latest = memory.rows
    .filter(
      v =>
        (v.skill === 'recall' || v.skill === 'spelling') &&
        ['typo', 'wrong', 'right'].includes(v.verdict)
    )
    .at(-1)
  return (
    !recall.stale && latest?.skill === 'recall' && latest.verdict === 'typo'
  )
}

async function rank(
  r: TeacherRequest,
  material: Material,
  memory: Memory,
  pending: Schedule,
  journal: TeacherJournal,
  grammar?: Grammar
) {
  if (memory.seenToday) return []
  const result: Candidate[] = []
  const spelling = memory.skills.find(s => s.skill === 'spelling')!
  const typo = needsSpelling(memory)
  for (const a of material.options) {
    // Mixed lessons may finish with one sentence about a previously
    // reviewed card. Preserve the Review queue and recall diagnostics.
    if (
      a.writing &&
      (r.focus ?? 'mixed') === 'mixed' &&
      (!material.reviewed ||
        material.due ||
        memory.suggestRecall ||
        pending.active.has(material.q.wordId))
    )
      continue
    const spellingDue =
      a.format === 'typed' &&
      (pending.active.has(material.q.wordId) ||
        (!spelling.stale &&
          (spelling.priority ||
            spelling.last === 'wrong' ||
            spelling.last === 'typo')) ||
        typo)
    const activity: Activity = spellingDue ? { ...a, skill: 'spelling' } : a
    if ((r.focus ?? 'mixed') === 'mixed' && r.paused?.includes(activity.skill))
      continue
    const reason = reasonFor(material, activity, memory, r, pending, grammar)
    if (!reason) continue
    const { task, format, skill } = activity
    const goal = task.grammar && grammar?.goals.get(task.grammar.edition)
    let weight = a.alternate ? 2 : 0
    if (goal && goal.phase === task.grammar?.phase) weight += 4
    if (format !== 'typed') {
      const previous = memory.rows
        .filter(v => v.skill === skill && v.verdict !== 'neutral')
        .at(-1)
      if (
        previous &&
        (await journal.context(material.q, format, activityCue(activity))) ===
          previous.context
      )
        weight += 5
    }
    if (task.grammar && !goal?.due) weight++
    if (task.bank) weight -= 2
    if (skill === 'preposition') weight -= 2
    if (skill === 'article') weight += 2
    // Do not crowd out full recall of a due expression with a new gap.
    if (
      format === 'gap' &&
      skill === 'usage' &&
      !task.grammar &&
      material.q.answer.includes(' ')
    )
      weight++
    if (r.support === 'more' && format === 'choice') weight -= 6
    const seconds = activity.writing
      ? writingSeconds[activity.writing]
      : format === 'choice'
        ? 25
        : task.answers[0].length > 1
          ? 60
          : format === 'typed'
            ? 40 + Math.min(30, 10 * (task.answers[0][0].split(' ').length - 1))
            : 35
    result.push({
      material,
      activity,
      reason,
      seconds,
      rank: order.indexOf(reason) * 20 + weight,
    })
  }
  return result
}

// Include even optional choices and post-answer feedback. A future step
// cannot depend on which hints were actually opened on the previous one.
function exposed(a: Activity) {
  const t = a.task
  if (a.writing) {
    const entry = published.find(e => e.edition === t.grammar?.edition)
    if (entry)
      return [
        entry.pin.lemma,
        entry.rule.ru,
        entry.rule.en,
        ...entry.tasks
          .slice(0, 2)
          .flatMap(q => [q.prompt, ...q.answers.flat()]),
      ].flatMap(tokens)
  }
  return [
    t.prompt,
    t.cue,
    t.why,
    ...(t.choices ?? []),
    ...t.answers.flat(),
  ].flatMap(tokens)
}
function leaks(a: Activity, shown: Set<string>) {
  const front = new Set(tokens(a.task.cue + ' ' + a.task.prompt))
  return a.task.answers.flat().some(answer => {
    const key = tokens(answer.replace(/^(de|het) /iu, ''))
    return (
      !key.length ||
      key.some(
        t =>
          front.has(t) ||
          shown.has(t) ||
          (t.length >= 4 && [...front, ...shown].some(word => word.includes(t)))
      )
    )
  })
}

export async function rankWindow(
  r: TeacherRequest,
  rows: Material[],
  memories: Memory[],
  pending: Schedule,
  journal: TeacherJournal,
  grammar?: Grammar
) {
  const byId = new Map(memories.map(m => [m.word, m]))
  const candidates: Candidate[] = []
  for (const row of rows) {
    const memory = byId.get(row.q.wordId)
    if (memory)
      candidates.push(
        ...(await rank(r, row, memory, pending, journal, grammar))
      )
  }
  return candidates
}

export function select(
  r: TeacherRequest,
  rows: Material[],
  ranked: Candidate[],
  visits: string[],
  days: PracticeDay[],
  grammar?: Grammar
) {
  const candidates = ranked.slice()
  candidates.sort(
    (a, b) =>
      a.rank - b.rank ||
      compare(a.material.due ?? '~', b.material.due ?? '~') ||
      compare(b.material.created, a.material.created) ||
      compare(a.material.q.wordId, b.material.q.wordId)
  )
  // Start without showing options where possible, then mix in a recent
  // addition even when a large Review backlog would otherwise crowd it out.
  if (r.focus === undefined || r.focus === 'mixed') {
    const fresh = candidates.findIndex(c => c.material.created === r.day)
    if (fresh > 2) candidates.splice(2, 0, ...candidates.splice(fresh, 1))
  }
  const first = candidates.findIndex(
    c => c.activity.format !== 'choice' && !leaks(c.activity, new Set())
  )
  if (first > 0 && r.support !== 'more')
    candidates.unshift(...candidates.splice(first, 1))
  const recent = [
    ...rows.map(x => x.reviewed),
    ...days.map(d => d.day),
    ...Object.values(grammar?.recent ?? {}),
    ...visits,
    ...Array.from(grammar?.goals.values() ?? [], g => g?.latest),
  ]
    .filter((d): d is string => !!d && d <= r.day)
    .sort()
    .at(-1)
  const gentle = !!recent && calendarDay(r.day) - calendarDay(recent) >= 7
  const budget = r.minutes * (gentle ? 39 : 60)
  const picked: Candidate[] = []
  const mixed = (r.focus ?? 'mixed') === 'mixed'
  const urgent = new Set(
    candidates
      .filter(c =>
        ['priority', 'correction', 'retry', 'grammar'].includes(c.reason)
      )
      .map(c => c.material)
  )
  const finish =
    mixed && !gentle
      ? candidates.find(c => c.activity.writing && !urgent.has(c.material))
      : undefined
  const shown = new Set<string>()
  const used = new Set<string>()
  let seconds = 30
  const available = mixed
    ? candidates.filter(c => !c.activity.writing)
    : candidates
  const reserve =
    finish &&
    available.some(
      c =>
        c.material !== finish.material &&
        c.seconds + seconds + finish.seconds <= budget
    )
      ? finish
      : undefined
  // Put the optional production task last so its sample cannot give away a
  // later recall answer. A selected task still has to fit the time budget.
  for (const c of [...available, ...(reserve ? [reserve] : [])]) {
    const key = head(c.material.q)
    const goal = c.activity.schedule
    if (
      (reserve &&
        c !== reserve &&
        (key === head(reserve.material.q) ||
          seconds + c.seconds + reserve.seconds > budget)) ||
      used.has(key) ||
      (goal && used.has(goal)) ||
      seconds + c.seconds > budget ||
      (c.activity.writing
        ? tokens(key).some(t => shown.has(t))
        : leaks(c.activity, shown))
    )
      continue
    picked.push(c)
    seconds += c.seconds
    used.add(key)
    if (goal) used.add(goal)
    for (const word of exposed(c.activity)) shown.add(word)
  }
  return { picked, seconds, gentle, budget }
}
