import type { TeacherSession } from './session'
import type { TeacherSkill } from './facts'
import type { TeacherReason } from './selection'

type Translate = (ru: string, en: string) => string

export function recommendation(s: TeacherSession, t: Translate) {
  const topic: Record<TeacherSkill, string> = {
    recall: t('Вспоминание по переводу', 'Recall from translation'),
    spelling: t('Правописание', 'Spelling'),
    preposition: t('Предлоги', 'Prepositions'),
    article: t('Артикли', 'Articles'),
    usage: t('Слова в контексте', 'Words in context'),
  }
  const why: Record<TeacherReason, string> = {
    priority: t(
      'После узнавания эта тема вызвала трудности в разные дни. Проверим её ещё раз.',
      'This skill was difficult on different days after recognition. Let’s check it again.'
    ),
    correction: t(
      'Пришло время проверить задание из работы над ошибками.',
      'A follow-up from your mistakes is due.'
    ),
    recall: t(
      'В разные дни вы выбирали правильный перевод. Теперь попробуйте вспомнить слово без вариантов.',
      'You chose the right translation on separate days. Try recalling the word without options.'
    ),
    review: t(
      'Пришёл срок повторения этой карточки.',
      'This card is due for review.'
    ),
    grammar: t(
      'Пора вернуться к знакомой грамматической теме.',
      'It’s time to revisit a familiar grammar topic.'
    ),
    retry: t(
      'В прошлый раз ответ не совпал с образцом. Попробуем ещё раз.',
      'Your previous answer differed from the sample. Let’s try again.'
    ),
    support: t(
      'В прошлый раз была подсказка или выбор ответа. Попробуем без них.',
      'You had help or options last time. Try without them.'
    ),
    fresh: t(
      'Вы добавили это слово за последнюю неделю. Закрепим его в коротком задании.',
      'You added this word in the last week. Practise it in a short exercise.'
    ),
    practice: t(
      'Проверим один навык на словах из вашей коллекции.',
      'Practise one skill using your own words.'
    ),
    familiar: t(
      'Уже получалось без помощи. Проверим, что запомнилось.',
      'You managed this unaided before. Let’s see what stuck.'
    ),
  }
  const lines: string[] = []
  const first = s.step
  if (first && s.phase === 'setup') {
    if (s.gentle)
      lines.push(
        t(
          'После перерыва начнём с короткого занятия.',
          'A shorter lesson to ease back in after a break.'
        )
      )
    const reason =
      s.request.focus === 'fresh' ||
      (first.fresh && first.reason === 'review' && !s.firstReview)
        ? 'fresh'
        : first.reason
    lines.push(topic[first.skill] + ' · ' + why[reason])
    if (s.freshCount)
      lines.push(
        t(
          'Закрепим добавленные сегодня слова · ',
          'Words added today to practise · '
        ) + s.freshCount
      )
  }
  if (s.mixed && s.paused.length)
    lines.push(
      t(
        'До завтра на этом устройстве отложены темы',
        'Paused until tomorrow on this device'
      ) +
        ' · ' +
        s.paused.map(skill => topic[skill]).join(', ')
    )
  if (s.pauseFailed)
    lines.push(
      t(
        'Не удалось прочитать или сохранить отложенные темы.',
        'Could not read or save paused topics.'
      )
    )
  return {
    lines,
    pause:
      s.mixed && first && s.phase === 'setup'
        ? {
            label:
              t('Отложить до завтра', 'Pause until tomorrow') +
              ' · ' +
              topic[first.skill],
            run: () => s.changePause(first.skill),
          }
        : undefined,
    undo:
      s.mixed && s.paused.length
        ? {
            label: t('Вернуть отложенные темы', 'Restore paused topics'),
            run: () => s.changePause('reset'),
          }
        : undefined,
  }
}
