import type { TeacherSession } from './session'
import type { TeacherRequest } from './lesson'

export const teacherFocus = [
  'mixed',
  'mistakes',
  'fresh',
  'recall',
  'grammar',
] as const
export const teacherSupport = ['auto', 'more', 'less'] as const
export function teacherLabels(lang: TeacherRequest['scope']['language']) {
  const ru = lang === 'ru'
  const t = (a: string, b: string) => (ru ? a : b)
  return {
    t,
    title: t('Мой преподаватель нидерландского', 'My Dutch teacher'),
    minutes: t('мин', 'min'),
    collection: t('Коллекция', 'Collection'),
    all: t('Все коллекции', 'All collections'),
    focus: t('Что потренировать', 'Focus'),
    support: t('Помощь', 'Support'),
    focuses: ru
      ? [
          'Подобрать для меня',
          'Мои ошибки',
          'Недавние слова',
          'Ввод по переводу',
          'Грамматика',
        ]
      : [
          'Choose for me',
          'My mistakes',
          'Recent words',
          'Recall from translation',
          'Grammar',
        ],
    supports: ru
      ? ['По уровню', 'Больше опоры', 'Меньше подсказок']
      : ['Match my level', 'More help', 'Less help'],
    back: t('К коллекциям', 'Back to collections'),
    again: t('Другое занятие', 'Another lesson'),
    retry: t('Обновить', 'Refresh'),
    answer: t('Ответ по-нидерландски', 'Dutch answer'),
  }
}

type Action = {
  label: string
  run: () => void
  primary?: boolean
  disabled?: boolean
}
export function teacherView(s: TeacherSession) {
  const { t } = teacherLabels(s.request.scope.language)
  const actions: Action[] = []
  const add = (
    label: string,
    run: () => void,
    primary = false,
    disabled = false
  ) => actions.push({ label, run, primary, disabled })
  const task = s.task
  const last = s.index + 1 === s.total
  const screen = {
    heading: '',
    body: '',
    badge: '',
    question: '',
    solution: '',
    rows: [] as string[],
    actions,
    showInput: false,
  }
  if (s.phase === 'loading')
    screen.heading = t('Подбираю задания…', 'Choosing exercises…')
  if (s.phase === 'unavailable') {
    screen.heading = t('Нужно обновить занятие', 'Refresh this lesson')
    screen.body = t(
      'Проверьте связь. Список слов или настройки могли измениться.',
      'Check your connection. Your words or settings may have changed.'
    )
  }
  if (s.phase === 'empty') {
    screen.heading = t(
      'Пока нет подходящих заданий',
      'No matching exercises yet'
    )
    screen.body = t(
      'Попробуйте другую коллекцию или тему. К уже показанным словам вернёмся в другой день.',
      'Try another collection or focus. We’ll revisit words you saw today on another day.'
    )
  }
  if (s.phase === 'setup') {
    screen.badge =
      t('Заданий — ', 'Exercises · ') +
      s.total +
      '  ·  ' +
      t('около ', 'about ') +
      Math.round(s.seconds / 60) +
      t(' мин', ' min')
    const reason = s.step?.reason
    screen.heading =
      reason === 'recall'
        ? t(
            'Узнаёте слово. А сможете написать?',
            'You recognize it. Can you write it?'
          )
        : reason === 'correction' || reason === 'priority' || reason === 'retry'
          ? t('Начнём с трудного места', 'Let’s revisit a tricky point')
          : reason === 'fresh'
            ? t('Закрепим новые слова', 'Practise your new words')
            : t('Потренируем ваши слова', 'Practise your words')
    screen.body =
      s.step?.format === 'choice'
        ? t('Начнём с выбора ответа.', 'Start by choosing an answer.')
        : t(
            'Сначала попробуйте по памяти. Подсказку можно открыть в любой момент.',
            'Start from memory. Ask for a hint whenever you need one.'
          )
    if (s.reviewCount) {
      screen.rows.push(
        t('Из очереди Review · ', 'From Review · ') + s.reviewCount
      )
      if (s.firstReview)
        screen.body = t(
          'Вспомните слово по переводу и оцените ответ. Оценка изменит интервал в Review.',
          'Recall the word from its translation and rate it. Your rating sets its Review interval.'
        )
    }
    add(t('Начать', 'Start lesson'), s.start, true)
  }
  if (s.phase === 'done') {
    screen.heading = t('Занятие завершено', 'Lesson complete')
    screen.rows = [
      [t('Самостоятельно', 'On your own'), s.count('independent')],
      [t('С опорой или выбором', 'With help or options'), s.count('guided')],
      [t('Закрепили сегодня', 'New words practised'), s.count('practice')],
      [t('Вернёмся позже', 'Revisit later'), s.count('later')],
      [t('Без оценки', 'Unscored'), s.count('skipped')],
    ]
      .filter(([, n]) => !s.reviewCount || n !== 0)
      .map(([label, n]) => label + ' · ' + n)
    if (s.reviewCount)
      screen.rows.unshift(
        t('Зачтено в Review · ', 'Credited to Review · ') + s.count('review')
      )
    if (s.remaining !== undefined)
      screen.rows.push(
        t('Осталось в Review сегодня · ', 'Still due today in Review · ') +
          s.remaining
      )
    screen.rows.push(...s.later)
    screen.body = s.count('later')
      ? t(
          'Ошибки стоит проверить ещё раз в другой день.',
          'Check the tricky items again on another day.'
        )
      : t('Продолжайте в своём темпе.', 'Keep learning at your own pace.')
  }
  if (!task || (s.phase !== 'answer' && s.phase !== 'feedback')) return screen
  const { kind, cue, prompt } = task.front
  screen.badge =
    s.index +
    1 +
    ' / ' +
    s.total +
    (s.retry ? t(' · Закрепление', ' · Practice') : '')
  if (s.review) {
    const r = s.review
    const receipt = r.receipt
    const labels = {
      again: t('Ещё раз', 'Again'),
      hard: t('Трудно', 'Hard'),
      good: t('Хорошо', 'Good'),
      easy: t('Легко', 'Easy'),
    }
    const next = () =>
      add(last ? t('Итоги', 'Results') : t('Далее', 'Next'), s.next, true)
    screen.badge += ' · Review'
    if (r.status === 'question') {
      screen.heading = t('Вспомните по-нидерландски', 'Recall in Dutch')
      screen.question = cue
      screen.body = t(
        'Назовите слово целиком, с артиклем или предлогом, если они есть.',
        'Recall the full answer, including any article or preposition.'
      )
      add(t('Показать ответ', 'Show answer'), s.revealReview, true)
      add(t('Пропустить', 'Skip'), s.skipReview)
    } else if (r.status === 'stale' || r.status === 'skipped') {
      screen.heading =
        r.status === 'stale'
          ? t('Карточка изменилась', 'Card changed')
          : t('Без оценки', 'Unscored')
      screen.body = t(
        'Расписание повторений оставлено без изменений.',
        'Your review schedule is unchanged.'
      )
      next()
    } else {
      screen.solution = s.solution
      screen.question = cue
      if (r.status === 'revealed' || r.status === 'edit') {
        screen.heading =
          r.status === 'edit'
            ? t('Изменить оценку', 'Change rating')
            : t('Как вспомнилось?', 'How did you do?')
        screen.body = t(
          'Оценка повлияет на следующее повторение.',
          'Your rating sets the next review.'
        )
        for (const grade of r.choices) add(labels[grade], () => s.grade(grade))
        if (r.status === 'edit') add(t('Отмена', 'Cancel'), s.changeGrade)
        else add(t('Без оценки', 'Leave unrated'), s.skipReview)
      } else if (r.status === 'saved' && receipt) {
        screen.heading = t('Зачтено в Review', 'Credited to Review')
        screen.rows.push(
          labels[receipt.assessment],
          t('Осталось в Review сегодня · ', 'Still due today in Review · ') +
            receipt.remaining
        )
        screen.body =
          receipt.next <= s.request.day
            ? t(
                'Карточка осталась в очереди на сегодня.',
                'This card stays in today’s queue.'
              )
            : t('Следующее повторение · ', 'Next review · ') + receipt.next
        next()
        add(t('Изменить оценку', 'Change rating'), s.changeGrade)
      } else {
        screen.heading = t(
          'Сохранение не подтверждено',
          'Waiting for confirmation'
        )
        screen.body =
          r.status === 'storage'
            ? t(
                'Проверьте доступ к памяти устройства и повторите сохранение.',
                'Check device storage and retry saving.'
              )
            : t(
                'Оценка сохранена на устройстве. После подключения отправим её повторно.',
                'Rating saved on this device. We’ll retry when connected.'
              )
        add(t('Повторить сохранение', 'Retry saving'), () => s.grade(), true)
      }
    }
    return screen
  }
  if (s.phase === 'answer') {
    screen.heading =
      kind === 'prep'
        ? t('Вставьте предлог', 'Fill in the preposition')
        : kind === 'article'
          ? t('Какой артикль?', 'Which article?')
          : kind === 'pair'
            ? t(
                'Впишите оба слова через пробел',
                'Type both words separated by a space'
              )
            : prompt === '___'
              ? t('Как это по-нидерландски?', 'How do you say this in Dutch?')
              : t('Заполните пропуск', 'Fill the gap')
    screen.question = prompt === '___' ? cue : prompt
    screen.body =
      prompt === '___'
        ? t(
            'Как в карточке, включая артикль или предлог.',
            'Use the form on your card, including any article or preposition.'
          )
        : cue
    if (s.hinted && task.hint().initial)
      screen.body +=
        t(' Первая буква — ', ' First letter · ') + task.hint().initial
    screen.showInput = !s.choices
    if (s.choices)
      for (const option of s.choices) add(option, () => s.answer(option))
    else add(t('Проверить', 'Check'), () => s.answer(), true, !s.input.trim())
    if (!s.hinted && !s.retry && !s.choices) add(t('Подсказка', 'Hint'), s.hint)
    if (!s.retry) {
      add(t('Показать ответ', 'Show answer'), () => s.explain('revealed'))
      add(t('Не проходили', 'Not covered yet'), () => s.explain('skipped'))
    } else add(t('Пропустить повтор', 'Skip retry'), s.next)
  } else {
    const neutral = s.mark === 'skipped' || s.mark === 'disputed'
    screen.heading = neutral
      ? t('Без оценки', 'Unscored')
      : s.mark === 'right'
        ? t('Верно!', 'Correct!')
        : s.mark === 'corrected'
          ? t('Теперь верно!', 'That’s right now!')
          : s.mark === 'typo'
            ? t('Проверьте написание', 'Check the spelling')
            : t('Разберём ответ', 'Let’s look at the answer')
    if (!neutral) {
      screen.solution = s.solution
      screen.body = task.reveal().why
      if (s.input && s.needsWork)
        screen.rows.push(t('Ваш ответ — ', 'Your answer · ') + s.input)
    }
    if (s.needsWork && !s.retry)
      add(t('Попробовать ещё раз', 'Try again'), s.repeat, true)
    add(
      last ? t('Итоги', 'Results') : t('Далее', 'Next'),
      s.next,
      !actions.length
    )
    if (s.needsWork && !s.retry && s.input)
      add(t('Мой вариант тоже подходит', 'My answer also fits'), () =>
        s.explain('disputed')
      )
  }
  if (s.error) {
    actions.length = 0
    screen.body = t(
      'Не удалось сохранить результат на устройстве.',
      'Could not save your result on this device.'
    )
    add(t('Повторить сохранение', 'Retry saving'), s.resend, true)
  }
  return screen
}
