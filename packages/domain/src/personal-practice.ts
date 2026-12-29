import {
  practiceLabels,
  spellingHelp,
  type PracticeLanguage,
} from './practice-copy'
import { answerMarks, gapMarks, type AnswerMark } from './answer-correction'
import { meaningRetry } from './recall-cue'
import { matchesGap } from './sentence-check'
import { adaptiveDeck } from './adaptive-practice'
import { todaySkills } from './today-practice'
import { toLocalDateKey } from './review-insights'
import { type PracticeDay, type PracticeDayHistory } from './spelling-history'
import { checkSpelling, orthographicVariant } from './spelling-practice'
import {
  type Exercise,
  type PersonalMaterial,
  personalProgress,
  personalLabel,
  skillLabels,
  skillLabelsRu,
  personalSchedule,
} from './personal-history'
type Round = {
  adaptive?: boolean
  gentle?: boolean
  deck: Exercise[]
  index: number
  hinted: boolean
  misses: Exercise[]
  retryMessage?: string
  feedback?: {
    correct: boolean
    label: string
    answer: string
    detail?: string
    marks?: AnswerMark[]
  }
}
// The short lesson tests selection. Dedicated delayed recall and mistake
// recovery for prepositions still require typing before help.
function startsWithChoices(q: Exercise, round: Round) {
  return (
    q.skill === 'articles' || (q.skill === 'prepositions' && !!round.adaptive)
  )
}
type Snapshot = {
  quickStatus?: 'quick_caught_up' | 'quick_empty'
  progress: ReturnType<typeof personalProgress>
  round?: Round
  loading: boolean
  error?: 'save' | 'sync' | 'read'
}
export const historyIssue = {
  save: 'Could not save your practice on this device. Retry before leaving.',
  sync: 'Practice saved on this device. Sync is pending.',
  read: 'Some earlier results could not be loaded.',
}

// Both clients use the same fixed deck. Incoming sync receipts can refresh
// the overview, but cannot move the learner to another question.
export class PersonalPractice {
  private snapshot: Snapshot
  private listeners = new Set<() => void>()
  private refreshing?: Promise<void>
  private readError = false
  private note?: ReturnType<
    import('./teacher/practice').TeacherJournal['personal']
  >
  private finishRound?: () => void
  constructor(
    private material: PersonalMaterial,
    private spelling: PracticeDayHistory,
    private skills: PracticeDayHistory,
    private legacy: () => Promise<PracticeDay[]>,
    private sessions?: Pick<
      import('./personal-sessions').PersonalSessions,
      'start' | 'flush'
    >
  ) {
    this.snapshot = {
      progress: personalProgress(material, [], []),
      loading: true,
    }
    spelling.subscribe(this.update)
    skills.subscribe(this.update)
  }
  subscribe = (notify: () => void) => {
    this.listeners.add(notify)
    return () => {
      this.listeners.delete(notify)
    }
  }
  getSnapshot = () => this.snapshot
  private publish(change: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...change }
    for (const notify of this.listeners) notify()
  }
  private update = () => {
    const a = this.spelling.getSnapshot()
    const b = this.skills.getSnapshot()
    const error = [a.error, b.error].includes('save')
      ? 'save'
      : this.readError
        ? 'read'
        : (a.error ?? b.error)
    const progress = personalProgress(this.material, a.rows, b.rows)
    this.publish({
      progress,
      error,
      loading: this.snapshot.loading && !progress.items.length,
    })
  }
  private async load() {
    void this.sessions?.flush()
    const spelling = this.spelling.sync()
    this.readError = false
    let skills: Promise<void>
    try {
      skills = this.skills.recordDays(await this.legacy(), true)
    } catch {
      this.readError = true
      skills = this.skills.sync()
    }
    await Promise.all([spelling, skills])
    this.update()
    this.publish({ loading: false })
  }
  refresh = () =>
    (this.refreshing ??= this.load().finally(() => {
      this.refreshing = undefined
    }))
  startAdaptive = () => {
    const { deck, gentle, available } = adaptiveDeck(
      this.material,
      this.spelling.planDays(),
      this.skills.planDays(),
      toLocalDateKey(new Date())
    )
    if (!deck.length) {
      this.publish({
        quickStatus: available ? 'quick_caught_up' : 'quick_empty',
      })
      return
    }
    this.begin(deck.slice(0, gentle ? 3 : 6), false, true, gentle)
  }
  startToday = () => {
    const byId = new Map(
      this.snapshot.progress.items.map(m => [m.question.wordId, m.question])
    )
    const { remaining } = todaySkills(
      this.spelling
        .getSnapshot()
        .rows.filter(row => byId.has('spelling:' + row.word_id)),
      this.skills.getSnapshot().rows.filter(row => byId.has(row.word_id)),
      toLocalDateKey(new Date())
    )
    const tasks = remaining.flatMap(q => byId.get(q.wordId) ?? [])
    if (!tasks.length) return false
    this.begin(tasks, false)
    return true
  }
  start = (retry = false) => {
    const deck = retry
      ? this.snapshot.round?.misses
      : this.snapshot.progress.deck
    this.begin(deck, retry, retry && this.snapshot.round?.adaptive)
  }
  private begin(
    deck: Exercise[] | undefined,
    retry: boolean,
    adaptive = false,
    gentle = false
  ) {
    const current = this.snapshot.round
    if (!deck?.length || (current && current.index < current.deck.length))
      return
    this.finishRound = undefined
    this.note = undefined
    try {
      if (!adaptive) this.finishRound = this.sessions?.start(retry)
    } catch {
      /* A missing secure random source must not prevent a lesson. */
    }
    this.publish({
      round: {
        ...(adaptive && { adaptive, gentle }),
        deck,
        index: 0,
        hinted: false,
        misses: [],
      },
    })
  }
  historyShown(limit: number) {
    for (const item of this.snapshot.progress.items.slice(0, limit))
      this.spelling.teacher?.shown(item.question.wordId)
  }
  back = () => this.publish({ round: undefined })
  hint = () => {
    const r = this.snapshot.round
    if (!r || r.feedback || r.hinted) return
    const q = r.deck[r.index]
    if (
      !q ||
      startsWithChoices(q, r) ||
      (q.skill !== 'prepositions' && !q.recall)
    )
      return
    this.note = this.spelling.teacher?.personal(this.material, q, false)
    void this.note?.('hint')
    this.publish({ round: { ...r, hinted: true } })
    // Leaving after seeing the choices must not count as unaided recall.
    if (q.skill === 'spelling') {
      void this.spelling.record(q.wordId.slice('spelling:'.length), false)
      return
    }
    void this.skills.recordDays([
      {
        word_id: q.wordId,
        day: toLocalDateKey(new Date()),
        correct: false,
        hinted: true,
      },
    ])
  }
  submit = (input: string | null) => {
    const r = this.snapshot.round
    if (!r || r.feedback || input?.trim() === '') return
    const q = r.deck[r.index]
    if (!q) return
    const language = this.material.prepositions?.scope?.language
    if (q.skill === 'spelling' && input !== null) {
      const retryMessage = meaningRetry(
        q.answer,
        input,
        q.equivalents,
        language
      )
      if (retryMessage) {
        this.publish({ round: { ...r, retryMessage } })
        return 'retry'
      }
    }
    const diff =
      q.skill === 'spelling' && input !== null
        ? checkSpelling(input, q.answer, language, q.fixedPreposition)
        : null
    const correct =
      input !== null &&
      (q.skill === 'spelling' ? !diff : matchesGap(input, q.prompt, [q.answer]))
    const independent = correct && !r.hinted
    const note = r.hinted
      ? this.note
      : this.spelling.teacher?.personal(
          this.material,
          q,
          startsWithChoices(q, r)
        )
    void note?.(
      input === null
        ? 'revealed'
        : r.hinted
          ? correct
            ? 'helped'
            : 'hinted_miss'
          : correct
            ? 'right'
            : diff && orthographicVariant(input, q.answer)
              ? 'typo'
              : 'wrong'
    )
    this.note = undefined
    const answer =
      q.skill === 'spelling' ? q.answer : q.prompt.replace('___', q.answer)
    const feedback = {
      correct,
      label:
        language === 'ru'
          ? input === null
            ? 'Ответ показан'
            : correct
              ? r.hinted
                ? 'Верно с подсказкой'
                : 'Верно!'
              : 'Пока неверно'
          : input === null
            ? 'Answer shown'
            : correct
              ? r.hinted
                ? 'Correct with a hint'
                : 'Correct'
              : 'Not quite',
      answer,
      ...(!correct &&
        input !== null && {
          marks:
            q.skill === 'spelling'
              ? answerMarks(input, answer)
              : gapMarks(q.prompt, answer),
        }),
      detail: diff ?? q.explanation,
    }
    this.publish({
      round: {
        ...r,
        feedback,
        misses: independent ? r.misses : [...r.misses, q],
      },
    })
    // The final answer completes the round, even if the learner closes feedback.
    if (r.index === r.deck.length - 1) {
      this.finishRound?.()
      this.finishRound = undefined
    }
    if (r.hinted) return
    if (q.skill === 'spelling')
      void this.spelling.record(q.wordId.slice('spelling:'.length), independent)
    else void this.skills.record(q.wordId, independent)
  }
  next = () => {
    const r = this.snapshot.round
    if (r?.feedback)
      this.publish({
        round: {
          ...r,
          index: r.index + 1,
          hinted: false,
          feedback: undefined,
          retryMessage: undefined,
        },
      })
  }
}

export function practiceMessage(
  ready: boolean,
  adaptive: boolean,
  status: Snapshot['quickStatus'],
  language: PracticeLanguage = 'en'
) {
  if (language === 'ru') {
    if (!ready) return 'Готовим задания на сегодня…'
    if (!adaptive) return 'На сегодня разобрали все ошибки.'
    return status === 'quick_caught_up'
      ? 'На сегодня всё. Возвращайтесь завтра или выберите другое упражнение.'
      : 'Чтобы начать короткий урок, добавьте слова с переводом.'
  }
  if (!ready) return 'Preparing today’s practice…'
  if (!adaptive) return 'No more mistakes to practise today.'
  return status === 'quick_caught_up'
    ? 'All caught up. Come back tomorrow or choose another exercise.'
    : 'Add words with translations to start a short lesson.'
}

export function personalView(
  { progress, round, loading }: Snapshot,
  limit: number,
  language: PracticeLanguage = 'en'
) {
  const ru = language === 'ru'
  const copy = practiceLabels(language)
  const q = round?.deck[round.index]
  const spellingPrompt = q?.skill === 'spelling'
  const choices =
    q && round && (startsWithChoices(q, round) || round.hinted)
      ? q.options
      : undefined
  const prompt = spellingPrompt ? q?.prompt : q?.prompt.replace('___', '…')
  const label = spellingPrompt
    ? undefined
    : q?.prompt.replace(
        '___',
        q.skill === 'articles'
          ? '[ontbrekend lidwoord]'
          : '[ontbrekend voorzetsel]'
      )
  const index = round ? round.index + 1 : 0
  return {
    q,
    round,
    spellingPrompt,
    language,
    copy,
    issue: ru
      ? {
          save: 'Не удалось сохранить результат на устройстве. Повторите сохранение перед выходом.',
          sync: 'Результат сохранён на устройстве. Ждём синхронизации.',
          read: 'Не удалось загрузить часть результатов.',
        }
      : historyIssue,
    repeat: ru ? 'Повторить' : 'Retry',
    quick: ru
      ? 'Пять минут практики · Без таймера'
      : '5-minute practice · No time limit',
    grammar: ru ? 'Начать урок грамматики' : 'Start grammar lesson',
    hinted: ru
      ? 'Вы использовали подсказку. В следующий раз попробуйте без неё.'
      : 'Hint used. Try again without help next time.',
    schedule: ru
      ? 'Чтобы закрепить ответ, повторите его самостоятельно через 1, 3 и 7 дней. Ошибка, подсказка или просмотр ответа запускают отсчёт заново. Расписание повторения карточек не изменится.'
      : personalSchedule,
    moreLabel: ru ? 'Показать ещё' : 'Show more',
    cue:
      spellingPrompt && q?.recall && !round?.hinted && !round?.feedback
        ? undefined
        : q?.cue,
    hintLabel:
      q?.skill === 'prepositions' && !choices
        ? ru
          ? 'Показать варианты'
          : 'Show choices'
        : spellingPrompt && q?.recall && !round?.hinted
          ? ru
            ? 'Показать предложение'
            : 'Show sentence'
          : undefined,
    reason:
      round?.gentle && !round.index
        ? ru
          ? 'Начнём с короткой тренировки до пяти заданий.'
          : 'Ease back in with up to 5 questions.'
        : q?.reason,
    help: choices
      ? q?.skill === 'articles'
        ? copy.choose.articles
        : copy.choose.prepositions
      : spellingPrompt && q
        ? spellingHelp(q, language)
        : ru
          ? 'Впишите предлог'
          : 'Type the missing preposition.',
    choices,
    prompt,
    label,
    step: q ? String(index) : round ? 'results' : 'history',
    counter:
      q && round
        ? (ru ? skillLabelsRu : skillLabels)[q.skill] +
          ' · ' +
          index +
          (ru ? ' из ' : ' of ') +
          round.deck.length
        : '',
    nextLabel: round && index === round.deck.length ? copy.results : copy.next,
    result: round
      ? round.deck.length -
        round.misses.length +
        (ru ? ' из ' : ' of ') +
        round.deck.length +
        (ru ? ' верно без подсказок' : ' correct without help')
      : '',
    retry: round?.misses.length
      ? (ru ? 'Ещё раз · ' : 'Practise again · ') + round.misses.length
      : '',
    summary: ru
      ? loading
        ? 'Загружаем ошибки…'
        : progress.items.length
          ? `В работе — ${progress.active} · Пора повторить — ${progress.due} · Закреплено за неделю — ${progress.recovered}`
          : 'Ошибок пока нет. Попробуйте правописание, артикли или предлоги.'
      : loading
        ? 'Loading your mistakes…'
        : progress.items.length
          ? progress.active +
            ' active · ' +
            progress.due +
            ' due now · ' +
            progress.recovered +
            ' recovered in the last 7 days'
          : 'No mistakes yet. Try spelling, articles or prepositions first.',
    counts: ru
      ? `Артикли · ${progress.counts.articles} / Предлоги · ${progress.counts.prepositions} / Правописание · ${progress.counts.spelling}`
      : 'Articles · ' +
        progress.counts.articles +
        '   /   Prepositions · ' +
        progress.counts.prepositions +
        '   /   Spelling · ' +
        progress.counts.spelling,
    startLabel: progress.deck.length
      ? ru
        ? `Работа над ошибками · ${progress.deck.length} · ~${Math.ceil(progress.deck.length / 2)} мин`
        : personalLabel(progress.deck.length)
      : '',
    historyLabel: progress.items.length
      ? limit
        ? ru
          ? 'Скрыть историю'
          : 'Hide history'
        : (ru ? 'Показать историю · ' : 'Show history · ') +
          progress.items.length
      : '',
    entries: progress.items.slice(0, limit),
    more: progress.items.length > limit,
    backLabel:
      round && !round.adaptive
        ? ru
          ? 'К моим ошибкам'
          : 'Back to my mistakes'
        : copy.back,
  }
}
