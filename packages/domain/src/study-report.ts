import { grammarSkillLabels, type GrammarSkill } from './grammar/evidence'
import { formatTime, type StudySummary, type DailyTarget } from './daily-goal'
type SkillRow = {
  skill: GrammarSkill
  tries: number
  right_first: number
  total: number
}
type GrammarTotals = {
  total: number
  tries: number
  first: number
  help: number
  corrected: number
  weekly: number
  transfer: number
  skills: SkillRow[]
}
export type GrammarReport = Record<7 | 30, GrammarTotals>
export function readGrammarReport(report?: GrammarReport) {
  if (!report) return
  for (const n of [7, 30] as const) {
    const g = report[n]
    if (
      !g ||
      ![
        g.total,
        g.tries,
        g.first,
        g.help,
        g.corrected,
        g.weekly,
        g.transfer,
      ].every(v => Number.isSafeInteger(v) && v >= 0 && v <= g.total) ||
      g.first > g.tries ||
      g.transfer > g.weekly ||
      !Array.isArray(g.skills) ||
      g.skills.some(
        s =>
          !Object.hasOwn(grammarSkillLabels, s.skill) ||
          ![s.total, s.tries, s.right_first].every(
            v => Number.isSafeInteger(v) && v >= 0 && v <= g.total
          ) ||
          s.tries > s.total ||
          s.right_first > s.tries
      )
    )
      throw Error('Invalid grammar summary')
  }
  return report
}
export function studyReport(
  history: {
    target: DailyTarget
    grammar?: GrammarReport
    study?: StudySummary
    incomplete: boolean
    local: boolean
  },
  size: 7 | 30,
  days: string[]
) {
  const { study, incomplete, local } = history
  const g = history.grammar?.[size]
  const ratio = (n: number, d: number) =>
    d ? n + ' / ' + d + ' · ' + Math.round((n * 100) / d) + '%' : '—'
  const active = days.reduce((a, d) => a + (study?.time[d] ?? 0), 0)
  const currentGoal = study?.minutes
    ? study.minutes + ' active min'
    : history.target + ' cards'
  const details =
    g && !local && !incomplete
      ? g.skills
          .filter(s => s.tries >= 2)
          .map(
            s =>
              grammarSkillLabels[s.skill][1] +
              ' · ' +
              ratio(s.right_first, s.tries)
          )
      : []
  const stats =
    study && !local
      ? [{ label: 'Active study time', value: formatTime(active) }]
      : []
  if (g && !local && g.total) {
    stats.push(
      { label: 'Correct on first try', value: ratio(g.first, g.tries) },
      { label: 'Self-corrected', value: ratio(g.corrected, g.total) },
      { label: 'Used help or revealed', value: ratio(g.help, g.total) },
      { label: 'New context after a week', value: ratio(g.transfer, g.weekly) }
    )
  }
  const note =
    !g || local
      ? 'Connect to sync study time and Grammar.'
      : !g.total
        ? 'Try a Grammar lesson to see first attempts here.'
        : g.total +
          ' Grammar tasks. First tries and weekly checks count typed answers without help. Corrections and help use all tasks.'
  return { stats, details, note, currentGoal }
}
