import { cardPin, sameSense } from '../grammar/catalog-selection'
import type { CatalogTask } from '../grammar/catalog'
import { equivalentWords } from '../recall-cue'
import { spellingHelp } from '../practice-copy'
import { admitsSentence } from '../learning-scope'
import type { LearningScope, Topic } from '../learning-scope'
import { grammarPractice } from '../grammar/bank'
import type { DictionaryReference } from '../shared-dictionary'
import { published } from '../grammar/release'
import type { GrammarWord } from '../grammar/word'
import { miniDeck, type MiniTask } from '../mini-lesson'
import { presentBank } from '../present-bank'
import { eligiblePresentItem } from '../present-practice'
import { normalizeReviewDateToLocalKey as localDay } from '../review-insights'
import {
  prepareSpellingMaterial,
  type SpellingQuestion,
} from '../spelling-practice'
import { teacherId, type TeacherSkill } from './facts'

export type TeacherCard = GrammarWord & {
  dictionary?: GrammarWord['dictionary'] & {
    reference?: DictionaryReference | null
  }
  user_id: string
  collection_id: string | null
  created_at: string
  next_review_date: string
  deleted_at?: string | null
  dictionary_import_conflict?: boolean
}

export type TeacherRequest = {
  owner: string
  scope: LearningScope
  revision: number
  day: string
  minutes: 5 | 10
  localOnly?: boolean
  paused?: TeacherSkill[]
  targets?: string[]
  collection?: string
  focus?:
    | 'mixed'
    | 'mistakes'
    | 'fresh'
    | 'recall'
    | 'grammar'
    | 'context'
    | 'translate'
    | 'compose'
  support?: 'auto' | 'more' | 'less'
}

export type Activity = {
  answerFormat?: string
  task: MiniTask
  skill: TeacherSkill
  format: 'choice' | 'typed' | 'gap' | 'writing'
  writing?: 'targeted' | 'translate' | 'compose'
  schedule?: string
  alternate?: boolean
}

export const writingSeconds = { translate: 100, targeted: 100, compose: 125 }

export function activityCue({ task, writing, format }: Activity) {
  return writing
    ? [writing, task.grammar?.edition, task.grammar?.phase].join('|')
    : format === 'typed'
      ? ''
      : task.prompt
}

export function tokens(s: string) {
  return (
    s
      .normalize('NFKD')
      .toLowerCase()
      .replace(/\p{M}/gu, '')
      .match(/[\p{L}\p{N}]+/gu) ?? []
  )
}
export function head(q: SpellingQuestion) {
  return tokens(q.answer.replace(/^(de|het) /iu, '')).join(' ')
}

const grammarHeads = new Set(published.map(e => e.pin.lemma))

function activities(
  p: LearningScope,
  w: TeacherCard,
  q: SpellingQuestion,
  active: readonly string[],
  support: TeacherRequest['support'],
  focus: TeacherRequest['focus'],
  bank: readonly CatalogTask[]
) {
  const result: Activity[] = []
  function add(
    task: MiniTask,
    topic: Topic,
    skill: TeacherSkill,
    schedule?: string,
    alternate = false
  ) {
    const literal = task.prompt === '___'
    const typed = p.topics.spelling === 2 && p.topics[topic] === 2
    const choice = !!task.choices && (!typed || support === 'more')
    if (!typed && !choice) return
    const format = choice ? 'choice' : literal ? 'typed' : 'gap'
    result.push({
      task,
      skill,
      format,
      schedule,
      alternate,
      ...(literal &&
        skill === 'recall' && { answerFormat: spellingHelp(q, p.language) }),
    })
  }

  // The card deck only supplies reviewed expressions, article prompts and
  // present-tense lines. Ignore custom examples, extra examples and titles.
  const deck = miniDeck(p, w)
  const article = deck.find(t => t.kind === 'article')
  if (article) {
    add(
      { ...article, cue: q.localized?.[p.language] ?? '' },
      'articles',
      'article',
      'articles:' + q.wordId + ':' + article.answers[0][0]
    )
  }
  const prep = deck.find(t => t.kind === 'prep')
  const item =
    prep &&
    presentBank.find(
      i =>
        i.kind === 'prep' &&
        i.learn[0] === prep.prompt &&
        i.answer === prep.answers[0][0]
    )
  if (
    prep &&
    item &&
    (w.part_of_speech === 'verb' || w.part_of_speech === 'expression')
  ) {
    const schedule = 'prepositions:' + item.head + '-' + item.answer
    add(prep, 'prepositions', 'preposition', schedule)
    if (eligiblePresentItem(p, item, 'repeat')) {
      const [prompt, ru, en] = item.repeat
      add(
        { ...prep, prompt, cue: p.language === 'ru' ? ru : en },
        'prepositions',
        'preposition',
        schedule,
        true
      )
    }
  }

  const literal = deck.find(
    t => t.prompt === '___' && t.answers[0][0] === q.answer
  )
  // Reuse only the deck's approved phrase and its own masked forms.
  // Never splice a learner's example into a guided exercise.
  if (
    literal?.kind === 'phrase' &&
    (w.is_expression || w.part_of_speech === 'expression')
  ) {
    const gaps = deck.filter(
      t =>
        !t.grammar &&
        (t.kind === 'word' || t.kind === 'pair') &&
        t.prompt !== '___' &&
        t.answers[0].reduce((s, v) => s.replace('___', v), t.prompt) ===
          q.answer
    )
    const gap =
      (support === 'less' && gaps.find(t => t.kind === 'pair')) ||
      gaps.find(t => t.kind === 'word')
    if (gap) add(gap, 'spelling', 'usage')
  }
  // A single saved verb form (e.g. "liep") is not a reviewed infinitive.
  // For guided verb practice require an exact bank match.
  const verb = deck.find(t => t.kind === 'verb')
  const reviewedVerb =
    w.part_of_speech === 'verb' &&
    verb &&
    presentBank.some(i => i.head === head(q) && i.learn[0] === verb.prompt)
  if (
    literal &&
    (p.mode === 'open' ||
      w.part_of_speech === 'noun' ||
      reviewedVerb ||
      (q.answer.includes(' ') && !/^(de|het) \S+$/iu.test(q.answer)))
  ) {
    add(
      q.equivalents
        ? {
            ...literal,
            cue: q.cues?.[p.language] || literal.cue,
            equivalents: q.equivalents,
          }
        : literal,
      'spelling',
      'recall',
      q.wordId
    )
  } else if (
    item &&
    prep &&
    (w.part_of_speech === 'verb' || w.part_of_speech === 'expression') &&
    (head(q) === item.head + ' ' + item.answer || head(q) === item.head) &&
    p.topics.prepositions === 2
  ) {
    const cue = q.cues?.[p.language]
    if (cue)
      add(
        {
          kind: head(q) === item.head ? 'word' : 'phrase',
          cue,
          prompt: '___',
          answers: [[q.answer]],
          instruction: '',
          why: prep.why,
        },
        'spelling',
        'recall',
        q.wordId
      )
  }
  if (verb && !item && w.part_of_speech === 'verb')
    add(verb, 'present', 'usage')

  if (
    active.length &&
    grammarHeads.has(w.dutch_lemma.trim().normalize('NFC').toLowerCase())
  ) {
    for (const phase of ['lesson', 'independent'] as const) {
      for (const { task, topic } of grammarPractice(
        p,
        active,
        [w],
        phase,
        true
      )) {
        const skill =
          task.kind === 'article'
            ? 'article'
            : task.kind === 'prep'
              ? 'preposition'
              : 'usage'
        const schedule =
          skill === 'article'
            ? 'articles:' + q.wordId + ':' + task.answers[0][0]
            : skill === 'preposition'
              ? 'prepositions:' +
                w.dutch_lemma.trim().toLowerCase() +
                '-' +
                task.answers[0][0]
              : undefined
        add(task, topic, skill, schedule, phase === 'independent')
        const explicit = focus === 'translate' || focus === 'compose'
        const mixed = (!focus || focus === 'mixed') && support !== 'more'
        if ((explicit || mixed) && task.grammar) {
          const entry = published.find(e => e.edition === task.grammar?.edition)
          if (entry && admitsSentence(p, entry)) {
            const writing =
              focus === 'compose'
                ? 'compose'
                : support === 'more'
                  ? 'targeted'
                  : 'translate'
            result.push({
              task,
              writing,
              format: 'writing',
              skill: 'usage',
              alternate: phase === 'independent',
            })
          }
        }
      }
    }
  }
  const pin = bank.length ? cardPin(w) : undefined
  if (pin && focus !== 'recall')
    for (const { task } of bank) {
      const b = task.bank
      if (!b || !sameSense(pin, b)) continue
      const skill =
        task.kind === 'article'
          ? 'article'
          : b.target === 'prepositions'
            ? 'preposition'
            : 'usage'
      // A single field accepts a complete tuple or the entire sentence.
      if (!task.scaffold)
        result.push({
          task,
          skill,
          format: task.choices ? 'choice' : 'gap',
          answerFormat:
            task.kind === 'pair'
              ? p.language === 'ru'
                ? 'Обе части через пробел или фраза целиком'
                : 'Both parts separated by a space or the full sentence'
              : task.instruction,
        })
      if (
        b.writing &&
        (focus === 'translate' ||
          focus === 'compose' ||
          ((!focus || focus === 'mixed') && support !== 'more'))
      )
        result.push({
          task,
          skill: 'usage',
          format: 'writing',
          writing:
            focus === 'compose'
              ? 'compose'
              : support === 'more'
                ? 'targeted'
                : 'translate',
        })
    }
  if (focus === 'translate' || focus === 'compose')
    return result.filter(a => a.writing)
  if (focus === 'context')
    return result.filter(
      a =>
        a.skill === 'preposition' ||
        (a.skill === 'usage' &&
          (!a.task.grammar || !!a.task.bank) &&
          a.format === 'gap' &&
          (w.part_of_speech === 'expression' || w.is_expression))
    )
  return result
}

export function material(
  r: TeacherRequest,
  cards: readonly TeacherCard[],
  active: readonly string[],
  onlyWord?: string,
  bank: readonly CatalogTask[] = []
) {
  const owned = cards.filter(
    w =>
      w.user_id === r.owner &&
      !w.deleted_at &&
      teacherId(w.word_id) &&
      (r.collection === undefined || r.collection === w.collection_id)
  )
  const ids = new Set<string>()
  const duplicates = new Set<string>()
  const translations = new Map<string, string>()
  const similar = equivalentWords(
    owned.filter(w => !w.dictionary_import_conflict)
  )
  const rows = owned.flatMap(w => {
    if (ids.has(w.word_id)) duplicates.add(w.word_id)
    ids.add(w.word_id)
    if (w.dictionary_import_conflict || w.dictionary_content_conflict) return []
    const word = {
      ...w,
      examples: null,
      grammarReference: w.dictionary?.reference ?? w.grammarReference,
    }
    const q = prepareSpellingMaterial([word], similar)[0]
    const created = localDay(w.created_at)
    if (!q || !created || created > r.day) return []
    const lemma = head(q)
    if (!lemma) return []
    const cue = q.cues[r.scope.language]
    // A verified alternative has an explicit register or length cue.
    // Keep the primary-gloss collision guard for all other cards.
    const key = tokens(
      q.equivalents ? cue : q.localized[r.scope.language]
    ).join(' ')
    if (
      !key ||
      cue.includes('___') ||
      cue.length > 160 ||
      (r.scope.language === 'ru'
        ? !/[а-яё]/iu.test(cue) || /[a-z]/iu.test(cue)
        : !/[a-z]/iu.test(cue) || /[а-яё]/iu.test(cue))
    )
      return []
    // Another card may list the displayed translation as a synonym.
    // Index every available gloss before narrowing to an individual target.
    const all = (
      word.translations as Partial<Record<'ru' | 'en', unknown>> | null
    )?.[r.scope.language]
    const keys = new Set([key])
    if (Array.isArray(all))
      for (const gloss of all) {
        if (typeof gloss === 'string') keys.add(tokens(gloss).join(' '))
      }
    for (const alias of keys) {
      const other = translations.get(alias)
      translations.set(
        alias,
        other === undefined || other === q.answer ? q.answer : ''
      )
    }
    if (onlyWord && onlyWord !== q.wordId) return []
    const due = localDay(w.next_review_date)
    const reviewed = w.last_reviewed_at && localDay(w.last_reviewed_at)
    return [
      {
        q,
        key,
        created,
        due: due && due <= r.day ? due : null,
        reviewed,
        collection: w.collection_id,
        present: presentBank
          .filter(i => i.head === lemma || i.head + ' ' + i.answer === lemma)
          .map(i => i.id),
        options: activities(r.scope, word, q, active, r.support, r.focus, bank),
      },
    ]
  })
  return rows
    .filter(x => !duplicates.has(x.q.wordId))
    .flatMap(row => {
      const options = row.options.filter(
        a => a.format !== 'typed' || !!translations.get(row.key)
      )
      return options.length ? [{ ...row, options }] : []
    })
}
export type Material = ReturnType<typeof material>[number]
