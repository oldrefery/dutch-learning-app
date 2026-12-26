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
} from './personal-history'
type Round = {
  adaptive?: boolean
  gentle?: boolean
  deck: Exercise[]
  index: number
  hinted: boolean
  misses: Exercise[]
  feedback?: { label: string; answer: string; detail?: string }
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
    const diff =
      q.skill === 'spelling' && input !== null
        ? checkSpelling(input, q.answer)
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
    const feedback = {
      label:
        input === null
          ? 'Answer shown'
          : correct
            ? r.hinted
              ? 'Correct with a hint'
              : 'Correct'
            : 'Not quite',
      answer:
        q.skill === 'spelling' ? q.answer : q.prompt.replace('___', q.answer),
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
        round: { ...r, index: r.index + 1, hinted: false, feedback: undefined },
      })
  }
}

export function practiceMessage(
  ready: boolean,
  adaptive: boolean,
  status: Snapshot['quickStatus']
) {
  if (!ready) return 'Preparing today’s practice…'
  if (!adaptive) return 'No more mistakes to practise today.'
  return status === 'quick_caught_up'
    ? 'All caught up. Come back tomorrow or choose another exercise.'
    : 'Add words with translations to start a short lesson.'
}

export function personalView(
  { progress, round, loading }: Snapshot,
  limit: number
) {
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
    cue:
      spellingPrompt && q?.recall && !round?.hinted && !round?.feedback
        ? undefined
        : q?.cue,
    hintLabel:
      q?.skill === 'prepositions' && !choices
        ? 'Show choices'
        : spellingPrompt && q?.recall && !round?.hinted
          ? 'Show sentence'
          : undefined,
    reason:
      round?.gentle && !round.index
        ? 'Ease back in with up to 5 questions.'
        : q?.reason,
    help: choices ? '' : 'Type the missing preposition.',
    choices,
    prompt,
    label,
    step: q ? String(index) : round ? 'results' : 'history',
    counter:
      q && round
        ? skillLabels[q.skill] + ' · ' + index + ' of ' + round.deck.length
        : '',
    nextLabel:
      round && index === round.deck.length ? 'See results' : 'Next question',
    result: round
      ? round.deck.length -
        round.misses.length +
        ' of ' +
        round.deck.length +
        ' correct without help'
      : '',
    retry: round?.misses.length
      ? 'Practise again · ' + round.misses.length
      : '',
    summary: loading
      ? 'Loading your mistakes…'
      : progress.items.length
        ? progress.active +
          ' active · ' +
          progress.due +
          ' due now · ' +
          progress.recovered +
          ' recovered in the last 7 days'
        : 'No mistakes yet. Try spelling, articles or prepositions first.',
    counts:
      'Articles · ' +
      progress.counts.articles +
      '   /   Prepositions · ' +
      progress.counts.prepositions +
      '   /   Spelling · ' +
      progress.counts.spelling,
    startLabel: progress.deck.length ? personalLabel(progress.deck.length) : '',
    historyLabel: progress.items.length
      ? limit
        ? 'Hide history'
        : 'Show history · ' + progress.items.length
      : '',
    entries: progress.items.slice(0, limit),
    more: progress.items.length > limit,
    backLabel:
      round && !round.adaptive
        ? 'Back to my mistakes'
        : 'Choose another practice',
  }
}
