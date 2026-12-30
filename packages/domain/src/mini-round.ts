import { weeklyLabel, type WeeklyOffer } from './grammar/weekly'
import { meaningRetry } from './recall-cue'
import { answerMarks } from './answer-correction'
import { PracticeClock } from './grammar/activity'
import { gapEvidence } from './grammar/evidence'
import type { LearningScope } from './learning-scope'
import type { MiniHistory, MiniEvent } from './mini-history'
import {
  acceptsWholeLine,
  gradeMini,
  miniDeck,
  type MiniTask,
} from './mini-lesson'
import type { GrammarWord } from './grammar/word'
import { toLocalDateKey } from './review-insights'

type Result = Exclude<MiniEvent['result'], 'wrong' | 'target' | 'unchecked'>
function fresh(q?: MiniTask) {
  return {
    order: [] as number[],
    inputs: q?.answers[0].map(() => '') ?? [],
    marks: [] as boolean[],
    attempt: 0,
    retryMessage: '',
    help: q?.scaffold ? 2 : 0,
    why: false,
    busy: false,
    error: false,
    done: undefined as Result | undefined,
  }
}
type State = ReturnType<typeof fresh> & {
  deck: MiniTask[]
  index: number
  results: Result[]
}
function ready(q: MiniTask, inputs: string[]) {
  return (
    inputs.every(v => v.trim()) ||
    Boolean(
      acceptsWholeLine(q) &&
      /\S\s+\S/u.test(inputs[0]?.trim()) &&
      inputs.slice(1).every(v => !v.trim())
    )
  )
}
export class MiniRound {
  readonly clock = new PracticeClock()
  private readonly session: string
  private state: State
  private listeners = new Set<() => void>()
  constructor(
    private history: Pick<MiniHistory, 'record'> & {
      expose?: (
        step: number,
        session: string,
        id: string,
        platform: MiniEvent['platform']
      ) => Promise<void> | undefined
    },
    private scope: LearningScope,
    w: GrammarWord | MiniTask[],
    private platform: MiniEvent['platform'],
    private uuid: () => string,
    active: readonly string[] = [],
    private beforeGrade?: (run: () => void) => Promise<void>
  ) {
    this.clock.touch()
    this.session = uuid()
    const deck = Array.isArray(w)
      ? w.slice(
          0,
          w.every(
            q => q.diagnostic && q.grammar && q.grammar.phase !== 'transfer'
          )
            ? 15
            : 4
        )
      : miniDeck(scope, w, active)
    this.state = { deck, index: 0, results: [], ...fresh(deck[0]) }
  }
  private exposed = new Set<number>()
  expose = () => {
    const { index } = this.state
    if (!this.state.deck[index]?.bank || this.exposed.has(index)) return
    this.exposed.add(index)
    void this.history
      .expose?.(index + 1, this.session, this.uuid(), this.platform)
      ?.catch(() => this.exposed.delete(index))
  }
  snapshot = () => this.state
  subscribe = (listen: () => void) => {
    this.listeners.add(listen)
    return () => {
      this.listeners.delete(listen)
    }
  }
  private update(change: Partial<State>) {
    this.clock.touch()
    this.state = { ...this.state, ...change }
    this.listeners.forEach(f => f())
  }
  edit(i: number, value: string) {
    const s = this.state
    if (s.busy || s.done || s.attempt >= 3 || s.inputs[i] === undefined) return
    this.update({
      retryMessage: '',
      inputs: s.inputs.map((v, k) => (i === k ? value : v)),
      marks: [],
    })
  }
  arrange(order: number[]) {
    const s = this.state
    const blocks = s.deck[s.index]?.blocks
    if (
      !blocks ||
      s.busy ||
      s.done ||
      s.attempt >= 3 ||
      new Set(order).size !== order.length ||
      order.some(i => !Number.isInteger(i) || !blocks[i])
    )
      return
    this.update({
      order,
      inputs: [order.map(i => blocks[i]).join(' ')],
      marks: [],
    })
  }
  hint = () => {
    const s = this.state
    if (!s.done && !s.busy && s.attempt < 3 && s.help < 3)
      this.update({ help: s.help + 1 })
  }
  explain = () => this.update({ why: !this.state.why })
  async submit(
    action: 'check' | 'revealed' | 'skipped' | 'disputed' = 'check',
    choice?: string
  ) {
    const s = this.state,
      q = s.deck[s.index]
    if (
      !q ||
      s.busy ||
      s.done === 'disputed' ||
      (s.done && action !== 'disputed') ||
      (!s.done && action === 'disputed')
    )
      return
    const inputs = choice === undefined ? s.inputs : [choice]
    const check = action === 'check'
    if (check && q.blocks && s.order.length !== q.blocks.length) return
    if (check && (s.attempt >= 3 || !ready(q, inputs))) return
    if (
      check &&
      q.prompt === '___' &&
      !q.grammar &&
      !q.choices &&
      inputs.length === 1
    ) {
      const retryMessage = meaningRetry(
        q.answers[0][0],
        inputs[0],
        q.equivalents,
        this.scope.language
      )
      if (retryMessage) {
        this.update({ inputs: [''], marks: [], retryMessage })
        return
      }
    }
    const marks = check ? gradeMini(q, inputs) : s.marks
    const attempt = s.attempt + Number(check)
    const result = !check
      ? action
      : !marks.every(Boolean)
        ? 'wrong'
        : s.help
          ? 'helped'
          : attempt > 1
            ? 'corrected'
            : 'right'
    this.clock.wait(true)
    this.update({ busy: true, inputs, error: false, retryMessage: '' })
    try {
      if (q.grammar && check && this.beforeGrade) {
        let current = false
        await this.beforeGrade(() => {
          current = true
        })
        if (!current) {
          this.update({ busy: false })
          return
        }
      }
      const event: MiniEvent = {
        id: this.uuid(),
        version: 1,
        session: this.session,
        step: s.index + 1,
        kind: q.kind,
        day: toLocalDateKey(new Date()),
        platform: this.platform,
        attempt,
        help: s.help,
        result,
        matched: marks.reduce(
          (mask, ok, i) => (ok ? mask | (1 << i) : mask),
          0
        ),
      }
      const activity = this.clock.take()
      await this.history.record(
        q.grammar
          ? { ...event, ...q.grammar, ...gapEvidence(q), ...activity }
          : event
      )
      this.update({
        busy: false,
        attempt,
        marks,
        done: result === 'wrong' ? undefined : result,
        why: result === 'revealed',
      })
    } catch {
      this.update({ busy: false, error: true })
    } finally {
      this.clock.wait(false)
    }
  }
  next = () => {
    const { done, index, deck, busy, results } = this.state
    if (!done || busy) return
    this.update({
      index: index + 1,
      results: [...results, done],
      ...fresh(deck[index + 1]),
    })
  }
}

export function miniView(p: LearningScope, s: State, weekly?: WeeklyOffer) {
  const t = (r: string, e: string) => (p.language === 'ru' ? r : e)
  const q = s.deck[s.index]
  const labels = {
    right: t('Сразу без подсказки', 'First try'),
    corrected: t('Исправлено самостоятельно', 'Self-corrected'),
    helped: t('С подсказкой', 'With help'),
    revealed: t('Разобрали ответ', 'Revealed'),
    skipped: t('Пропущено', 'Skipped'),
    disputed: t('Проверка отложена', 'Check deferred'),
  }
  const done = s.done
  const show = !!done && done !== 'skipped'
  const solved = s.marks.length > 0 && s.marks.every(Boolean)
  const canonical =
    q && show && s.marks.length
      ? q.answers.find(tuple =>
          gradeMini({ ...q, answers: [tuple] }, s.inputs).every(
            (ok, i) => ok === s.marks[i]
          )
        )
      : undefined
  const fill = (answers: string[]) =>
    answers.reduce((v, a) => v.replace('___', () => a), q.prompt)
  const gap = (i: number) => t('Пропуск ', 'Gap ') + (i + 1)
  const check = t('Проверьте', 'Check')
  const focus =
    q?.grammar && q.kind !== 'prep' && q.kind !== 'article'
      ? t('форму в пропуске', 'the missing form')
      : q?.kind === 'prep'
        ? t('предлог', 'the preposition')
        : q?.kind === 'verb'
          ? t('форму для ik', 'the ik form')
          : q?.kind === 'article'
            ? t('артикль', 'the article')
            : t('написание по карточке', 'the spelling on the card')
  const error = s.marks.indexOf(false)
  const target = q?.blocks
    ? t('порядок блоков', 'block order')
    : q?.kind === 'pair'
      ? gap(error < 0 ? 0 : error)
      : focus
  const feedback =
    s.retryMessage ||
    (done
      ? labels[done]
      : error >= 0
        ? s.attempt >= 3
          ? t(
              'Можно открыть разбор или пропустить.',
              'Reveal or skip to continue.'
            )
          : check + ' · ' + target
        : '')
  const maxed = s.attempt >= 3
  const explanation = show && s.why
  const sentence =
    q?.incorrect && !show
      ? q.prompt.replace('___', '[' + q.incorrect + ']')
      : q?.blocks && !show
        ? s.inputs[0] || '…'
        : q
          ? fill(
              show
                ? (canonical ?? q.answers[0]).map((v, i) =>
                    i === 0 && q.grammar && q.prompt.startsWith('___')
                      ? v[0].toUpperCase() + v.slice(1)
                      : v
                  )
                : s.inputs.map((_, i) =>
                    s.inputs.length > 1 ? '… (' + (i + 1) + ')' : '…'
                  )
            )
          : ''
  const tried = error >= 0 ? s.inputs.filter(Boolean).join(' · ') : ''
  const wholeLine =
    q &&
    acceptsWholeLine(q) &&
    /\S\s+\S/u.test(s.inputs[0]?.trim()) &&
    s.inputs.slice(1).every(v => !v.trim())
  const attempt =
    show && tried ? (wholeLine ? s.inputs[0] : fill(s.inputs)) : ''

  return {
    q,
    title: t('Мини-урок', 'Mini lesson'),
    context: weekly
      ? {
          title: weeklyLabel(weekly, p.language),
          back: t('К выбору заданий', 'Back to practice'),
        }
      : undefined,
    reason: !q || done ? undefined : lessonReason(q, weekly, p.language),
    nextGap: s.inputs.length === 2 && !s.inputs[1].trim() && !wholeLine,
    progress: s.index + 1 + ' / ' + s.deck.length,
    status: s.deck.length
      ? t('Урок завершён', 'Lesson complete')
      : t(
          'Для этой карточки пока нет заданий по выбранным темам.',
          'No tasks for this card match your topics yet.'
        ),
    summary: (Object.keys(labels) as Result[]).flatMap(k => {
      const n = s.results.filter(r => r === k).length
      return n ? [labels[k] + ' · ' + n] : []
    }),
    sentence,
    marks: show && error >= 0 && tried ? answerMarks(attempt, sentence) : [],
    yourAnswer: t('Ваш ответ', 'Your answer'),
    entryHelp:
      q && acceptsWholeLine(q)
        ? s.inputs.length === 1
          ? t('Слово или всё предложение', 'Word or full sentence')
          : t(
              'По слову в поле или вся фраза в первом',
              'One word per gap or the full sentence in the first'
            )
        : undefined,
    fields: s.inputs.map((_, i) => ({
      label: gap(i),
      mark:
        s.marks[i] === undefined
          ? ''
          : s.marks[i]
            ? t('верно', 'correct')
            : t('проверьте', 'check'),
    })),
    feedback,
    positive:
      !!s.retryMessage ||
      done === 'right' ||
      done === 'corrected' ||
      done === 'helped',
    show,
    solved,
    maxed,
    ready: !!q && ready(q, s.inputs),
    tried,
    blocks: q?.blocks
      ? {
          selected: s.order.map((id, i) => ({
            id,
            label: q.blocks![id],
            remove: s.order.filter(n => n !== id),
            earlier:
              i > 0
                ? [
                    ...s.order.slice(0, i - 1),
                    id,
                    s.order[i - 1],
                    ...s.order.slice(i + 1),
                  ]
                : null,
            later:
              i + 1 < s.order.length
                ? [
                    ...s.order.slice(0, i),
                    s.order[i + 1],
                    id,
                    ...s.order.slice(i + 2),
                  ]
                : null,
          })),
          bank: q.blocks.map((label, id) => ({
            label,
            id,
            used: s.order.includes(id),
          })),
          undo: t('Отменить последний блок', 'Undo last block'),
          remove: t('Убрать', 'Remove'),
          left: t('Левее', 'Move left'),
          right: t('Правее', 'Move right'),
          ready: s.order.length === q.blocks.length,
        }
      : undefined,
    explanation: explanation
      ? [
          q.why,
          q.example,
          ...q.answers
            .filter(a => a !== (canonical ?? q.answers[0]))
            .map(a => {
              const line = fill(a)
              return q.blocks ? line[0].toUpperCase() + line.slice(1) : line
            }),
        ].filter((x): x is string => !!x)
      : [],
    clue:
      !q || !s.help || done
        ? ''
        : s.help === 1
          ? check + ' · ' + target
          : s.help === 2
            ? q.answers[0]
                .map(a =>
                  a
                    .split(' ')
                    .map(w => w.slice(0, 1) + '…')
                    .join(' ')
                )
                .join(' · ')
            : q.answers[0].join(' · '),
    hint: [
      t('Подсказка', 'Hint'),
      t('Первые буквы', 'First letters'),
      t('Показать образец', 'Show model'),
    ][s.help],
    check: t('Проверить', 'Check answer'),
    skip: t('Пропустить', 'Skip'),
    reveal: t('Открыть ответ', 'Reveal answer'),
    dispute: t('Оспорить проверку', 'Dispute result'),
    why: explanation
      ? t('Скрыть разбор', 'Hide explanation')
      : t('Почему так?', 'Why?'),
    next:
      s.index + 1 === s.deck.length
        ? t('Итоги', 'Results')
        : t('Дальше', 'Next'),
    error: s.error
      ? weekly?.kind === 'transfer'
        ? t(
            'Ответ не подтверждён. Проверьте соединение и повторите действие.',
            'Answer not confirmed. Check your connection and try again.'
          )
        : t(
            'Не удалось сохранить на устройстве. Повторите действие.',
            'Could not save on this device. Try again.'
          )
      : '',
    back: t('К карточке', 'Back to card'),
    offline:
      weekly?.kind === 'transfer'
        ? t(
            'Для этой проверки нужна сеть. Пропуск не считается ошибкой.',
            'This check requires a connection. Skipping won’t count as a mistake.'
          )
        : t(
            'Без сети результаты сохраняются на этом устройстве.',
            'Offline results stay on this device until sync.'
          ),
  }
}

function lessonReason(
  q: MiniTask,
  weekly: WeeklyOffer | undefined,
  language: LearningScope['language']
) {
  const ru = language === 'ru'
  if (weekly?.kind === 'transfer')
    return ru
      ? 'Знакомое слово в новой ситуации. Попробуйте сначала без подсказки.'
      : 'A familiar word in a new situation. Try without a hint first.'
  if (weekly?.kind === 'retry' || q.bank?.mistake)
    return ru
      ? 'Здесь была ошибка. Закрепите тот же навык на другой фразе.'
      : 'Practise a previous mistake in a different sentence.'
  if (weekly)
    return ru
      ? 'Вспомните слово перед проверкой через неделю.'
      : 'Recall the word before your one-week check.'
  if (q.bank)
    return ru
      ? 'Примените слово из изучаемой темы в контексте.'
      : 'Use a word from this topic in context.'
}
