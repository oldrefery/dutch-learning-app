import {
  localSentenceCheck,
  type SentenceRequest,
  type SentenceResult,
} from '../sentence-check'
import { PracticeClock } from './activity'
import { writingEvidence } from './evidence'
import type { MiniEvent, MiniHistory } from '../mini-history'
import { toLocalDateKey } from '../review-insights'
import {
  writingTasks,
  unavailable,
  parseSentenceResult,
  type WritingProps,
} from './writing-task'
export type { WritingProps } from './writing-task'

type Invoke = (body: SentenceRequest, signal: AbortSignal) => Promise<unknown>
type Dependencies = {
  uuid: () => string
  platform: MiniEvent['platform']
  history: Pick<MiniHistory, 'record'> & {
    expose?: (
      step: number,
      session: string,
      id: string,
      platform: MiniEvent['platform']
    ) => Promise<void> | undefined
  }
  invoke: Invoke
}
type Outcome =
  | 'right'
  | 'corrected'
  | 'helped'
  | 'revealed'
  | 'skipped'
  | 'disputed'
  | 'unchecked'
type Item = {
  answer: string
  attempt: number
  help: number
  why: boolean
  metTargetLater?: boolean
  checked?: SentenceResult
  done?: Outcome
  ticket?: string
  pendingUntil?: number
}
const fresh = (): Item => ({ answer: '', attempt: 0, help: 0, why: false })
export class WritingRound {
  readonly tasks: ReturnType<typeof writingTasks>
  private state: { items: Item[]; index: number; busy: boolean; error: boolean }
  private listeners = new Set<() => void>()
  private controller?: AbortController
  private timer?: ReturnType<typeof setTimeout>
  readonly clock = new PracticeClock()
  private session: string
  constructor(
    private props: WritingProps,
    private deps: Dependencies
  ) {
    this.tasks = writingTasks(props)
    this.state = {
      items: this.tasks.map(fresh),
      index: 0,
      busy: false,
      error: false,
    }
    this.session = deps.uuid()
    this.clock.touch()
  }
  private exposed = new Set<number>()
  expose = () => {
    const { index } = this.state
    if (!this.props.deck[index]?.bank || this.exposed.has(index)) return
    this.exposed.add(index)
    void this.deps.history
      .expose?.(index + 1, this.session, this.deps.uuid(), this.deps.platform)
      ?.catch(() => this.exposed.delete(index))
  }
  snapshot = () => this.state
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  private change(index: number, patch: Partial<Item>) {
    this.state = {
      ...this.state,
      items: this.state.items.map((item, i) =>
        index === i ? { ...item, ...patch } : item
      ),
    }
    this.listeners.forEach(cb => cb())
  }
  private get item() {
    return this.state.items[this.state.index]
  }
  private update(patch: Partial<Item>) {
    this.clock.touch()
    this.change(this.state.index, patch)
  }
  edit = (answer: string) => {
    if (
      !this.item ||
      this.state.busy ||
      this.item.done ||
      answer === this.item.answer
    )
      return
    this.update({
      answer: answer.slice(0, 280),
      checked: undefined,
      ticket: undefined,
    })
  }
  hint = () => {
    if (this.item && !this.item.done && !this.state.busy)
      this.update({ help: Math.min(2, this.item.help + 1) })
  }
  why = () => {
    if (this.item)
      this.update({
        why: !this.item.why,
        help: this.item.done ? this.item.help : 2,
      })
  }
  private record(result: MiniEvent['result'], id: string) {
    const { index } = this.state
    const { edition, phase, task } = this.tasks[index]
    const { attempt, help } = this.item
    void this.deps.history
      .record({
        id,
        session: this.session,
        kind: task.mode,
        ...writingEvidence(task.mode, this.item.checked),
        ...this.clock.take(),
        edition,
        phase,
        step: index + 1,
        platform: this.deps.platform,
        day: toLocalDateKey(new Date()),
        version: 1,
        attempt,
        help,
        result,
        matched: Number(['right', 'helped', 'corrected'].includes(result)),
      })
      .catch(() => {
        this.state = { ...this.state, error: true }
        this.update({})
      })
  }
  private apply(checked: SentenceResult, id: string) {
    this.clock.wait(false)
    const item = this.item
    this.state = { ...this.state, busy: false }
    if (checked.verdict === 'defer') {
      this.update({ checked, ticket: id })
      return
    }
    const attempt = item.attempt + 1
    const done =
      checked.verdict === 'accept'
        ? item.help
          ? 'helped'
          : attempt > 1
            ? 'corrected'
            : 'right'
        : undefined
    this.update({
      checked,
      attempt,
      done,
      ticket: undefined,
      metTargetLater:
        attempt === 1 ? checked.verdict === 'target' : item.metTargetLater,
    })
    this.record(done ?? (checked.verdict === 'target' ? 'target' : 'wrong'), id)
  }
  check = async () => {
    const s = this.item
    if (
      !s ||
      s.done ||
      s.checked ||
      !s.answer.trim() ||
      s.attempt >= 3 ||
      this.state.busy
    )
      return
    const { task, edition, scene } = this.tasks[this.state.index]
    const attemptId = s.ticket ?? this.deps.uuid()
    const local = localSentenceCheck(task, s.answer)
    if (local) return this.apply(local, attemptId)
    const abort = new AbortController()
    this.clock.wait(true)
    this.controller = abort
    this.state = { ...this.state, busy: true }
    this.update({ ticket: attemptId })
    const timeout = setTimeout(() => {
      if (this.controller === abort) {
        abort.abort()
        this.controller = undefined
        this.apply(unavailable, attemptId)
      }
    }, 20000)
    const { owner, revision } = this.props
    try {
      const response = await this.deps.invoke(
        {
          owner,
          revision,
          attemptId,
          version: this.props.deck[this.state.index]?.bank ? 2 : 1,
          scene,
          edition,
          mode: task.mode,
          answer: s.answer,
        },
        abort.signal
      )
      if (this.controller === abort)
        this.apply(parseSentenceResult(response, s.answer), attemptId)
    } catch {
      if (this.controller === abort) this.apply(unavailable, attemptId)
    } finally {
      clearTimeout(timeout)
      if (this.controller === abort) this.controller = undefined
    }
  }
  private stop() {
    this.clock.wait(false)
    this.controller?.abort()
    this.controller = undefined
    this.state = { ...this.state, busy: false }
  }
  finish = (done: 'revealed' | 'skipped' | 'disputed') => {
    const s = this.item
    if (!s || s.done === 'disputed' || (s.done && done !== 'disputed')) return
    if (done === 'disputed' && (!s.checked || s.checked.verdict === 'defer'))
      return
    this.stop()
    this.update({ done, why: done === 'revealed', ticket: undefined })
    this.record(done, this.deps.uuid())
  }
  // A slow profile refresh may finish after another navigation, edit or exit.
  // Never apply that stale callback to a different prompt or pending draft.
  guarded(
    before: (run: () => void) => void | Promise<void>,
    action: () => void
  ) {
    const current = this.state
    this.clock.wait(true)
    const release = () => {
      if (!this.state.busy) this.clock.wait(false)
    }
    const refresh = before(() => {
      release()
      if (current === this.state) action()
    })
    // The profile can decline navigation without invoking the callback.
    if (refresh) void refresh.then(release, release)
  }
  private advance() {
    const next = this.state.items.findIndex(
      (s, i) => i !== this.state.index && !s.done && !s.pendingUntil
    )
    this.state = { ...this.state, index: next < 0 ? this.tasks.length : next }
    this.update({})
  }
  next = () => {
    if (!this.item?.done || this.state.busy) return
    this.update({ answer: '', checked: undefined })
    this.advance()
  }
  // Opt-in and session-bound. Only the live round holds drafts, never the history queue.
  later = () => {
    const s = this.item
    if (
      !s ||
      s.done ||
      !s.answer.trim() ||
      this.state.busy ||
      s.attempt >= 3 ||
      (s.checked &&
        !(s.checked.verdict === 'defer' && s.checked.reason === 'unavailable'))
    )
      return
    this.update({ pendingUntil: Date.now() + 86400000, checked: undefined })
    this.advance()
    this.expire()
  }
  cancel = (i: number) => {
    if (this.state.items[i]?.pendingUntil)
      this.change(i, {
        ...fresh(),
        metTargetLater: undefined,
        pendingUntil: undefined,
        ticket: undefined,
        done: 'unchecked',
      })
  }
  expire = () => {
    clearTimeout(this.timer)
    let next = Infinity
    this.state.items.forEach((s, i) => {
      if (!s.pendingUntil) return
      if (s.pendingUntil <= Date.now()) this.cancel(i)
      else next = Math.min(next, s.pendingUntil)
    })
    if (Number.isFinite(next))
      this.timer = setTimeout(this.expire, Math.max(1, next - Date.now()))
  }
  resume = (i: number) => {
    this.expire()
    if (this.item || !this.state.items[i]?.pendingUntil) return
    this.state = { ...this.state, index: i }
    this.update({ pendingUntil: undefined })
  }
  dispose = () => {
    this.stop()
    clearTimeout(this.timer)
    this.state = { ...this.state, items: this.tasks.map(fresh) }
  }
}
