import type { PracticeLanguage } from './practice-copy'
import { answerMarks, type AnswerMark } from './answer-correction'
import { answerText, matchesAnswer } from './sentence-check'
import { scopeSpelling } from './scope-material'
import type { LearningScope } from './learning-scope'
import { additionalPreposition, formatDutchHeadword } from './dutch-headword'
import { CEFR_LEVELS, type CefrLevel } from './shared-dictionary'
import { DIFFICULT_EASINESS_FACTOR_THRESHOLD } from './review-insights'
import type { VocabularyPracticeWord } from './vocabulary-practice'

export interface SpellingWord extends VocabularyPracticeWord {
  repetition_count?: number | null
  last_reviewed_at?: string | null
  translations?: unknown
  easiness_factor?: number | null
  is_expression?: boolean | null
  is_reflexive?: boolean | null
  is_separable?: boolean | null
  cefr_level?: CefrLevel | null
  dictionary?: {
    cefr?: { level?: CefrLevel | null }
    reference?: { revision_id: string } | null
  }
  dictionary_content_state?: { reference: { revision_id: string } | null }
  dictionary_content_conflict?: boolean
}

export const spellingTopics = {
  all: 'All words',
  difficult: 'My difficult words',
  phrases: 'Expressions and fixed prepositions',
  reflexive: 'Reflexive verbs',
  separable: 'Separable verbs',
}
export type SpellingTopic = keyof typeof spellingTopics

export interface SpellingQuestion {
  revision?: string
  conflict?: boolean
  wordId: string
  prompt: string
  localized?: { ru: string; en: string }
  answer: string
  withPreposition?: boolean
  fixedPreposition?: string
  context: string | null
  contexts?: string[]
  reviewed?: string
  familiar?: boolean
  level: CefrLevel | null
  topics: SpellingTopic[]
}

// Keep case, accents, hyphens and word boundaries. Phone keyboards can change
// apostrophes, repeated spaces and the Unicode representation of an accent.
const clean = (text: string) =>
  text.normalize('NFC').trim().replace(/\s+/gu, ' ').replace(/[’‘]/gu, "'")

const key = (text: string) => clean(text).toLowerCase()

function translation(value: unknown, lemma: string) {
  if (!value || typeof value !== 'object') return ''
  const first = (values: unknown) =>
    Array.isArray(values)
      ? values
          .find(
            (v): v is string =>
              typeof v === 'string' &&
              !!v.trim() &&
              !(' ' + key(v) + ' ').includes(' ' + key(lemma) + ' ')
          )
          ?.trim()
      : undefined
  return [
    ...new Set(
      [
        'en' in value && first(value.en),
        'ru' in value && first(value.ru),
      ].filter(Boolean)
    ),
  ].join(' · ')
}

// Only blank an entire saved form. Never ask for an infinitive in a gap
// occupied by a conjugated form or by part of a compound.
function contextFor(examples: unknown, answer: string) {
  const contexts = new Set<string>()
  if (!Array.isArray(examples)) return []
  const needle = key(answer)
  const letter = /[\p{L}\p{M}\p{N}'-]/u
  for (const example of examples) {
    if (typeof example?.nl !== 'string') continue
    const text = clean(example.nl)
    const lower = text.toLowerCase()
    const start = lower.indexOf(needle)
    const end = start + needle.length
    if (
      start < 0 ||
      lower.length !== text.length ||
      start !== lower.lastIndexOf(needle)
    )
      continue
    if (letter.test(text[start - 1] ?? '') || letter.test(text[end] ?? ''))
      continue
    const before = text.slice(0, start)
    const after = text.slice(end)
    if (
      /\p{L}/u.test(before + after) &&
      !text.includes('…') &&
      !text.includes('___')
    )
      contexts.add(before + '…' + after)
    if (contexts.size === 6) break
  }
  return [...contexts]
}

function questionFor(word: SpellingWord): SpellingQuestion | null {
  const lemma = clean(word.dutch_lemma)
  const prompt = translation(word.translations, lemma)
  if (!lemma || !prompt) return null
  const isVerb = word.part_of_speech === 'verb'
  const headword = formatDutchHeadword(
    lemma,
    word.part_of_speech === 'noun' ? word.article : null
  )
  const prep = additionalPreposition(lemma, word.preposition)
  const answer = clean(prep ? headword + ' ' + prep : headword)
  const topics: SpellingTopic[] = ['all']
  if (
    typeof word.easiness_factor === 'number' &&
    word.easiness_factor <= DIFFICULT_EASINESS_FACTOR_THRESHOLD
  )
    topics.push('difficult')
  if (
    word.is_expression ||
    word.preposition ||
    word.part_of_speech === 'expression' ||
    (lemma.includes(' ') && !isVerb && word.part_of_speech !== 'noun')
  )
    topics.push('phrases')
  if (isVerb && (word.is_reflexive || /^zich /iu.test(lemma)))
    topics.push('reflexive')
  if (isVerb && word.is_separable) topics.push('separable')
  const contexts = contextFor(word.examples, answer)
  return {
    ...(contexts.length > 1 && { contexts }),
    ...(word.last_reviewed_at && { reviewed: word.last_reviewed_at }),
    ...((word.repetition_count ?? 0) > 0 && { familiar: true }),
    wordId: word.word_id,
    revision:
      word.dictionary?.reference?.revision_id ??
      word.dictionary_content_state?.reference?.revision_id,
    ...(word.dictionary_content_conflict && { conflict: true }),
    prompt,
    answer,
    ...(word.preposition?.trim() && {
      withPreposition: true,
      fixedPreposition: word.preposition.trim(),
    }),
    topics,
    level: word.dictionary?.cefr?.level ?? word.cefr_level ?? null,
    context: contexts[0] ?? null,
  }
}

// Share only practice cues with the browser, never the full example list.
export function prepareSpellingMaterial(words: readonly SpellingWord[]) {
  return words.flatMap(word => {
    const q = questionFor(word)
    if (!q) return []
    const translations = word.translations as
      { ru?: unknown; en?: unknown } | undefined
    const head = clean(word.dutch_lemma)
    return [
      {
        ...q,
        localized: {
          ru: translation({ ru: translations?.ru }, head),
          en: translation({ en: translations?.en }, head),
        },
      },
    ]
  })
}
export function buildSpellingQuestions(words: readonly SpellingWord[]) {
  return selectSpellingMaterial(words.flatMap(w => questionFor(w) ?? []))
}
export function selectSpellingMaterial(
  rows: SpellingQuestion[],
  scope?: LearningScope
) {
  const prompts = new Map<string, SpellingQuestion | null>()
  for (const row of scopeSpelling(rows, scope)) {
    const prompt =
      scope?.mode === 'guided' && row.localized
        ? row.localized[scope.language]
        : (scope && row.localized?.[scope.language]) || row.prompt
    if (!prompt) continue
    const question = { ...row, prompt }
    const id = key(question.prompt + '|' + (question.context ?? ''))
    const previous = prompts.get(id)
    if (previous === undefined) prompts.set(id, question)
    else if (previous?.answer !== question.answer) prompts.set(id, null)
    else {
      // The collection order differs between SQLite and the web query.
      const chosen = question.wordId < previous.wordId ? question : previous
      prompts.set(id, {
        ...chosen,
        ...((row.withPreposition || previous.withPreposition) && {
          withPreposition: true,
          fixedPreposition:
            chosen.fixedPreposition ??
            previous.fixedPreposition ??
            question.fixedPreposition,
        }),
        topics: [...new Set([...previous.topics, ...question.topics])],
      })
    }
  }
  return [...prompts.values()].filter((q): q is SpellingQuestion => !!q)
}

function omittedWords(shorter: string, longer: string) {
  const tokens = shorter.split(' ')
  const full = longer.split(' ')
  const count = full.length - tokens.length
  if (count <= 0) return null
  let i = 0
  while (tokens[i] === full[i]) i++
  return tokens.slice(i).every((word, j) => word === full[i + count + j])
    ? full.slice(i, i + count).join(' ')
    : null
}

// Only diacritics are safely distinguishable from a different word.
// An orthographic mismatch never changes the existing exact spelling score.
export function orthographicVariant(input: string, answer: string) {
  const strip = (value: string) =>
    key(value).normalize('NFD').replace(/\p{M}/gu, '')
  return strip(input) === strip(answer)
}

export function checkSpelling(
  input: string,
  answer: string,
  language: PracticeLanguage = 'en',
  fixedPreposition?: string
) {
  const ru = language === 'ru'
  if (matchesAnswer(input, answer)) return null
  const submitted = answerText(input)
  const target = answerText(answer)
  const missing = omittedWords(submitted, target)
  if (fixedPreposition && missing && missing === answerText(fixedPreposition))
    return ru
      ? 'Не хватает предлога «' + missing + '».'
      : 'Missing preposition “' + missing + '”.'
  if (missing)
    return ru ? 'Пропущено «' + missing + '».' : 'Missing “' + missing + '”.'
  const extra = omittedWords(target, submitted)
  if (extra) return ru ? 'Лишнее «' + extra + '».' : 'Extra “' + extra + '”.'
  const typed = Array.from(submitted)
  const expected = Array.from(target)
  let start = 0
  while (start < expected.length && typed[start] === expected[start]) start++
  let end = 0
  while (
    end < Math.min(typed.length, expected.length) - start &&
    typed[typed.length - 1 - end] === expected[expected.length - 1 - end]
  )
    end++
  const from = typed.slice(start, typed.length - end).join('')
  const to = expected.slice(start, expected.length - end).join('')
  if (ru) {
    const show = (part: string) => (part === ' ' ? 'пробел' : '«' + part + '»')
    if (!from) return 'Пропущено ' + show(to) + '.'
    if (!to) return 'Лишнее — ' + show(from) + '.'
    return 'Вы написали ' + show(from) + ' вместо ' + show(to) + '.'
  }
  const quote = (part: string) => (part === ' ' ? 'a space' : '“' + part + '”')
  if (!from) return 'Missing ' + quote(to) + '.'
  if (!to) return from === ' ' ? 'Extra space.' : 'Extra ' + quote(from) + '.'
  return 'You wrote ' + quote(from) + ' instead of ' + quote(to) + '.'
}

export const spellingInstructions =
  'Type the Dutch form as saved on your card, including the article or fixed preposition. Accents count. Capitalization, extra spaces and punctuation are ignored.'
export function nextSpellingLabel(count: number) {
  return count === 1 ? 'One more word' : 'Next ' + Math.min(5, count) + ' words'
}
export const spellingLabel = 'Practise spelling'

const ruTopics: Record<SpellingTopic, string> = {
  all: 'Все слова',
  difficult: 'Сложные слова',
  phrases: 'Выражения и устойчивые предлоги',
  reflexive: 'Возвратные глаголы',
  separable: 'Отделяемые глаголы',
}
export function spellingOptions(
  questions: SpellingQuestion[],
  language: PracticeLanguage = 'en'
) {
  return (Object.keys(spellingTopics) as SpellingTopic[]).flatMap(topic => {
    const pool = questions.filter(q => q.topics.includes(topic))
    return pool.length
      ? [
          {
            pool,
            label: (language === 'ru' ? ruTopics : spellingTopics)[topic],
          },
        ]
      : []
  })
}

export function spellingRound(pool: SpellingQuestion[], level?: CefrLevel) {
  const shuffled = pool.slice()
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
  }
  if (level) {
    const distance = (q: SpellingQuestion) =>
      q.level
        ? Math.abs(CEFR_LEVELS.indexOf(q.level) - CEFR_LEVELS.indexOf(level))
        : CEFR_LEVELS.length
    shuffled.sort((a, b) => distance(a) - distance(b))
  }
  return {
    deck: shuffled.slice(0, 5),
    remaining: shuffled.slice(5),
    index: 0,
    missed: [] as SpellingQuestion[],
    feedback: null as null | {
      correct: boolean
      message: string
      marks?: AnswerMark[]
      result: 'right' | 'wrong' | 'revealed' | 'typo'
    },
    input: '',
  }
}

export type SpellingRound = ReturnType<typeof spellingRound>
export type SpellingAction =
  | { type: 'type'; value: string }
  | { type: 'check'; value: string }
  | { type: 'reveal' }
  | { type: 'advance' | 'repeat' | 'more' }

export function updateSpelling(
  round: SpellingRound,
  action: SpellingAction,
  language: PracticeLanguage = 'en'
): SpellingRound {
  const q = round.deck[round.index]
  if (!q) {
    if (action.type === 'repeat' && round.missed.length)
      return { ...spellingRound(round.missed), remaining: round.remaining }
    if (action.type === 'more' && round.remaining.length) {
      const anchor = round.missed[0] ?? round.deck[round.deck.length - 1]
      return spellingRound(round.remaining, anchor?.level ?? undefined)
    }
    return round
  }
  if (round.feedback)
    return action.type === 'advance'
      ? { ...round, index: round.index + 1, input: '', feedback: null }
      : round
  if (action.type === 'type') return { ...round, input: action.value }
  if (action.type !== 'check' && action.type !== 'reveal') return round
  if (action.type === 'check' && !action.value.trim()) return round
  const difference =
    action.type === 'reveal'
      ? language === 'ru'
        ? 'Ответ открыт.'
        : 'Answer shown.'
      : checkSpelling(action.value, q.answer, language, q.fixedPreposition)
  return {
    ...round,
    input: '',
    missed: difference ? [...round.missed, q] : round.missed,
    feedback: {
      correct: difference === null,
      ...(difference &&
        action.type === 'check' && {
          marks: answerMarks(action.value, q.answer),
        }),
      result:
        action.type === 'reveal'
          ? 'revealed'
          : !difference
            ? 'right'
            : orthographicVariant(action.value, q.answer)
              ? 'typo'
              : 'wrong',
      message: difference ?? (language === 'ru' ? 'Верно!' : 'Correct.'),
    },
  }
}
