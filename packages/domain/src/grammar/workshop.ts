import {
  admitsSentence,
  topicNames,
  type LearningScope,
} from '../learning-scope'
import type { MiniTask } from '../mini-lesson'
import { cardPin, type CardPin } from './catalog-selection'
import { learningPath } from './path'
import type { GrammarProgress } from './progression'
import { grammarCandidates, grammarPractice, seenTransfers } from './bank'
import { familiarLemmas, helpersFor } from './support'
import { published } from './release'
import type { GrammarWord } from './word'
import { adapt, formats as gaps, fullLine } from './formats'

const writingFormats = {
  writing: ['Перевод в обе стороны', 'Two-way translation'],
  translate: ['Перевод на нидерландский', 'Translate into Dutch'],
  understand: ['Понимание нидерландского', 'Translate from Dutch'],
  targeted: ['Перевод с заданным словом', 'Translate with a given word'],
  compose: ['Своё предложение', 'Write your own sentence'],
}
const formats = { ...gaps, ...writingFormats }
type GrammarFormat = keyof typeof formats
export function writingFormat(
  f: GrammarFormat
): f is keyof typeof writingFormats {
  return Object.prototype.hasOwnProperty.call(writingFormats, f)
}
const groups: Record<string, string[]> = {
  basic: ['Простая фраза', 'Simple sentences'],
  nominal: ['Именная группа', 'Noun phrases'],
  questions: ['Вопрос и отрицание', 'Questions and negation'],
  combinations: ['Глагольные сочетания', 'Verb combinations'],
  tense: ['Время и аспект', 'Tense and aspect'],
  order: ['Порядок слов', 'Word order'],
  advanced: ['Сложные конструкции · B1–B2', 'Advanced patterns · B1–B2'],
  pronouns: ['Местоименные формы · B1–B2', 'Pronouns · B1–B2'],
  context: ['Лексика в контексте', 'Words in context'],
}
const names: Record<string, string[]> = {
  be: ['Быть', 'To be'],
  possession: ['Обладание', 'Possession'],
  agreement: ['Согласование', 'Agreement'],
  'cat-article': ['Артикль · kat', 'Article · kat'],
  article: ['Артикль · boek', 'Article · boek'],
  spelling: ['Написание · schrijven', 'Spelling · schrijven'],
  listen: ['Предлог · luisteren', 'Preposition · luisteren'],
  familiar: ['Знать человека или факт', 'Knowing a person or a fact'],
  children: ['Множественное число', 'Plural nouns'],
  ending: ['Окончание прилагательного', 'Adjective endings'],
  fronting: ['Инверсия', 'Inversion'],
  ask: ['Вопросы', 'Questions'],
  absence: ['Отрицание', 'Negation'],
  ability: ['Модальные глаголы', 'Modal verbs'],
  telephone: ['Отделяемые глаголы', 'Separable verbs'],
  feeling: ['Возвратные глаголы', 'Reflexive verbs'],
  'read-past': ['Простое прошедшее', 'Simple past'],
  motion: ['Перфект и движение', 'Perfect tense and motion'],
  before: ['Давнопрошедшее', 'Past perfect'],
  promise: ['Будущее', 'Future'],
  reason: ['Придаточное причины', 'Giving a reason'],
  would: ['Условная форма', 'Conditional'],
  passive: ['Пассивный залог', 'Passive voice'],
  count: ['Количество', 'Quantities'],
}
export type GrammarLibrary = {
  id: string
  name: string
  editions: string[]
  pins?: CardPin[]
  seen?: string[]
  familiar?: string[]
}[]
// Minimise what crosses the server / browser boundary. Keep only the public
// editions that match each collection, never the learner's examples.
export function grammarLibrary(
  words: readonly (GrammarWord & { collection_id?: string | null })[],
  collections: readonly { id: string; name: string }[]
): GrammarLibrary {
  const map = new Map<string, Set<string>>()
  const pins = new Map<string, CardPin[]>()
  for (const w of words) {
    const id = w.collection_id
    if (!id) continue
    const pin = cardPin(w)
    if (pin) {
      const list = pins.get(id) ?? []
      list.push(pin)
      pins.set(id, list)
    }
    const candidates = grammarCandidates(w)
    if (!candidates) continue
    const items = map.get(id) ?? new Set<string>()
    candidates.split(',').forEach(e => items.add(e))
    map.set(id, items)
  }
  const seen = seenTransfers(words)
  const known = familiarLemmas(words)
  const familiar = published
    .filter(e => {
      const helpers = helpersFor(e.id, 2)
      return helpers?.length && helpers.every(w => known.has(w.lemma))
    })
    .map(e => e.edition)
  return collections.map(({ id, name }, i) => ({
    ...(i === 0 && familiar.length ? { familiar } : {}),
    id,
    name,
    ...(seen.length ? { seen } : {}),
    editions: [...(map.get(id) ?? [])],
    ...(pins.has(id) && { pins: pins.get(id) }),
  }))
}
export const workshopKeys = published.map(e => e.edition).join(',')
const themes = [
  {
    name: ['Дом и семья', 'Home and family'],
    ids: ['be', 'possession', 'cat-article', 'children', 'ending', 'fronting'],
  },
  {
    name: ['Чтение и письма', 'Reading and letters'],
    ids: ['article', 'spelling', 'ask', 'read-past', 'passive', 'count'],
  },
  {
    name: ['Люди и общение', 'People and communication'],
    ids: ['familiar', 'telephone', 'feeling', 'listen', 'promise', 'would'],
  },
]
export type WorkshopChoice = {
  format: GrammarFormat
  goals: string[]
  collection: string
  offset: number
}
export const automatic: WorkshopChoice = {
  format: 'mix',
  goals: [],
  collection: '',
  offset: 0,
}
const modes = [
  'mix',
  ...Object.keys(writingFormats),
  ...Object.keys(gaps).slice(1),
] as GrammarFormat[]
export function workshop(
  p: LearningScope,
  active: string[],
  library: GrammarLibrary,
  choice: WorkshopChoice,
  history?: GrammarProgress
) {
  const index = p.language === 'ru' ? 0 : 1
  const t = (ru: string, en: string) => (index ? en : ru)
  const owned = new Set(
    library
      .filter(c => !choice.collection || choice.collection === c.id)
      .flatMap(c => c.editions)
  )
  const menu = grammarPractice(p, active, [], 'lesson')
  const solo = grammarPractice(p, active, [], 'independent')
  const options = published.map(e => {
    const title = names[e.id][index]
    const first = menu.find(x => x.goal === e.id)?.task
    const second = solo.find(x => x.goal === e.id)?.task
    const topics = [
      ...new Set([
        ...(p.topics[e.target] === 0 ? [e.target] : []),
        ...e.needs.filter(k => p.topics[k] !== 2),
        ...(!e.tasks[0].options && p.topics.spelling !== 2
          ? ['spelling' as const]
          : []),
      ]),
    ]
    const locked = !active.includes(e.edition)
      ? t('На проверке', 'Under review')
      : !first
        ? e.openOnly
          ? t('Только в режиме «Все материалы»', 'Open mode only')
          : t(
              'Сначала отметьте темы в настройках · ',
              'Check your learning settings · '
            ) + topics.map(k => topicNames[k]).join(', ')
        : ''
    const missing = choice.collection && !owned.has(e.edition)
    const byFormat = (mode: GrammarFormat) => {
      if (!first || missing) return []
      if (writingFormat(mode))
        return admitsSentence(p, e) && second
          ? [choice.offset % 2 ? second : first]
          : []
      const list: MiniTask[] = []
      for (const q of [first, second]) {
        if (!q) continue
        const variant = mode === 'mix' ? q : adapt(e, q, mode, p)
        if (!variant) continue
        list.push(
          q === second ? { ...variant, example: fullLine(first) } : variant
        )
      }
      return list
    }
    const tasks = byFormat(choice.format)
    const reason =
      locked ||
      (missing
        ? t('Нет в коллекции', 'Not in collection')
        : !tasks.length
          ? writingFormat(choice.format)
            ? t(
                'Сначала освойте тему и правописание',
                'First practise the topic and spelling'
              )
            : t('Выберите другой формат', 'Try a different format')
          : '')
    return {
      id: e.id,
      title,
      group: e.group,
      selected: choice.goals.includes(e.id),
      reason,
      owned: owned.has(e.edition),
      example:
        !reason && first && !writingFormat(choice.format)
          ? first.prompt.replaceAll('___', '…')
          : '',
      tasks,
      byFormat,
    }
  })
  // A theme is a shortcut into the same approved collection and scope.
  const availableThemes = themes.flatMap(({ name, ids }) => {
    const eligible = options.filter(
      o => ids.includes(o.id) && o.byFormat('mix').length
    )
    if (eligible.reduce((n, o) => n + o.byFormat('mix').length, 0) < 2)
      return []
    const goals = eligible.map(o => o.id)
    return [
      {
        title: name[index],
        goals,
        selected:
          choice.format === 'mix' &&
          goals.length === choice.goals.length &&
          goals.every(id => choice.goals.includes(id)),
      },
    ]
  })
  const filtered = options.filter(o => !choice.goals.length || o.selected)
  const choices = modes.map(id => ({
    id,
    label: formats[id][index],
    count: filtered.filter(o => o.byFormat(id).length).length,
  }))
  const available = filtered.filter(o => o.tasks.length)
  const categories = Object.entries(groups).map(([id, titles]) => {
    const items = options.filter(o => o.group === id)
    return {
      id,
      title: titles[index],
      items,
      count: items.filter(x => !x.reason).length,
    }
  })
  const rotate = <T>(a: readonly T[], i: number) =>
    a.length ? [...a.slice(i % a.length), ...a.slice(0, i % a.length)] : []
  const pool = rotate(available, choice.offset).sort(
    (a, b) => Number(b.owned) - Number(a.owned)
  )
  const deck: MiniTask[] = []
  for (const step of [0, 1]) {
    for (const o of pool) {
      if (deck.length === 4) break
      const base =
        o.tasks[
          pool.length >= 4 && o.tasks.length === 2
            ? (choice.offset + deck.length) % 2
            : step
        ]
      if (!base) continue
      let task = base
      if (choice.format === 'mix') {
        const variants = rotate(
          ['order', 'meaning', 'verb', 'repair', 'gap'] as const,
          choice.offset + deck.length
        )
        for (const f of variants) {
          const candidate = o
            .byFormat(f)
            .find(q => q.grammar?.phase === base.grammar?.phase)
          if (candidate) {
            task = candidate
            break
          }
        }
      }
      deck.push(task)
    }
  }
  const path = learningPath(
    p,
    active,
    rotate(filtered, choice.offset).sort(
      (a, b) => Number(b.owned) - Number(a.owned)
    ),
    library[0]?.seen ?? [],
    history,
    library[0]?.familiar
  )
  if (choice.format === 'mix' && path.automatic)
    deck.splice(0, deck.length, ...path.adaptive)
  return {
    path,
    themes: availableThemes,
    categories,
    choices,
    deck,
    selected: options.filter(o => o.selected),
    text: {
      theme: t('Занятия по темам', 'Themed lessons'),
      intro: t(
        'До четырёх заданий по пройденным темам с учётом ваших слов и ответов.',
        'Up to four tasks based on your topics, words and answers.'
      ),
      format: t('Формат', 'Format'),
      source: t('Коллекция', 'Collection'),
      all: t('Мои слова и общий банк', 'My words and the shared bank'),
      topics: t('Темы', 'Topics'),
      auto: t('Все доступные темы', 'All available topics'),
      clear: t('Сбросить выбор', 'Clear selection'),
      start: t('Начать', 'Start') + ' · ' + deck.length,
      empty: !menu.length
        ? t(
            'Для выбранного профиля пока нет заданий. Проверьте раздел «Что я уже проходил» и отметьте только знакомые темы.',
            'No exercises match your learning settings. Check which topics you have studied.'
          )
        : t(
            'Нет заданий для такого выбора. Измените формат, темы или коллекцию.',
            'No tasks match. Change the format, topics or collection.'
          ),
      back: t('К выбору заданий', 'Back to practice'),
      settings: t('Что я уже проходил', 'Learning settings'),
      retry: t('Повторить загрузку', 'Try again'),
      offline: t(
        'Не удалось получить задания. Проверьте подключение.',
        'No tasks available. Check your connection.'
      ),
      loading: t('Проверяем задания…', 'Checking tasks…'),
    },
  }
}

// Planning only. The session still checks the live catalogue and scope at start.
export function teacherLesson(
  scope: LearningScope,
  active: string[],
  library: GrammarLibrary,
  history: GrammarProgress | undefined,
  request: {
    minutes: 5 | 10
    goal?: string
    collection?: string
    support?: 'less' | 'more'
  }
) {
  const choice = {
    ...automatic,
    goals: request.goal ? [request.goal] : [],
    collection: request.collection ?? '',
  }
  const { path } = workshop(scope, active, library, choice, history)
  return (
    request.support === 'more'
      ? path.easier
      : request.support === 'less'
        ? path.less
        : path.adaptive
  ).slice(0, request.minutes === 5 ? 3 : 4)
}
