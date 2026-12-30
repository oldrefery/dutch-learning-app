import type { LearningScope } from '../learning-scope'
import type { MiniEvent } from '../mini-history'
import type { Storage } from '../practice-storage'
import { catalogUuid, transferTask, catalogDeck } from './catalog'
import type { ExerciseCatalog } from './catalog-store'

export type WeeklyExchange = (
  request: Record<string, unknown>,
  signal: AbortSignal
) => Promise<unknown>
export type WeeklyOffer = {
  edition: string
  day: number
  kind: 'transfer' | 'review' | 'retry'
}
export function weeklyLabel(
  offer: WeeklyOffer,
  lang: LearningScope['language']
) {
  const ru = lang === 'ru'
  if (offer.kind === 'retry')
    return ru ? 'Закрепить на другой фразе' : 'Try another sentence'
  if (offer.kind === 'review')
    return ru
      ? 'Короткое повторение · день ' + offer.day
      : 'Quick review · day ' + offer.day
  if (offer.day === 7)
    return ru
      ? 'Неделя спустя · попробовать в новой фразе'
      : 'One week later · try a new sentence'
  return ru
    ? 'Проверить себя в новой фразе'
    : 'Check yourself in a new sentence'
}
async function synced(storage: Storage, owner: string) {
  for (const [key, field] of [
    ['teacher:v1', ''],
    ['mini:v1', ''],
    ['present:v1', 'queue'],
    ['spelling:v1', 'pending'],
    ['skills:v1', 'pending'],
    ['preposition-session:v2', 'observations'],
    ['teacher-review:v1', 'receipt'],
  ]) {
    const raw = await storage.read('woordenaar:' + key + ':' + owner)
    if (!raw) continue
    const data = JSON.parse(raw)
    if (field === 'receipt') {
      if (data) return false
      continue
    }
    if (field === 'observations') {
      if (Object.keys(data.pending ?? {}).length) return false
      continue
    }
    const events = field ? data[field] : data
    if (!Array.isArray(events) || events.length) return false
  }
  return true
}
function offer(raw: unknown) {
  const o = raw as WeeklyOffer
  if (
    !catalogUuid(o?.edition) ||
    !Number.isSafeInteger(o.day) ||
    !(o.kind === 'review'
      ? [1, 3].includes(o.day)
      : ['retry', 'transfer'].includes(o.kind) && o.day >= 7)
  )
    return
  return { edition: o.edition, day: o.day, kind: o.kind }
}
export class WeeklyPractice {
  constructor(
    private catalog: ExerciseCatalog,
    private scope: LearningScope,
    private revision: number,
    private owner: string,
    private storage: Storage,
    private exchange: WeeklyExchange
  ) {}
  private async send(op: string, fields: Record<string, unknown> = {}) {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 4500)
    try {
      if (
        !(await synced(this.storage, this.owner)) ||
        !(await this.catalog.delivered())
      )
        return
      return await this.exchange(
        {
          op,
          revision: this.revision,
          language: this.scope.language,
          ...fields,
        },
        ctrl.signal
      )
    } catch {
      return
    } finally {
      clearTimeout(timer)
    }
  }
  async due() {
    return offer(await this.send('offer'))
  }
  async start(selection: WeeklyOffer) {
    const { edition } = selection
    const snapshot = await this.catalog.refresh()
    const e = snapshot?.catalog.editions.find(x => x.edition === edition)
    if (!snapshot || !e) return
    const reply = (await this.send('claim', { edition, offer: selection })) as {
      scene?: unknown
      ticket?: string
    }
    const confirmed = offer(reply)
    if (
      !confirmed ||
      confirmed.edition !== edition ||
      confirmed.kind !== selection.kind ||
      confirmed.day !== selection.day
    )
      return
    if (selection.kind !== 'transfer') {
      const item = catalogDeck(
        this.scope,
        {
          ...snapshot.catalog,
          editions: [
            { ...e, scenes: e.scenes.filter(s => s.id === reply.scene) },
          ],
        },
        [],
        Date.now(),
        { thematic: true }
      ).find(x => x.scene === reply.scene)
      if (!item) return
      return {
        selection,
        word: [item.task],
        recorder: this.catalog.recorder([item]),
        valid: () => this.catalog.current([item]),
      }
    }
    const ticket = reply.ticket
    const task = transferTask(e, reply.scene, this.scope)
    if (!catalogUuid(ticket) || !task) return
    const valid = async () =>
      (await this.send('validate', { edition, ticket })) === true
    const record = async (event: MiniEvent) => {
      const { attempt, help, result, platform, spans } = event
      if (
        event.edition !== edition ||
        event.phase !== 'transfer' ||
        (await this.send('submit', {
          edition,
          ticket,
          attempt,
          help,
          result,
          platform,
          spans: spans ?? [],
        })) !== true
      )
        throw Error('Weekly result unavailable')
    }
    return { selection, word: [task], recorder: { record }, valid }
  }
}
export type WeeklyLesson = NonNullable<
  Awaited<ReturnType<WeeklyPractice['start']>>
>

// Short-lived view model. Neither the ticket nor the scene enters storage.
type View = {
  offer?: WeeklyOffer
  lesson?: WeeklyLesson
  busy?: boolean
  unavailable?: boolean
}
export class WeeklySession {
  private state: View = {}
  private generation = 0
  private listeners = new Set<() => void>()
  constructor(private practice?: WeeklyPractice) {}
  snapshot = () => this.state
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  private update(next: View) {
    this.state = next
    for (const cb of this.listeners) cb()
  }
  load = () => {
    const id = ++this.generation
    void this.practice?.due().then(offer => {
      if (id === this.generation && offer) this.update({ offer })
    })
    return this.clear
  }
  // A foreground transition is not a second claim. Keep the current inputs
  // only while this very ticket and profile are still valid.
  resume = () => {
    if (this.state.lesson) return this.before(() => {})
    else if (!this.state.busy) {
      this.clear()
      this.load()
    }
  }
  clear = () => {
    this.generation++
    this.update({})
  }
  start = async () => {
    if (!this.state.offer || this.state.busy || !this.practice) return
    const id = ++this.generation
    const offer = this.state.offer
    this.update({ offer, busy: true })
    const lesson = await this.practice.start(offer).catch(() => undefined)
    if (id === this.generation)
      this.update(lesson ? { lesson } : { unavailable: true })
  }
  before = async (run: () => void) => {
    const { lesson } = this.state
    if (!lesson) return
    const valid = await lesson.valid().catch(() => false)
    if (this.state.lesson !== lesson) return
    if (valid) run()
    else this.update({ unavailable: true })
  }
  back = () => {
    this.clear()
    this.load()
  }
}
