import type { LearningScope } from '../learning-scope'
import type { MiniTask } from '../mini-lesson'
import type { GrammarEntry } from './types'

export const formats = {
  mix: ['Подобрать задания', 'Automatic'],
  gap: ['Заполнить пропуски', 'Fill the gaps'],
  verb: ['Спряжение', 'Conjugate'],
  order: ['Собрать фразу', 'Build a sentence'],
  meaning: ['Различить по смыслу', 'Choose by meaning'],
  repair: ['Исправить ошибку', 'Fix a mistake'],
}
export type GrammarFormat = keyof typeof formats

// Reviewed against the two teaching contexts only. A changed sentence does
// not inherit an old segmentation. With no inversion, require the given start.
const tiles: Record<string, string> = {
  'ik ben thuis': 'ik|ben|thuis',
  'jij bent blij': 'jij|bent|blij',
  'jij hebt een hond': 'jij|hebt|een hond',
  'zij heeft de sleutel': 'zij|heeft|de sleutel',
  'jij werkt in een hotel': 'jij|werkt|in een hotel',
  'ik zie de kat': 'ik|zie|de kat',
  'mijn zus voert de kat': 'mijn zus|voert|de kat',
  'ik lees het boek': 'ik|lees|het boek',
  'zij koopt het boek': 'zij|koopt|het boek',
  'ik schrijf een brief': 'ik|schrijf|een brief',
  'ik schrijf mijn naam': 'ik|schrijf|mijn naam',
  'ik luister naar een concert': 'ik|luister|naar|een concert',
  'zij luistert naar een interview': 'zij|luistert|naar|een interview',
  'ik ken mijn buurman': 'ik|ken|mijn buurman',
  'hij kent de arts': 'hij|kent|de arts',
  'ik bel mijn moeder op': 'ik|bel|mijn moeder|op',
  'hij belt de dokter op': 'hij|belt|de dokter|op',
  'ik voel me ziek': 'ik|voel|me|ziek',
  'jij voelt je moe': 'jij|voelt|je|moe',
  'ik kan zwemmen': 'ik|kan|zwemmen',
  'ik las de brief': 'ik|las|de brief',
  'wij lazen een verhaal': 'wij|lazen|een verhaal',
  'ik heb een uur gefietst': 'ik|heb|een uur|gefietst',
  'ik ben naar school gefietst': 'ik|ben|naar school|gefietst',
  'ik kom vaak omdat jij hier woont': 'ik kom vaak|omdat|jij|hier|woont',
  'ik ken de school omdat ik dichtbij woon':
    'ik ken de school|omdat|ik|dichtbij|woon',
  'meestal werk jij thuis': 'meestal|werk|jij|thuis',
  'in utrecht werkt mijn zus': 'in Utrecht|werkt|mijn zus',
  'ik zal morgen thuis werken': 'ik|zal|morgen|thuis|werken',
  'hij zal morgen alleen werken': 'hij|zal|morgen alleen|werken',
  'het verslag wordt nu geschreven': 'het verslag|wordt|nu|geschreven',
  'de brieven worden met de hand geschreven':
    'de brieven|worden|met de hand|geschreven',
  'ik had het bericht al geschreven': 'ik|had|het bericht al|geschreven',
  'wij hadden samen een lied geschreven':
    'wij|hadden|samen een lied|geschreven',
  'ik zou je graag helpen': 'ik|zou|je|graag|helpen',
  'wij zouden de kinderen graag helpen': 'wij|zouden|de kinderen graag|helpen',
}
// Only explicitly reviewed permutations. Never invert jij by moving a
// finite verb unchanged when the ending would also have to change.
const alternatives: Record<string, string[]> = {
  'meestal werk jij thuis': ['thuis werk jij meestal'],
  'in utrecht werkt mijn zus': ['mijn zus werkt in Utrecht'],
  'ik ben naar school gefietst': ['naar school ben ik gefietst'],
  'ik heb een uur gefietst': ['een uur heb ik gefietst'],
  'ik zal morgen thuis werken': [
    'morgen zal ik thuis werken',
    'thuis zal ik morgen werken',
  ],
}
const corrections: Record<string, string[]> = {
  be: ['bent', 'ben'],
  possession: ['heeft', 'hebt'],
  agreement: ['werk', 'werkt'],
  article: ['de', 'de'],
  'cat-article': ['het', 'het'],
  listen: ['op', 'op'],
  familiar: ['weet', 'weet'],
  ending: ['kleine', 'klein'],
  fronting: ['werkt', 'werk'],
  ask: ['leest', 'lees'],
  ability: ['kunt', 'kun'],
  feeling: ['je', 'me'],
  'read-past': ['lazen', 'las'],
  reason: ['woon', 'woont'],
  children: ['kinden', 'kinds'],
  spelling: ['schrijv', 'schrijv'],
}
const verbTopics = [
  'present',
  'inversion',
  'question',
  'modal',
  'separable',
  'subordinate',
  'past',
  'perfect',
  'pluperfect',
  'future',
  'conditional',
  'passive',
]
const cap = (s: string) => s[0].toUpperCase() + s.slice(1)
export function fullLine(q: MiniTask) {
  return cap(q.answers[0].reduce((s, w) => s.replace('___', w), q.prompt))
}
function sequence(q: MiniTask, p: LearningScope): MiniTask | undefined {
  const line = fullLine(q).slice(0, -1).toLowerCase()
  const blocks = tiles[line]?.split('|')
  if (!blocks || blocks.join(' ').toLowerCase() !== line) return
  const others = p.topics.inversion === 2 ? alternatives[line] : undefined
  const ru = p.language === 'ru'
  const instruction = others
    ? ru
      ? 'Соберите фразу. Возможны разные начала.'
      : 'Build the sentence. More than one start is possible.'
    : ru
      ? 'Соберите фразу. Начните с «' + cap(blocks[0]) + '».'
      : 'Build the sentence. Start with “' + cap(blocks[0]) + '”.'
  return {
    ...q,
    kind: 'phrase',
    prompt: '___.',
    instruction,
    choices: undefined,
    answers: [blocks.join(' '), ...(others ?? [])].map(v => [v]),
    blocks: blocks.reverse(),
  }
}
export function adapt(
  e: GrammarEntry,
  q: MiniTask,
  format: Exclude<GrammarFormat, 'mix'>,
  p: LearningScope
): MiniTask | undefined {
  const ru = p.language === 'ru'
  const second = q.grammar?.phase === 'independent'
  if (format === 'gap') return q
  if (format === 'order') return sequence(q, p)
  if (format === 'verb') {
    if (!verbTopics.includes(e.target) || e.id === 'familiar') return
    return { ...q, kind: q.kind === 'pair' ? 'pair' : 'verb' }
  }
  if (format === 'repair') {
    const wrong = corrections[e.id]?.[Number(second)]
    if (
      p.topics[e.target] !== 2 ||
      !wrong ||
      q.answers.some(a => a[0] === wrong) ||
      p.topics.spelling !== 2
    )
      return
    return {
      ...q,
      choices: undefined,
      incorrect: q.prompt.startsWith('___') ? cap(wrong) : wrong,
      instruction:
        (ru ? 'Замените слово в скобках. ' : 'Replace the word in brackets. ') +
        q.instruction,
    }
  }
  if (e.id === 'motion') {
    const direction = second
    return {
      ...q,
      kind: 'verb',
      prompt: q.prompt.replace(' ___.', ' gefietst.'),
      answers: [[direction ? 'ben' : 'heb']],
      choices: direction ? ['heb', 'ben'] : ['ben', 'heb'],
      instruction: ru
        ? 'Выберите вспомогательный глагол по смыслу поездки.'
        : 'Choose the auxiliary that matches the trip.',
    }
  }
  if (e.id === 'familiar')
    return { ...q, choices: second ? ['weet', 'kent'] : ['ken', 'weet'] }
  if (e.id === 'absence')
    return { ...q, choices: second ? ['geen', 'niet'] : ['niet', 'geen'] }
  if (e.id === 'ending')
    return { ...q, choices: second ? ['kleine', 'klein'] : ['klein', 'kleine'] }
}
