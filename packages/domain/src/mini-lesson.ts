import { spellingHelp } from './practice-copy'
import { matchesAnswer } from './sentence-check'
import type { LearningScope, Topic } from './learning-scope'
import { permits, scopeArticles, scopeSpelling } from './scope-material'
import { presentBank } from './present-bank'
import { eligiblePresentItem, presentMaterial } from './present-practice'
import { buildVocabularyPracticeQuestions } from './vocabulary-practice'
import { prepareSpellingMaterial, type SpellingWord } from './spelling-practice'

import { grammarLesson } from './grammar/bank'
import type { GrammarWord } from './grammar/word'
import type { GrammarStamp } from './grammar/types'
export type MiniTask = {
  grammar?: GrammarStamp
  bank?: {
    goal: string
    entry_id: string
    revision_id: string
    scene: string
    target: import('./learning-scope').Knowledge
    mistake: boolean
    writing: boolean
    lemma: string
    gloss: string
    pin: import('./grammar/catalog-selection').BankPin
  }
  equivalents?: string[]
  diagnostic?: boolean
  scaffold?: boolean
  blocks?: string[]
  incorrect?: string
  kind: 'article' | 'prep' | 'word' | 'verb' | 'pair' | 'phrase'
  cue: string
  prompt: string
  instruction: string
  answers: string[][]
  why: string
  example?: string
  choices?: readonly string[]
}
const normalize = (s: string) =>
  s
    .normalize('NFC')
    .replace(/[’‘]/gu, "'")
    .trim()
    .replace(/\s+/gu, ' ')
    .toLowerCase()

// These are reviewed first-person forms in the *learn* lines only.
const forms: Record<string, string[]> = {
  wait: ['wacht'],
  like: ['hou', 'houd'],
  think: ['denk'],
  listen: ['luister'],
}
const phrases: [string, string, string, Topic[]][] = [
  [
    'het zwarte schaap',
    'белая ворона|паршивая овца',
    'the black sheep|black sheep',
    ['articles', 'adjective'],
  ],
  ['tot ziens', 'до свидания|до встречи', 'goodbye|see you', ['prepositions']],
  ['dank je wel', 'спасибо|большое спасибо', 'thank you|thanks', []],
  ['een kop koffie', 'чашка кофе', 'a cup of coffee', ['articles']],
  ['op tijd', 'вовремя', 'on time', ['prepositions']],
  ['veel succes', 'удачи|успехов', 'good luck', []],
  [
    'graag gedaan',
    'пожалуйста|не за что',
    'you are welcome|you’re welcome',
    [],
  ],
  [
    'zich ontfermen over',
    'сжалиться над|взять под опеку',
    'to take pity on|to take care of',
    ['reflexive', 'prepositions'],
  ],
]
function reviewedPhrase(p: LearningScope, answer: string, cue: string) {
  return phrases.some(
    ([nl, ru, en, needs]) =>
      normalize(answer) === nl &&
      normalize(p.language === 'ru' ? ru : en)
        .split('|')
        .includes(normalize(cue)) &&
      permits(p, 'spelling', needs)
  )
}

export function miniDeck(
  p: LearningScope,
  w: GrammarWord,
  active: readonly string[] = []
): MiniTask[] {
  const original = cardDeck(p, w).map(q => {
    const target =
      q.kind === 'verb'
        ? 'present'
        : q.kind === 'prep'
          ? 'prepositions'
          : 'spelling'
    return !q.choices && (p.topics[target] === 1 || p.topics.spelling === 1)
      ? { ...q, scaffold: true }
      : q
  })
  if (!active.length) return original
  const grammar = grammarLesson(p, w, active)
  if (!grammar.length) return original
  const remaining = original.filter(
    q =>
      !grammar.some(
        g =>
          g.prompt === q.prompt ||
          (q.kind === 'article' && g.kind === 'article')
      )
  )
  return [...grammar, ...remaining].slice(0, 4)
}

function cardDeck(p: LearningScope, w: SpellingWord): MiniTask[] {
  const ru = p.language === 'ru'
  const t = (r: string, e: string) => (ru ? r : e)
  const deck: MiniTask[] = []
  const ids =
    w.is_reflexive || w.is_separable
      ? []
      : presentMaterial([{ ...w, examples: null }]).owned
  const pair = t('По одному слову в каждый пропуск', 'One word in each gap')
  const word = t('Впишите слово из карточки', 'Enter the word from the card')
  const verb = t('Форма для ik', 'Form for ik')
  const item = presentBank.find(
    i =>
      ids.includes(i.id) &&
      (!w.preposition ||
        i.kind !== 'prep' ||
        normalize(w.preposition) === i.answer)
  )
  const article =
    w.is_expression || w.preposition
      ? undefined
      : scopeArticles(buildVocabularyPracticeQuestions([w], 'articles'), p)[0]
  if (article)
    deck.push({
      kind: 'article',
      cue: '',
      instruction: t('Выберите артикль', 'Choose the article'),
      prompt: article.prompt,
      answers: [[article.answer]],
      choices: article.options,
      why: t(
        'Запоминайте артикль вместе со словом.',
        'Learn the noun and its article together.'
      ),
    })
  if (
    item &&
    eligiblePresentItem(p, item, 'learn') &&
    (!w.preposition || item.kind === 'prep')
  ) {
    const [prompt, r, e] = item.learn
    const cue = ru ? r : e
    const why = item.why[ru ? 0 : 1]
    const base = { cue, prompt, why, answers: [[item.answer]] }
    if (item.kind === 'prep') {
      const verbs = forms[item.id]
      const text = verbs
        ? prompt.replace(verbs[0] + ' ___', '___ ' + item.answer)
        : ''
      deck.push({
        ...base,
        kind: 'prep',
        choices: item.options,
        instruction: t('Выберите предлог', 'Choose the preposition'),
      })
      if (verbs && permits(p, 'present', ['prepositions', 'spelling'])) {
        const example = eligiblePresentItem(p, item, 'repeat')
          ? item.repeat[0].replace('___', item.answer)
          : undefined
        deck.push({
          ...base,
          kind: 'verb',
          prompt: text,
          answers: verbs.map(v => [v]),
          instruction: verb + ' · ' + item.head,
          why:
            t('В настоящем времени', 'In the present tense') +
            ' · ik ' +
            verbs.join(' / ik '),
          example,
        })
        if (
          permits(p, 'spelling', ['present', 'prepositions'], 'independent')
        ) {
          const answers = verbs.map(v => [v, item.answer])
          const gaps = prompt.replace(verbs[0] + ' ___', '___ ___')
          deck.push(
            {
              ...base,
              kind: 'pair',
              prompt: gaps,
              instruction: t(
                'В первом пропуске — форма для ik, во втором — предлог',
                'Enter the ik form in the first gap and a preposition in the second'
              ),
              answers,
              example,
            },
            {
              ...base,
              kind: 'phrase',
              prompt: gaps.replace('___ ___', '___'),
              instruction: t(
                'Впишите два слова — форму для ik и предлог',
                'Enter two words — the ik form and preposition'
              ),
              answers: answers.map(a => [a.join(' ')]),
              example,
            }
          )
        }
      }
      if (verbs) return deck
    } else if (permits(p, 'spelling')) {
      deck.push({
        ...base,
        kind: item.kind,
        instruction: item.kind === 'word' ? word : verb + ' · ' + item.head,
      })
    }
  }
  // Literal recall only. Never infer grammar from a saved example or show
  // a translation in the wrong language. The open profile may use personal phrases.
  const material = prepareSpellingMaterial([{ ...w, examples: null }])
  const q = material[0]
  if (!q || !permits(p, 'spelling')) return deck
  const single = scopeSpelling(material, p).length > 0
  // Guided phrases are approved for a specific meaning, not every gloss.
  const cue = single ? q.cues[p.language] : q.localized[p.language]
  if (
    !cue ||
    cue.includes('___') ||
    (!single && !reviewedPhrase(p, q.answer, cue))
  )
    return deck
  const parts = q.answer.split(' ')
  if (parts.length > 12 || q.answer.includes('___') || q.answer.length > 180)
    return deck
  const why = article
    ? t(
        'Вспомните слово вместе с артиклем.',
        'Include the article with the noun.'
      )
    : t(
        'Повторите написание именно этой карточки.',
        'Recall the exact wording of this card.'
      )
  if (parts.length > 1 && !article) {
    const lastIsPrep =
      q.withPreposition &&
      parts.at(-1)?.toLowerCase() === w.preposition?.trim().toLowerCase()
    deck.push({
      cue,
      kind: 'word',
      instruction: lastIsPrep
        ? t('Впишите предлог', 'Enter the preposition')
        : t(
            'Вспомните последнее слово из карточки',
            'Recall the last word on the card'
          ),
      prompt: parts.slice(0, -1).join(' ') + ' ___',
      answers: [[parts[parts.length - 1]]],
      why,
    })
    if (parts.length > 2 && p.topics.spelling === 2)
      deck.push({
        cue,
        kind: 'pair',
        instruction: lastIsPrep
          ? t(
              'В первом пропуске — слово, во втором — предлог',
              'Enter a word in the first gap and a preposition in the second'
            )
          : pair,
        prompt: ['___', ...parts.slice(1, -1), '___'].join(' '),
        answers: [[parts[0], parts[parts.length - 1]]],
        why,
      })
  }
  if (parts.length === 1 || p.topics.spelling === 2)
    deck.push({
      cue,
      kind: parts.length === 1 ? 'word' : 'phrase',
      instruction: parts.length === 1 ? word : spellingHelp(q, p.language),
      prompt: '___',
      answers: [[q.answer]],
      ...(q.equivalents && { equivalents: q.equivalents }),
      why,
    })
  return deck.slice(0, 4)
}

// Match a single permitted tuple, never the Cartesian product of slot variants.
export function acceptsWholeLine(q: MiniTask) {
  return (
    !q.blocks && !q.choices && q.prompt.includes('___') && q.prompt !== '___'
  )
}
export function gradeMini(q: MiniTask, inputs: string[]) {
  const complete =
    acceptsWholeLine(q) &&
    inputs.length === q.answers[0].length &&
    inputs.slice(1).every(v => !v.trim())
  const attempts = q.answers.map(a => {
    if (complete) {
      const line = a.reduce(
        (text, word) => text.replace('___', () => word),
        q.prompt
      )
      if (matchesAnswer(inputs[0], line)) return a.map(() => true)
    }
    return a.map((s, i) => matchesAnswer(inputs[i] ?? '', s))
  })
  return attempts.reduce((a, b) =>
    a.filter(Boolean).length >= b.filter(Boolean).length ? a : b
  )
}
