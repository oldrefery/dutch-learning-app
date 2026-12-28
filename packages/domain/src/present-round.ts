import type { LearningScope } from './learning-scope'
import {
  presentAnswer,
  presentDeck,
  type PresentTask,
  type PresentMaterial,
  type PresentEvent,
} from './present-practice'
import type { PresentHistory } from './present-history'
import { toLocalDateKey } from './review-insights'

import { answerMarks, type AnswerMark } from './answer-correction'
const fresh = {
  marks: [] as AnswerMark[],
  hint: false,
  wrong: false,
  feedback: '' as '' | 'right' | 'corrected' | 'revealed' | 'helped',
}
const initial = {
  ...fresh,
  busy: true,
  offline: false,
  error: false,
  index: 0,
  correct: 0,
  fixed: 0,
  deck: [] as PresentTask[],
}
export class PresentRound {
  private state = initial
  private listeners = new Set<() => void>()
  private started = false
  private session: string
  constructor(
    private store: PresentHistory,
    private scope: LearningScope,
    private material: PresentMaterial,
    private platform: PresentEvent['platform'],
    private uuid: () => string
  ) {
    this.session = uuid()
  }
  snapshot = () => this.state
  subscribe = (f: () => void) => {
    this.listeners.add(f)
    return () => {
      this.listeners.delete(f)
    }
  }
  private update(change: Partial<typeof initial>) {
    this.state = { ...this.state, ...change }
    this.listeners.forEach(f => f())
  }
  async start() {
    if (this.started) return
    this.started = true
    try {
      const { online, history } = await this.store.load()
      const deck = presentDeck(
        this.scope,
        this.material,
        history,
        toLocalDateKey(new Date()),
        online
      )
      await this.show(deck, 0, !online)
    } catch {
      this.update({ error: true, busy: false })
    }
  }
  private async record(q: PresentTask, result: PresentEvent['result']) {
    await this.store.record({
      id: this.uuid(),
      day: toLocalDateKey(new Date()),
      session: this.session,
      goal: q.item.id,
      stage: q.stage,
      result,
      platform: this.platform,
    })
    this.store.flush()
  }
  private async show(deck: PresentTask[], index: number, offline: boolean) {
    if (deck[index]?.stage === 'reserve')
      await this.record(deck[index], 'opened')
    const q = deck[index]
    const learning =
      q?.stage === 'learn' &&
      q.item.kind !== 'prep' &&
      (this.scope.topics[q.item.kind === 'word' ? 'spelling' : 'present'] ===
        1 ||
        this.scope.topics.spelling !== 2)
    if (learning) await this.record(q, 'hint')
    this.update({ ...fresh, deck, index, busy: false, offline, hint: learning })
  }
  async next() {
    const { busy, feedback, deck, index, offline } = this.state
    if (busy || !feedback) return
    this.update({ busy: true })
    try {
      await this.show(deck, index + 1, offline)
    } catch {
      this.update({ error: true, busy: false })
    }
  }
  async submit(value: string | null) {
    const { deck, index, busy, feedback, hint, wrong, correct, fixed } =
      this.state
    const q = deck[index]
    if (
      !q ||
      busy ||
      feedback ||
      value?.trim() === '' ||
      (value === null && hint)
    )
      return
    this.update({ busy: true })
    try {
      if (value === null) {
        await this.record(q, 'hint')
        this.update({ hint: true })
      } else if (presentAnswer(q, value)) {
        await this.record(q, wrong ? 'corrected' : 'right')
        this.update({
          feedback: hint ? 'helped' : wrong ? 'corrected' : 'right',
          correct: correct + Number(!wrong && !hint),
          fixed: fixed + Number(wrong && !hint),
        })
      } else if (!wrong) {
        await this.record(q, 'wrong')
        this.update({ wrong: true })
      } else {
        await this.record(q, 'revealed')
        const start = q.prompt.indexOf('___')
        const line = q.prompt.replace('___', q.item.answer)
        const marks = /\S\s+\S/u.test(value.trim())
          ? answerMarks(value, line)
          : answerMarks(value, q.item.answer).map(m => ({
              start: start + m.start,
              end: start + m.end,
            }))
        this.update({ feedback: 'revealed', marks })
      }
    } catch {
      this.update({ error: true })
    } finally {
      this.update({ busy: false })
    }
  }
}

export function presentView(
  scope: LearningScope,
  s: ReturnType<PresentRound['snapshot']>
) {
  const t = (ru: string, en: string) => (scope.language === 'ru' ? ru : en)
  const q = s.deck[s.index]
  const weekly = s.deck[0]?.stage === 'reserve'
  const choice = s.hint || (q?.item.kind === 'prep' && q.stage === 'learn')
  const instruction =
    q?.item.kind === 'prep'
      ? t('Вставьте предлог', 'Fill in the preposition')
      : q?.item.kind === 'verb'
        ? t('Впишите форму глагола', 'Enter the verb form') +
          ' · ' +
          q.item.head
        : t('Впишите одно слово', 'Enter one word')
  const labels = {
    right: t('Верно!', 'Correct!'),
    helped: t('Верно с подсказкой', 'Correct with help'),
    corrected: t('Вы исправили ответ', 'You corrected it'),
    revealed: t('Разберём ответ', 'Check the answer'),
  }
  return {
    title: weekly
      ? t('Проверка через неделю', 'One week later')
      : t('Настоящее время', 'Present tense'),
    q,
    positive: ['right', 'corrected', 'helped'].includes(s.feedback),
    choice,
    instruction,
    progress: s.index + 1 + ' / ' + s.deck.length,
    status: s.error
      ? t(
          'Не удалось сохранить или прочитать урок. Вернитесь к выбору заданий.',
          'Lesson storage unavailable. Return to practice.'
        )
      : !s.deck.length
        ? s.busy
          ? t('Готовим урок…', 'Preparing…')
          : t(
              'Для выбранных тем пока нет заданий. Можно повторить карточки.',
              'No matching tasks yet. Try reviewing your cards.'
            )
        : !q
          ? t('Урок завершён', 'Lesson complete')
          : '',
    result:
      t('С первой попытки без подсказки', 'First try without help') +
      ' · ' +
      s.correct +
      ' / ' +
      s.deck.length,
    fixed: t('Исправлено самостоятельно', 'Self-corrected') + ' · ' + s.fixed,
    reserve: weekly
      ? ''
      : t('Новой недельной проверки пока нет.', 'No new weekly check yet.'),
    offline: s.offline
      ? t(
          'Нет связи. Ответы сохраняются на этом устройстве.',
          'Offline. Answers are saved on this device.'
        )
      : '',
    feedback: s.feedback
      ? labels[s.feedback]
      : s.wrong
        ? t(
            'Попробуйте ещё раз. Проверьте пропуск.',
            'Check the gap and try again.'
          )
        : '',
    sentence: q?.prompt.replace('___', s.feedback ? q.item.answer : '…'),
    spoken: q?.prompt.replace(
      '___',
      s.feedback ? q.item.answer : '[ontbrekend woord]'
    ),
    check: t('Проверить', 'Check answer'),
    hint: t('Показать варианты', 'Show options'),
    back: t('К выбору заданий', 'Choose another practice'),
    next:
      s.index + 1 === s.deck.length
        ? t('Итоги', 'Results')
        : t('Дальше', 'Next'),
  }
}
