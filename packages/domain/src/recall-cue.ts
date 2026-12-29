import type { PracticeLanguage } from './practice-copy'
import { answerText, matchesAnswer } from './sentence-check'
import type { SpellingWord } from './spelling-practice'
import { formatDutchHeadword } from './dutch-headword'

type Language = PracticeLanguage
type Glosses = Partial<Record<Language, unknown>>
const norm = (s: string) => answerText(s).replace(/ё/gu, 'е')
function glosses(value: unknown, lemma: string, language: Language) {
  const values = (value as Glosses | null)?.[language]
  if (!Array.isArray(values)) return []
  const result: string[] = []
  const seen = new Set<string>()
  const head = ' ' + norm(lemma) + ' '
  for (const raw of values) {
    if (typeof raw !== 'string') continue
    const text = raw.trim().replace(/\s+/gu, ' ')
    const normalized = norm(text)
    if (
      !normalized ||
      seen.has(normalized) ||
      text.includes('___') ||
      (' ' + normalized + ' ').includes(head)
    )
      continue
    if (
      result.length &&
      (language === 'ru' ? /[a-z]/iu.test(text) : /[а-яё]/iu.test(text))
    )
      continue
    if (result.length && [...result, text].join(', ').length > 150) continue
    result.push(text)
    seen.add(normalized)
    if (result.length === 3) break
  }
  return result
}

// Disambiguate reviewed senses before showing a list. A legacy pitten card
// can also contain the fruit sense and ontpitten among its synonyms.
function sleepSense(lemma: string, ru: string[], en: string[]) {
  if (!['pitten', 'slapen', 'maffen'].includes(lemma)) return false
  return ru.length
    ? /^(спать|дрыхнуть)( разг)?$/u.test(norm(ru[0]))
    : /^(to )?(sleep|snooze|crash)$/u.test(norm(en[0] ?? ''))
}

export function recallCue(lemma: string, translations: unknown) {
  const ru = glosses(translations, lemma, 'ru')
  const en = glosses(translations, lemma, 'en')
  const head = norm(lemma)
  const sleep = sleepSense(head, ru, en)
  const slang = sleep && (head === 'pitten' || head === 'maffen')
  const cues = {
    ru: slang && ru.length ? 'дрыхнуть, спать (разг.)' : ru.join(', '),
    en: slang && en.length ? 'to sleep, to snooze (informal)' : en.join(', '),
  }
  return { cues, primary: { ru: ru[0] ?? '', en: en[0] ?? '' }, sleep, slang }
}

// With no sense IDs, require reciprocal links and exactly the same single
// gloss in both languages. A shared translation on its own is insufficient.
type Candidate = Pick<
  SpellingWord,
  | 'dutch_lemma'
  | 'translations'
  | 'part_of_speech'
  | 'article'
  | 'synonyms'
  | 'preposition'
  | 'dictionary_content_conflict'
>
function signature(word: Candidate) {
  const t = word.translations as Glosses | null
  const get = (a: unknown) =>
    Array.isArray(a) && a.length === 1 && typeof a[0] === 'string'
      ? norm(a[0])
      : ''
  const ru = get(t?.ru),
    en = get(t?.en)
  if (
    !ru ||
    !en ||
    !word.part_of_speech ||
    word.preposition ||
    word.dictionary_content_conflict
  )
    return
  if (word.part_of_speech === 'noun' && !word.article) return
  return JSON.stringify([word.part_of_speech, ru, en])
}
function links(word: Candidate) {
  return Array.isArray(word.synonyms)
    ? word.synonyms.filter((s): s is string => typeof s === 'string').map(norm)
    : []
}
export function equivalentWords(words: readonly Candidate[]) {
  const index = new Map<string, Candidate[]>()
  for (const w of words) {
    if (!Array.isArray(w.synonyms) || !w.synonyms.length) continue
    const k = norm(w.dutch_lemma)
    const group = index.get(k) ?? []
    group.push(w)
    index.set(k, group)
  }
  return (word: Candidate) => {
    const alternatives = new Set<string>()
    const head = norm(word.dutch_lemma)
    const key = signature(word)
    if (!key) return []
    for (const alias of links(word)) {
      if (alias === head) continue
      for (const other of index.get(alias) ?? []) {
        if (signature(other) !== key || !links(other).includes(head)) continue
        alternatives.add(
          formatDutchHeadword(
            other.dutch_lemma,
            other.part_of_speech === 'noun' ? other.article : null
          )
        )
      }
    }
    return [...alternatives].sort()
  }
}

export function meaningRetry(
  answer: string,
  input: string,
  alternatives: readonly string[] | undefined,
  lang: Language = 'en'
) {
  if (
    !alternatives?.some(a => matchesAnswer(input, a)) ||
    matchesAnswer(input, answer)
  )
    return ''
  const ru = lang === 'ru'
  if (
    ['pitten', 'maffen'].includes(norm(answer)) &&
    matchesAnswer(input, 'slapen')
  )
    return ru
      ? 'По смыслу верно. Вспомните разговорное слово из карточки.'
      : 'The meaning is right. Try the informal word on your card.'
  return ru
    ? 'По смыслу верно. Вспомните другое слово из карточки.'
    : 'The meaning is right. Try the other word on your card.'
}
