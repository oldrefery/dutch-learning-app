import { answerMarks, gapMarks, type AnswerMark } from '../answer-correction'
import { recommendation } from './recommendation'
import type { TeacherSession } from './session'
import type { TeacherRequest } from './lesson'

export const teacherFocus = [
  'mixed',
  'mistakes',
  'fresh',
  'recall',
  'grammar',
  'context',
  'translate',
  'compose',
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
          'Предлоги и выражения',
          'Перевод предложений',
          'Своё предложение',
        ]
      : [
          'Choose for me',
          'My mistakes',
          'Recent words',
          'Recall from translation',
          'Grammar',
          'Prepositions and expressions',
          'Translate sentences',
          'Write your own sentence',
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
    marks: [] as AnswerMark[],
    rows: [] as string[],
    actions,
    showInput: false,
    longAnswer: false,
    label: '',
    issue: undefined as
      { before: string; focus: string; after: string } | undefined,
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
    screen.body =
      s.request.focus === 'translate' || s.request.focus === 'compose'
        ? t(
            'Для предложений нужны слова с проверенным значением и знакомой грамматикой. Выберите другую коллекцию или тему.',
            'Sentence exercises need a verified meaning and familiar grammar. Try another collection or focus.'
          )
        : s.request.focus === 'context'
          ? t(
              'Попробуйте коллекцию с выражениями или глаголами с предлогом. Уже показанные слова вернутся в другой день.',
              'Try a collection with phrases or verbs with prepositions. Words seen today can return another day.'
            )
          : t(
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
          : reason === 'fresh' ||
              s.request.focus === 'fresh' ||
              (s.step?.fresh && !s.firstReview)
            ? t('Закрепим новые слова', 'Practise your new words')
            : t('Потренируем ваши слова', 'Practise your words')
    screen.body =
      s.step?.format === 'choice'
        ? t('Начнём с выбора ответа.', 'Start by choosing an answer.')
        : t(
            'Сначала попробуйте по памяти. Подсказку можно открыть в любой момент.',
            'Start from memory. Ask for a hint whenever you need one.'
          )
    if (s.writingCount) {
      screen.rows.push(
        t('Заданий с предложениями · ', 'Sentence tasks · ') + s.writingCount
      )
      if (s.step?.writing)
        screen.body =
          s.step.writing === 'compose'
            ? t(
                'Используйте слово из своей коллекции в короткой фразе.',
                'Use a word from your collection in a short sentence.'
              )
            : t(
                'Переводите целые предложения. Если слово не вспоминается, откройте подсказку.',
                'Translate complete sentences. Ask for a hint if you need the word.'
              )
    }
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
  if (s.phase === 'setup' || s.phase === 'empty') {
    const why = recommendation(s, t)
    screen.rows.push(...why.lines)
    if (why.pause) add(why.pause.label, why.pause.run)
    if (why.undo) add(why.undo.label, why.undo.run)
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
    if (s.deferred.length) {
      screen.heading = t('Остались отложенные ответы', 'Answers to revisit')
      screen.rows.push(
        t(
          'Черновики доступны до выхода из занятия, максимум 24 часа.',
          'Drafts last until you leave the lesson, up to 24 hours.'
        )
      )
      for (const i of s.deferred) {
        add(
          t('Вернуться к ответу', 'Resume answer') + ' · ' + (i + 1),
          () => s.resume(i),
          true
        )
        add(t('Удалить ответ', 'Delete answer') + ' · ' + (i + 1), () =>
          s.remove(i)
        )
      }
    }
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
  if (s.writing && !s.error) {
    const { task: q, text: l } = s.writing.view
    if (!q) return screen
    screen.heading = q.title
    screen.question = q.prompt
    screen.label = q.label
    screen.longAnswer = true
    screen.showInput = q.editable
    screen.issue = q.issue ?? undefined
    screen.body = [q.advice, q.hint, q.status, q.note, q.rule, q.example]
      .filter(Boolean)
      .join(' ')
    if (q.answer) {
      const accepted =
        s.writing.item.checked?.verdict === 'accept' &&
        s.writing.item.done !== 'disputed'
      screen.solution = accepted ? q.draft.trim() : q.answer
      if (
        accepted &&
        !s.writing.round.tasks[0].sample.includes(screen.solution)
      )
        screen.rows.push(t('Образец · ', 'Sample · ') + q.answer)
    }
    if (!q.done) {
      const local = s.request.localOnly
      screen.rows.push(
        local
          ? t(
              'Сверяем с образцом на устройстве. Для проверки других вариантов нужен полный доступ.',
              'This device checks the sample answer. Full access is needed to evaluate other versions.'
            )
          : l.privacy
      )
      if (!q.editable && !s.busy && !q.issue) screen.rows.push(q.draft)
      const retry =
        s.writing.item.checked?.verdict === 'defer' &&
        s.writing.item.checked.reason === 'unavailable'
      if (local && retry)
        screen.body = t(
          'Ответ отличается от образца. Без оценки. Можно изменить ответ или посмотреть образец.',
          'Your answer differs from the sample. No score. Edit your answer or see the sample.'
        )
      if (s.writing.privateInput)
        screen.body = t(
          'Уберите контактные данные, ссылку или длинный номер. Ответ не отправлен.',
          'Remove contact details, links or long numbers. Nothing was sent.'
        )
      if (!local || !retry)
        add(
          s.busy
            ? l.busy
            : retry
              ? t('Повторить проверку', 'Retry check')
              : l.check,
          () => s.write('check'),
          true,
          s.writing.privateInput || (!q.canCheck && !retry)
        )
      if (q.hintAvailable) add(l.hint, () => s.write('hint'))
      add(l.reveal, () => s.write('revealed'))
      add(l.skip, () => s.write('skipped'))
      if (!local && !s.returning && !s.writing.item.attempt) {
        if (q.later && !s.writing.privateInput) add(l.later, s.defer)
        screen.rows.push(l.retention)
      }
    } else {
      add(
        last || s.returning ? t('Итоги', 'Results') : t('Далее', 'Next'),
        s.next,
        true
      )
    }
    if (q.showWhy)
      add(q.why ? t('Скрыть объяснение', 'Hide explanation') : l.why, () =>
        s.write('why')
      )
    if (q.canDispute) add(l.dispute, () => s.write('disputed'))
    return screen
  }
  if (s.review && !s.error) {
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
  if ((s.writing || s.review) && s.error) {
    screen.heading = t('Результат не сохранён', 'Result not saved')
  } else if (s.phase === 'answer') {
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
        ? (task.front.answerFormat ??
          t(
            'Как в карточке, включая артикль или предлог.',
            'Use the form on your card, including any article or preposition.'
          ))
        : cue
    if (s.hinted && task.hint().initial)
      screen.body +=
        t(' Первая буква — ', ' First letter · ') + task.hint().initial
    if (s.retryMessage) screen.body = s.retryMessage + ' ' + screen.body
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
      if (s.input && s.needsWork) {
        screen.rows.push(t('Ваш ответ — ', 'Your answer · ') + s.input)
        const { answers } = task.reveal()
        if (answers.length === 1) {
          const fields = answers[0]
          if (prompt === '___')
            screen.marks = answerMarks(s.input, screen.solution)
          else if (fields.length === 1)
            screen.marks = gapMarks(prompt, screen.solution)
          else {
            const words = s.input.trim().split(/\s+/u)
            const line =
              words.length === fields.length
                ? words.reduce(
                    (text, v) => text.replace('___', () => v),
                    prompt
                  )
                : s.input
            screen.marks = answerMarks(line, screen.solution)
          }
        }
      }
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
