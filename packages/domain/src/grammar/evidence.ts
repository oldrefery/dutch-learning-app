import type { MiniTask } from '../mini-lesson'
import type { SentenceMode, SentenceResult } from '../sentence-check'
import type { PracticeSpan } from './activity'
import { published } from './release'
import type { GrammarEntry } from './types'

export const grammarSkillLabels = {
  form: ['Форма слова', 'Word form'],
  meaning: ['Значение', 'Meaning'],
  spelling: ['Написание', 'Spelling'],
  article: ['Артикли', 'Articles'],
  preposition: ['Управление', 'Prepositions'],
  order: ['Порядок слов', 'Word order'],
  free: ['Своё предложение', 'Free production'],
}
export type GrammarSkill = keyof typeof grammarSkillLabels
export type Evidence = {
  skill: GrammarSkill
  channel: 'choice' | 'gap' | 'repair' | 'blocks' | 'writing'
  diagnostic?: boolean
  spans?: PracticeSpan[]
}
export function primarySkill(e: GrammarEntry): GrammarSkill {
  if (e.id === 'familiar') return 'meaning'
  switch (e.target) {
    case 'prepositions':
      return 'preposition'
    case 'articles':
      return 'article'
    case 'spelling':
      return 'spelling'
    case 'inversion':
    case 'subordinate':
    case 'question':
      return 'order'
    default:
      return 'form'
  }
}
export function gapEvidence(q: MiniTask): Evidence {
  const e = published.find(x => x.edition === q.grammar?.edition)
  return {
    skill: q.blocks ? 'order' : e ? primarySkill(e) : 'form',
    channel: q.blocks
      ? 'blocks'
      : q.choices
        ? 'choice'
        : q.incorrect
          ? 'repair'
          : 'gap',
    ...(q.diagnostic ? { diagnostic: true } : {}),
  }
}
export function writingEvidence(
  mode: SentenceMode,
  feedback?: SentenceResult
): Evidence {
  let skill: GrammarSkill = mode === 'understand' ? 'meaning' : 'free'
  if (feedback?.verdict === 'retry') {
    const fault = feedback.skill
    if (fault !== 'other') skill = fault === 'agreement' ? 'form' : fault
  }
  return { channel: 'writing', skill }
}
