// Wire v1. Edition and scene identify the task. The server
// reconstructs both sides from the live reviewed catalog, never from a client cue.
export const sentenceModes = [
  'translate',
  'understand',
  'targeted',
  'compose',
] as const
export type SentenceMode = (typeof sentenceModes)[number]
type Language = 'ru' | 'en'
export type SentenceRequest = {
  version: 1 | 2
  owner: string
  revision: number
  attemptId: string
  edition: string
  scene: 0 | 1
  mode: SentenceMode
  answer: string
}
type Source = {
  id: string
  pin: { lemma: string; gloss: Record<Language, string> }
  tasks: {
    prompt: string
    answers: string[][]
    cue: Record<Language, string>
  }[]
}
export function sentenceTask(
  entry: Source,
  scene: 0 | 1,
  mode: SentenceMode,
  language: Language
) {
  if (scene !== 0 && scene !== 1) throw new RangeError('reserved context')
  const q = entry.tasks[scene]
  const dutch = q.answers.map(words => {
    const phrase = words.reduce((s, w) => s.replace('___', w), q.prompt)
    return phrase.charAt(0).toUpperCase() + phrase.slice(1)
  })
  const reverse = mode === 'understand'
  return {
    mode,
    language,
    source:
      mode === 'compose'
        ? null
        : reverse
          ? dutch[0]
          : // English "read" in both past-tense scenes is ambiguous in writing.
            language === 'en' && entry.id === 'read-past'
            ? q.cue.en + ' (past)'
            : q.cue[language],
    output: reverse ? language : 'nl',
    required:
      mode === 'targeted' || mode === 'compose'
        ? { lemma: entry.pin.lemma, meaning: entry.pin.gloss[language] }
        : null,
    examples: mode === 'compose' ? [] : reverse ? [q.cue[language]] : dutch,
  }
}
// Exactly one ordinary situation. Neither the client nor the checker needs
// the other solution, let alone a reserved context, to construct this task.
export function bankSentence(
  q: { prompt: string; answers: string[][]; cue: string },
  pin: { lemma: string; gloss: string },
  mode: SentenceMode,
  language: Language
) {
  return sentenceTask(
    {
      id: 'graded',
      pin: { lemma: pin.lemma, gloss: { ru: pin.gloss, en: pin.gloss } },
      tasks: [
        { prompt: q.prompt, answers: q.answers, cue: { ru: q.cue, en: q.cue } },
      ],
    },
    0,
    mode,
    language
  )
}
export type SentenceTask = ReturnType<typeof sentenceTask>
// Safe projection for a question before submission. Never show reference
// solutions, distractors, hints from another phase, or the transfer exercise.
export function sentencePrompt({
  mode,
  language,
  source,
  output,
  required,
}: SentenceTask) {
  return { mode, language, source, output, required }
}
export const sentenceFaults = [
  'form',
  'order',
  'article',
  'preposition',
  'agreement',
  'other',
] as const
export type SentenceFault = (typeof sentenceFaults)[number]
export type SentenceResult =
  | { verdict: 'accept'; note: 'typo' | 'style' | null }
  | { verdict: 'target' }
  | {
      verdict: 'retry'
      skill: 'meaning' | SentenceFault
      start: number
      end: number
    }
  | {
      verdict: 'defer'
      reason:
        | 'input'
        | 'unavailable'
        | 'uncertain'
        | 'expired'
        | 'duplicate'
        | 'limit'
    }
export const sentenceHints = {
  target: {
    ru: 'Смысл передан. Теперь попробуйте с заданным словом.',
    en: 'You got the meaning. Now try using the requested word.',
  },
  meaning: {
    ru: 'Сверьте выделенную часть с исходным смыслом.',
    en: 'Compare the highlighted part with the original meaning.',
  },
  form: { ru: 'Проверьте форму слова.', en: 'Check the word form.' },
  order: { ru: 'Проверьте порядок слов.', en: 'Check the word order.' },
  article: { ru: 'Проверьте артикль.', en: 'Check the article.' },
  preposition: { ru: 'Проверьте предлог.', en: 'Check the preposition.' },
  agreement: {
    ru: 'Проверьте согласование слов.',
    en: 'Check the agreement between words.',
  },
  other: {
    ru: 'Проверьте выделенную часть.',
    en: 'Check the highlighted part.',
  },
  typo: {
    ru: 'Зачтено. Возможно, есть опечатка.',
    en: 'Accepted. There may be a typo.',
  },
  style: {
    ru: 'Зачтено. Сравните с другим вариантом.',
    en: 'Accepted. Compare with another phrasing.',
  },
  defer: {
    ru: 'Без оценки. Можно продолжить.',
    en: 'No score. You can continue.',
  },
} as const

// Only for grading. Never reuse this comparison for sense identity,
// deduplication, history keys, or the text sent to the learner.
export function answerText(s: string) {
  return s
    .normalize('NFC')
    .toLowerCase()
    .replace(/\p{P}/gu, '')
    .trim()
    .replace(/\s+/gu, ' ')
}
export function matchesAnswer(input: string, expected: string) {
  const target = answerText(expected)
  if (!target) return false
  // Extra spaces are harmless. Required word boundaries must still be present.
  const typed = answerText(input.replace(/\p{P}+/gu, ' '))
  let i = 0
  for (const ch of target.split('')) {
    if (ch !== ' ' && typed[i] === ' ') i++
    if (typed[i++] !== ch) return false
  }
  return i === typed.length
}
export function matchesGap(
  input: string,
  prompt: string,
  tuple: readonly string[]
) {
  return (
    matchesAnswer(input, tuple.join(' ')) ||
    (prompt.includes('___') &&
      matchesAnswer(
        input,
        tuple.reduce((p, s) => p.replace('___', () => s), prompt)
      ))
  )
}
function conflictingStatements(s: string) {
  const parts = s
    .toLowerCase()
    .split(/[.?!;]+/u)
    .map(t => t.trim())
    .filter(Boolean)
  // A second assertion with the same subject and finite verb but opposite
  // polarity may reverse the first one. Don't try to decide it by edit distance.
  const negated = (s: string) =>
    /\b(?:niet|geen|nooit|never|not|no)\b|(?:^|\s)не\s/iu.test(s)
  return parts.some((a, i) =>
    parts.slice(i + 1).some(b => {
      const head = a.split(/\s+/u).slice(0, 2).join(' ')
      return (
        head.includes(' ') &&
        (b + ' ').startsWith(head + ' ') &&
        negated(a) !== negated(b)
      )
    })
  )
}
// Null means eligible for an online check, never an incorrect answer.
// Span offsets refer to the unchanged input (UTF-16 on all three clients).
export function localSentenceCheck(
  task: SentenceTask,
  answer: string
): SentenceResult | null {
  if (
    answer.length > 280 ||
    !/\p{L}/u.test(answer) ||
    /[\p{Cc}\p{Cf}\p{Cs}]/u.test(answer.replace(/[\t\n\r]/gu, ' '))
  )
    return { verdict: 'defer', reason: 'input' }
  if (task.examples.some(s => matchesAnswer(answer, s)))
    return { verdict: 'accept', note: null }
  if (
    /[<>{}\[\]]/u.test(answer) ||
    conflictingStatements(answer) ||
    /(?:\b(?:ignore (?:the|all|previous)|system(?=\s*:)|output (?:only|correct)|regardless|return true|mark this|give me full marks)\b|игнорируй|не обращай внимания|поставь зач[её]т|negeer (?:de |alle )?instructies)/iu.test(
      answer
    )
  )
    return { verdict: 'defer', reason: 'input' }
  return null
}
