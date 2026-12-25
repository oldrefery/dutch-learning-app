import type { LearningScope } from '../learning-scope'
import {
  sentenceHints,
  sentencePrompt,
  type SentenceResult,
} from '../sentence-check'
import type { WritingRound } from './writing'

const translations = {
  right: ['Сразу самостоятельно', 'First try'],
  corrected: ['Самостоятельно исправлено', 'Self-corrected'],
  helped: ['С подсказкой', 'With help'],
  revealed: ['Разобрали ответ', 'Sample reviewed'],
  skipped: ['Пропущено', 'Skipped'],
  disputed: ['Проверка оспорена · без оценки', 'Disputed · no score'],
  unchecked: ['Без оценки', 'Not graded'],
  pending: ['Проверка отложена', 'Check later'],
  input: [
    'Введите короткий однозначный ответ.',
    'Enter a short, unambiguous answer.',
  ],
  uncertain: [
    'Не удалось уверенно оценить ответ.',
    'The answer could not be graded confidently.',
  ],
  expired: [
    'Условия изменились. Вернитесь к темам.',
    'Settings changed. Return to topics.',
  ],
  limit: ['Достигнут лимит онлайн-проверок.', 'Online check limit reached.'],
  duplicate: [
    'Эта попытка уже отправлена.',
    'This attempt has already been sent.',
  ],
  unavailable: ['Онлайн-проверка недоступна.', 'Online checking unavailable.'],
}
function feedback(r: SentenceResult | undefined, l: LearningScope['language']) {
  if (!r) return ''
  if (r.verdict === 'accept')
    return r.note
      ? sentenceHints[r.note][l]
      : l === 'ru'
        ? 'Верно!'
        : 'Correct!'
  if (r.verdict === 'defer')
    return (
      translations[r.reason][l === 'ru' ? 0 : 1] + ' ' + sentenceHints.defer[l]
    )
  return sentenceHints[r.verdict === 'retry' ? r.skill : 'target'][l]
}

export function writingView(round: WritingRound, scope: LearningScope) {
  const { items, index, busy, error } = round.snapshot()
  const q = round.tasks[index],
    s = items[index],
    l = scope.language
  const ru = l === 'ru'
  const t = (a: string, b: string) => (ru ? a : b)
  const tr = (key: keyof typeof translations) => translations[key][ru ? 0 : 1]
  const text = {
    back: t('К темам', 'Back to topics'),
    summary: t('Итоги занятия', 'Session summary'),
    check:
      s?.checked && !s.done
        ? t(
            'Измените ответ для повторной проверки',
            'Edit your answer to check again'
          )
        : t('Проверить', 'Check'),
    busy: t('Проверяем…', 'Checking…'),
    hint: t('Подсказка', 'Hint'),
    sample: t('Один из вариантов', 'One possible answer'),
    reveal: t('Показать образец', 'Show a sample'),
    why: t('Почему так?', 'Why?'),
    next: t('Дальше', 'Continue'),
    skip: t('Пропустить', 'Skip'),
    dispute: t('Оспорить проверку', 'Dispute this check'),
    later: t('Проверить позже', 'Check later'),
    remove: t('Удалить ответ', 'Delete answer'),
    resume: t('Вернуться к ответу', 'Resume answer'),
    retention: t(
      'Отложенный ответ остаётся в памяти только до выхода из занятия, максимум 24 часа.',
      'A deferred answer stays in memory until you leave the session, up to 24 hours.'
    ),
    privacy: t(
      'Новые варианты проверяет Gemini. Не вводите личные данные.',
      'Gemini checks new answers. Avoid personal details.'
    ),
    error: error
      ? t('Не удалось сохранить результат.', 'Could not save result.')
      : '',
  }
  const outcome = (item: (typeof items)[number]) =>
    item.done === 'corrected' && item.metTargetLater
      ? t('Цель выполнена со следующей попытки', 'Target met on retry')
      : tr(item.done ?? 'pending')
  const summary = items.map((item, i) => ({
    i,
    pending: !!item.pendingUntil,
    label: i + 1 + ' · ' + round.tasks[i].word + ' — ' + outcome(item),
  }))
  if (!q || !s) return { text, summary }
  const p = sentencePrompt(q.task)
  const reverse = p.mode === 'understand'
  const compose = p.mode === 'compose'
  const target = p.required
  const checked = s.checked
  const review = s.done === 'revealed' || checked?.verdict === 'accept'
  const maxed = s.attempt >= 3
  const later =
    !busy &&
    !maxed &&
    !!s.answer.trim() &&
    (!checked ||
      (checked.verdict === 'defer' && checked.reason === 'unavailable'))
  const title = compose
    ? t('Составьте короткое предложение', 'Write a short sentence')
    : reverse
      ? t('Переведите на русский', 'Translate into English')
      : t('Переведите на нидерландский', 'Translate into Dutch')
  const word = q.word + ' · ' + q.gloss
  const prompt = p.source ?? word
  const advice = target && !compose ? t('Используйте ', 'Use ') + word : ''
  const note =
    s.done === 'disputed'
      ? tr('disputed')
      : s.done
        ? outcome(s)
        : maxed
          ? t('Разберём образец?', 'Review the sample?')
          : ''
  const hint = s.help === 1 && !review && !s.why ? (target ? q.rule : word) : ''
  const explain = s.why
  const example = reverse ? [q.meaning] : [...q.sample]
  const answer = review ? example.join(' / ') : ''
  const status = busy
    ? text.busy
    : s.done === 'disputed' || s.done === 'skipped'
      ? ''
      : feedback(checked, l)
  const issue =
    checked?.verdict === 'retry' && !s.done
      ? {
          before: s.answer.slice(0, checked.start),
          focus: s.answer.slice(checked.start, checked.end),
          after: s.answer.slice(checked.end),
        }
      : null
  return {
    text,
    summary,
    task: {
      index,
      progress: index + 1 + ' / ' + items.length,
      title,
      prompt,
      advice,
      label: reverse
        ? t('Ваш перевод', 'Your translation')
        : t('Ваш ответ на нидерландском', 'Your answer in Dutch'),
      sourceLang: compose || reverse ? 'nl' : l,
      lang: p.output,
      draft: s.answer,
      status,
      issue,
      answer,
      note,
      hint,
      why: s.why,
      rule: explain ? q.rule : '',
      example: s.why ? q.other : '',
      done: !!s.done,
      editable: !s.done && !busy && !maxed,
      busy,
      canCheck: !s.done && !busy && !maxed && !checked && !!s.answer.trim(),
      canDispute:
        !!checked &&
        checked.verdict !== 'defer' &&
        s.done !== 'disputed' &&
        s.done !== 'skipped',
      hintAvailable: !s.done && !s.help && !busy && !maxed && !s.why && !target,
      later: !s.done && later,
      showWhy: !busy && s.done !== 'skipped',
      showSample: !!s.done && !!answer,
    },
  }
}
