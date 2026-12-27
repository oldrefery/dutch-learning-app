import { prepositionThemeLabels } from './preposition-catalog'
import { hintHelp, hintNotice, practiceSyncPending } from './practice-feedback'
import { spellingSchedule } from './spelling-history'
import type { LearningScope } from './learning-scope'
export type PracticeLanguage = LearningScope['language']
export function practiceLabels(language: PracticeLanguage = 'en') {
  const ru = language === 'ru'
  return {
    intro: ru
      ? 'Выберите, что хотите потренировать.'
      : 'Practise with words from your collections.',
    choose: {
      articles: ru ? 'Выберите артикль' : 'Choose the article',
      prepositions: ru ? 'Выберите предлог' : 'Choose the preposition',
    },
    title: ru ? 'Практика нидерландского' : 'Dutch practice',
    today: ru ? 'Практика на сегодня' : "Today's practice",
    review: ru ? 'К повторению' : 'Back to review',
    collections: ru ? 'К коллекциям' : 'Back to collections',
    grammar: ru ? 'Грамматика' : 'Grammar',
    skills: ru
      ? 'Слова из моих коллекций'
      : 'Use words from your collections to practise a specific skill.',
    articles: ru ? 'Артикли de и het' : 'Practise de and het',
    prepositions: ru ? 'Предлоги' : 'Practise prepositions',
    spelling: ru ? 'Правописание' : 'Practise spelling',
    quick: ru ? 'У меня 5 минут' : 'I have 5 minutes',
    mistakes: ru ? 'Мои ошибки' : 'My mistakes',
    check: ru ? 'Проверить' : 'Check answer',
    show: ru ? 'Показать ответ' : 'Show answer',
    next: ru ? 'Дальше' : 'Next question',
    results: ru ? 'Итоги' : 'See results',
    back: ru ? 'К выбору заданий' : 'Choose another practice',
    answer: ru ? 'Ответ на нидерландском' : 'Your Dutch answer',
    correct: ru ? 'Верно!' : 'Correct.',
    incorrect: ru ? 'Неверно.' : 'Incorrect.',
    question: (index: number, total: number) =>
      ru ? `Задание ${index} из ${total}` : `Question ${index} of ${total}`,
    leave: ru ? 'Выйти без сохранения' : 'Leave without saving',
    retry: ru ? 'Повторить синхронизацию' : 'Retry sync',
    pending: ru
      ? 'Результаты сохранены на устройстве. Можно продолжать, пока идёт синхронизация.'
      : practiceSyncPending,
    emptyPractice: ru
      ? 'Для этой тренировки пока нет подходящих слов.'
      : 'No saved words match this practice yet.',
    restart: ru ? 'Ещё раз' : 'Start another practice',
    week: ({
      first,
      total,
      afterWeek,
    }: {
      first: number
      total: number
      afterWeek: number
    }) =>
      ru
        ? `Те же слова · сразу ${first}/${total}, через неделю ${afterWeek}/${total}`
        : `On the same words after a week · ${first}/${total} at first, ${afterWeek}/${total} after a week`,
    score: (n: number, total: number) =>
      ru ? `Верно · ${n} из ${total}` : `${n} of ${total} correct`,
  }
}

export type AnswerFormat = { answer: string; withPreposition?: boolean }
export function answerInstruction(
  q: AnswerFormat,
  language: PracticeLanguage = 'en'
) {
  const ru = language === 'ru'
  const article = /^(?:de|het)\s/iu.test(q.answer)
  if (q.withPreposition && article)
    return ru
      ? 'Впишите слово с артиклем и предлогом'
      : 'Include the article and the fixed preposition'
  if (q.withPreposition)
    return ru
      ? 'Впишите сочетание с предлогом'
      : 'Include the fixed preposition'
  if (article)
    return ru
      ? q.answer.split(/\s+/u).length === 2
        ? 'Впишите слово с артиклем'
        : 'Впишите выражение с артиклем'
      : 'Include the article'
  if (q.answer.includes(' '))
    return ru ? 'Впишите выражение целиком' : 'Type the complete expression'
  return ru ? 'Впишите одно слово' : 'Type one word'
}
export function spellingHelp(
  q: AnswerFormat,
  language: PracticeLanguage = 'en'
) {
  const count = q.answer.split(/\s+/u).length
  const length =
    count > 1
      ? (language === 'ru' ? ' · Слов в ответе — ' : ' · Word count — ') + count
      : ''
  return answerInstruction(q, language) + length
}
export function spellingLabels(language: PracticeLanguage = 'en') {
  const ru = language === 'ru'
  return {
    ...practiceLabels(language),
    saveError: ru
      ? 'Не удалось сохранить историю правописания на устройстве.'
      : 'Couldn’t save spelling history on this device.',
    syncError: ru
      ? 'История правописания ещё не синхронизирована.'
      : 'Spelling history hasn’t synced yet.',
    retrySave: ru ? 'Сохранить ещё раз' : 'Retry saving history',
    more: ru ? 'Показать ещё' : 'Show more',
    schedule: ru
      ? 'После ошибки повторите слово через 1, 3 и 7 дней. Ошибка или просмотр ответа запускают отсчёт заново. Дополнительные попытки в тот же день его не меняют.'
      : spellingSchedule,
    detail: (m: {
      status: string
      passed: number
      missed: number
      lastMiss: string
    }) =>
      ru
        ? `${m.status} · ${m.passed}/3 · Ошибок — ${m.missed} · Последняя ошибка ${m.lastMiss}`
        : `${m.status} · ${m.passed}/3 · ${m.missed} ${m.missed === 1 ? 'miss' : 'misses'} · Last miss ${m.lastMiss}`,
    heading: ru ? 'Правописание' : 'Spelling',
    intro: ru
      ? 'До пяти слов или выражений. Расписание повторений не изменится.'
      : 'Write up to five words or expressions. This won’t change your review schedule.',
    empty: ru
      ? 'Добавьте слово с переводом, чтобы начать.'
      : 'Add a word with a translation to start practising.',
    accents: ru
      ? 'Диакритика важна. Регистр, лишние пробелы и пунктуация не влияют на оценку.'
      : 'Accents count. Capitalization, extra spaces and punctuation are ignored.',
    topic: ru ? 'Выбрать тему' : 'Choose a topic',
    again: ru ? 'Повторить ошибки' : 'Practise mistakes',
    due: ru ? 'Пора повторить' : 'Practise due',
    early: ru ? 'Повторить раньше' : 'Practise early',
    nextWord: ru ? 'Следующее слово' : 'Next word',
  }
}

export function prepositionLabels(language: PracticeLanguage = 'en') {
  const ru = language === 'ru'
  return {
    ...practiceLabels(language),
    loading: ru ? 'Готовим задания…' : 'Loading your practice…',
    add: (expression: string) =>
      ru
        ? `Добавить «${expression}» в коллекцию`
        : `Add “${expression}” to a collection`,
    mine: ru ? 'Мои выражения' : 'My expressions',
    topic: ru ? 'Пример по теме' : 'Topic example',
    context: ru ? 'Новый контекст' : 'New context',
    noTasks: ru
      ? 'Для текущих тем пока нет подходящих заданий.'
      : 'No exercises match your topics yet.',
    count: (n: number) =>
      ru
        ? n
          ? `Подходящих выражений в коллекциях — ${n}`
          : 'В коллекциях пока нет подходящих выражений. Выберите тему.'
        : n
          ? `${n} personal ${n === 1 ? 'expression' : 'expressions'} available.`
          : 'No matching expressions in your collections yet. Try a topic.',
    practise: ru ? 'Тренировать свои выражения' : 'Practise my expressions',
    more: ru ? 'Добавить примеры по теме' : 'Add examples by topic',
    chooseTopic: ru ? 'Выбрать тему' : 'Choose a topic',
    themes: ru
      ? {
          travel: 'Путешествия',
          work: 'Работа',
          'daily-life': 'Повседневная жизнь',
        }
      : prepositionThemeLabels,
    again: ru ? 'Ещё раз' : 'Practise again',
    listen: ru ? 'Прослушать предложение' : 'Listen to sentence',
    type: ru ? 'Впишите предлог' : 'Your preposition',
    hintHelp: ru ? 'Показ вариантов засчитывается как подсказка.' : hintHelp,
    hintNotice: ru
      ? 'Выберите предлог. Ответ будет засчитан с подсказкой.'
      : hintNotice,
    options: ru ? 'Показать варианты' : 'Show options',
  }
}
