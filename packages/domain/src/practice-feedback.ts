import type { PrepositionPracticeState } from './preposition-progress'
import type { prepositionResults } from './preposition-session'

type Result = NonNullable<PrepositionPracticeState['active']>['result']

export const practiceProblems = {
  read: {
    message:
      'We couldn’t load your saved practice. Retry to pick up where you left off.',
    action: 'Retry loading',
  },
  changed: {
    message:
      'Practice changed elsewhere. Reload the latest saved progress to continue.',
    action: 'Reload practice',
  },
  write: {
    message:
      'This step wasn’t saved on this device. Retry before leaving to keep your progress.',
    action: 'Retry saving',
  },
  answer: {
    message:
      'Your answer hasn’t been saved on this device. Retry before leaving. You don’t need to answer again.',
    action: 'Retry saving',
  },
}

export const practiceSyncPending =
  'Saved on this device. Sync is pending. You can keep practising.'

export const hintNotice =
  'Choose an option. This answer will count as assisted.'
export const hintHelp = 'Showing options counts as using a hint.'

export function practiceMethod(
  method: NonNullable<Result>['method'],
  language: 'en' | 'ru' = 'en'
) {
  if (language === 'ru')
    return method === 'typed'
      ? 'Без подсказки.'
      : method === 'hint'
        ? 'С подсказкой.'
        : ''
  if (method === 'typed') return 'Answered without a hint.'
  if (method === 'hint') return 'Answered with a hint.'
  return ''
}

export function recallBreakdown(
  summary: ReturnType<typeof prepositionResults>,
  language: 'en' | 'ru' = 'en'
) {
  const lines = []
  if (summary.typedTotal)
    lines.push(
      language === 'ru'
        ? `Без подсказок · ${summary.typed} из ${summary.typedTotal} верно`
        : `Without hints · ${summary.typed} of ${summary.typedTotal} correct`
    )
  if (summary.hinted)
    lines.push(
      language === 'ru'
        ? `С подсказкой · ${summary.hintedCorrect} из ${summary.hinted} верно`
        : `With hints · ${summary.hintedCorrect} of ${summary.hinted} correct`
    )
  return lines
}
