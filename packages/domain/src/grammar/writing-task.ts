import type { LearningScope } from '../learning-scope'
import { admitsSentence } from '../learning-scope'
import {
  sentenceTask,
  bankSentence,
  sentenceFaults,
  type SentenceResult,
} from '../sentence-check'
import type { MiniTask } from '../mini-lesson'
import { published } from './release'
import { writingFormat, type WorkshopChoice } from './workshop'

export type WritingProps = {
  owner: string
  revision: number
  scope: LearningScope
  deck: MiniTask[]
  choice: WorkshopChoice
  back: () => void
  recorder?: Pick<import('../mini-history').MiniHistory, 'record'>
  guard?: (
    action: () => void,
    before: (action: () => void) => Promise<void>
  ) => Promise<void>
}
export const unavailable = { verdict: 'defer', reason: 'unavailable' } as const
export function parseSentenceResult(
  value: unknown,
  answer: string
): SentenceResult {
  const r = value as SentenceResult
  if (r?.verdict === 'accept' && [null, 'style', 'typo'].includes(r.note))
    return { verdict: r.verdict, note: r.note }
  if (r?.verdict === 'target') return { verdict: 'target' }
  if (
    r?.verdict === 'retry' &&
    [...sentenceFaults, 'meaning'].includes(r.skill) &&
    Number.isInteger(r.start) &&
    Number.isInteger(r.end) &&
    r.start >= 0 &&
    r.start < r.end &&
    r.end <= answer.length &&
    r.end - r.start <= 96
  )
    return { verdict: 'retry', start: r.start, end: r.end, skill: r.skill }
  if (
    r?.verdict === 'defer' &&
    ['input', 'uncertain', 'expired', 'duplicate', 'limit'].includes(r.reason)
  )
    return { verdict: 'defer', reason: r.reason }
  return unavailable
}
export function writingTasks({ deck, choice, scope }: WritingProps) {
  const { format } = choice
  if (!writingFormat(format)) return []
  return deck.flatMap((q, i) => {
    const stamp = q.grammar
    if (!stamp || stamp.phase === 'transfer') return []
    const scene = stamp.phase === 'lesson' ? 0 : 1
    const mode =
      format === 'writing'
        ? (choice.offset + i) % 5 === 4
          ? 'understand'
          : 'translate'
        : format
    if (q.bank) {
      if (!q.bank.writing) return []
      const make = (m: typeof mode | 'translate') =>
        bankSentence(q, q.bank!, m, scope.language)
      return [
        {
          ...stamp,
          scene: scene as 0 | 1,
          task: make(mode),
          word: q.bank.lemma,
          gloss: q.bank.gloss,
          rule: q.why,
          sample: make('translate').examples,
          other: '',
          meaning: q.cue,
        },
      ]
    }
    const entry = published.find(e => e.edition === stamp.edition)
    if (!entry || !admitsSentence(scope, entry)) return []
    const make = (index: 0 | 1) =>
      sentenceTask(entry, index, 'translate', scope.language)
    return [
      {
        ...stamp,
        scene: scene as 0 | 1,
        task: sentenceTask(entry, scene, mode, scope.language),
        word: entry.pin.lemma,
        gloss: entry.pin.gloss[scope.language],
        rule: entry.rule[scope.language],
        sample: make(scene).examples,
        other: make(scene === 0 ? 1 : 0).examples[0],
        meaning: entry.tasks[scene].cue[scope.language],
      },
    ]
  })
}
