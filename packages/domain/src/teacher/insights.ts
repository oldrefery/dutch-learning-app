import type { TeacherJournal } from './practice'
import { material, type TeacherCard, type TeacherRequest } from './material'
import { calendarDay } from '../preposition-progress'
import { teacherLabels } from './view'

type Memory = NonNullable<
  Awaited<ReturnType<TeacherJournal['memories']>>
>[number]
const pageSize = 25

export function insightLabels(language: TeacherRequest['scope']['language']) {
  const { t } = teacherLabels(language)
  return {
    title: t('Узнавание и самостоятельный ответ', 'Recognition and recall'),
    note: t(
      'За 30 дней сравниваем узнавание в Review и ввод по памяти в Teacher. Здесь только подходящие для ввода карточки. Ответы скрыты.',
      'Compare recognition in Review with recall in Teacher over 30 days. Only cards eligible for typed recall are included. Answers stay hidden.'
    ),
    loading: t('Проверяем историю…', 'Checking history…'),
    unavailable: t(
      'История временно недоступна.',
      'History is temporarily unavailable.'
    ),
    noMatches: t(
      'Нет совпадений. Попробуйте другой перевод.',
      'No matches. Try another translation.'
    ),
    empty: t(
      'Пока нет слов для проверки по переводу.',
      'No words available for recall yet.'
    ),
    check: t('Проверить по памяти', 'Check my recall'),
    fresh: t('Закрепить недавние слова', 'Practise recent words'),
    mixed: t('Подобрать занятие', 'Choose a lesson'),
    previous: t('Назад', 'Previous'),
    next: t('Дальше', 'Next'),
    retry: t('Обновить', 'Refresh'),
    range: t('Сначала недавние карточки', 'Most recent cards first'),
    search: t('Найти по переводу', 'Search translations'),
    reset: t('Все слова', 'All words'),
    submit: t('Найти', 'Search'),
    targeted: t('Проверка из Insights', 'Recall check from Insights'),
  }
}

// Use the same sense and ambiguity checks as a typed question. The lesson
// planner rechecks daily exclusions and the actual schedule before starting.
export function reportPool(
  request: TeacherRequest,
  cards: readonly TeacherCard[]
) {
  return material({ ...request, focus: 'recall', support: 'auto' }, cards, [])
    .filter(row =>
      row.options.some(a => a.format === 'typed' && a.skill === 'recall')
    )
    .map(row => ({
      q: row.q,
      label: row.q.localized[request.scope.language],
      created: row.created,
      activity:
        row.reviewed && row.reviewed > row.created ? row.reviewed : row.created,
    }))
    .sort(
      (a, b) =>
        b.activity.localeCompare(a.activity) ||
        a.q.wordId.localeCompare(b.q.wordId)
    )
}

function describe(m: Memory, r: TeacherRequest) {
  const { t } = teacherLabels(r.scope.language)
  const skill = m.skills.find(x => x.skill === 'recall')!
  const recent = m.rows.filter(
    e => calendarDay(r.day) - calendarDay(e.day) < 30 && e.verdict !== 'neutral'
  )
  const last = recent.filter(e => e.skill === 'recall').at(-1)
  const recognition = m.recognitionDays.length
  const recall = skill.independentDays
  const days = new Set(
    recent
      .filter(e => e.skill === 'recall' && e.verdict === 'right')
      .map(e => e.day)
  ).size
  const evidence = [
    recognition
      ? t('Узнавание в Review, дней · ', 'Recognition days · ') + recognition
      : '',
    days
      ? t('Самостоятельный ввод, дней · ', 'Unaided recall days · ') + days
      : '',
  ].filter(Boolean)
  let note = ''
  if (last?.verdict === 'typo')
    note = t('Стоит проверить написание', 'Check the spelling')
  else if (last?.verdict === 'wrong')
    note = last.corrected
      ? t('Исправили со второй попытки', 'Corrected on retry')
      : t('Стоит повторить без подсказки', 'Try again unaided')
  else if (
    last?.verdict === 'assisted' ||
    last?.verdict === 'practice' ||
    last?.verdict === 'choice'
  )
    note = t(
      'Последняя тренировка с опорой или после показа',
      'Last practised with help or after seeing the answer'
    )
  else if (!recall)
    note = recent.length
      ? t('Проверяли другой навык', 'Practised a different skill')
      : t(
          'Самостоятельный ввод ещё не проверен',
          'Unaided recall not tested yet'
        )
  if (skill.priority && last?.verdict === 'right')
    note = t('Закрепим результат в другой день', 'Check again on another day')
  const check = skill.priority || (!recall && (recognition >= 2 || !!last))
  if (check && m.seenToday)
    evidence.push(
      t(
        'Уже встречалось сегодня. Вернёмся в другой день.',
        'Seen today. Try again another day.'
      )
    )
  const group = check
    ? 'check'
    : recall
      ? 'recall'
      : recognition
        ? 'recognized'
        : 'other'
  return {
    group,
    details: [...evidence, note].filter(Boolean).join(' · '),
    test: check && !m.seenToday,
  }
}

export async function teacherReport(
  request: TeacherRequest,
  pool: ReturnType<typeof reportPool>,
  journal: TeacherJournal | undefined,
  page = 0,
  search = ''
) {
  const { t } = teacherLabels(request.scope.language)
  const query = search.normalize('NFC').trim().toLowerCase()
  const all = pool.filter(x =>
    x.label.normalize('NFC').toLowerCase().includes(query)
  )
  const start = page * pageSize
  const window = all.slice(start, start + pageSize)
  const memories =
    window.length && journal?.store.owner === request.owner
      ? await journal.memories(
          window.map(x => x.q),
          request.day,
          request.scope.language
        )
      : []
  if (
    !memories ||
    memories.length !== window.length ||
    !window.every(x => memories.some(m => m.word === x.q.wordId))
  )
    return
  const items = window.map(row => {
    const memory = memories.find(m => m.word === row.q.wordId)!
    return { id: memory.word, label: row.label, ...describe(memory, request) }
  })
  const groups = (
    [
      ['check', t('Стоит проверить', 'Worth checking')],
      ['recall', t('Вспомнили самостоятельно', 'Recalled on your own')],
      ['recognized', t('Узнали в Review', 'Recognized in Review')],
      ['other', t('Пока мало данных', 'More evidence needed')],
    ] as const
  )
    .map(([id, title]) => ({
      id,
      title,
      items: items.filter(x => x.group === id),
    }))
    .filter(g => g.items.length)
    .map(g => ({
      ...g,
      common:
        g.items.length > 1 &&
        g.items.every(x => x.details === g.items[0].details)
          ? g.items[0].details
          : undefined,
    }))
  const targets = items.filter(x => x.test).map(x => x.id)
  return {
    groups,
    targets,
    next: start + window.length < all.length,
    range: window.length
      ? start + 1 + '–' + (start + window.length) + ' / ' + all.length
      : '',
    fresh: pool.some(
      x => calendarDay(request.day) - calendarDay(x.created) < 7
    ),
  }
}
export type TeacherReport = NonNullable<
  Awaited<ReturnType<typeof teacherReport>>
>
