import {
  catalogDeck,
  catalogScene,
  catalogUuid,
  freshCatalog,
  mergeCatalog,
  readCatalog,
  type Catalog,
  type CatalogTask,
  type Visit,
} from './catalog'
import type { LearningScope } from '../learning-scope'
import type { MiniEvent } from '../mini-history'
import { serialize, type Storage } from '../practice-storage'

import { WeeklyPractice, type WeeklyExchange } from './weekly'
import type { BankFilter } from './catalog-selection'
type Attempt = {
  channel?: MiniEvent['channel']
  spans?: MiniEvent['spans']
  id: string
  session: string
  edition: string
  scene: string
  platform: MiniEvent['platform']
  attempt: number
  help: number
  result: MiniEvent['result'] | 'seen'
}
type Journal = {
  owner: string
  language: string
  progress: Visit[]
  pending: Attempt[]
  times?: Record<string, number>
}
// Pending sessions must already block reselection, including events beyond
// the current delivery window. A dispute removes only its own error.
function pendingVisits(j: Journal) {
  const progress = j.progress.map(v => ({ ...v }))
  const sessions = new Map<string, Attempt[]>()
  for (const e of j.pending) {
    const key = e.session + e.edition + e.scene
    const entries = sessions.get(key) ?? []
    entries.push(e)
    sessions.set(key, entries)
  }
  for (const rows of sessions.values()) {
    const { edition, scene } = rows[0]
    let visit = progress.find(v => v.edition === edition && v.scene === scene)
    if (!visit) {
      visit = { edition, scene, visits: 0 }
      progress.push(visit)
    }
    visit.visits++
    if (rows.some(r => r.result === 'disputed')) continue
    if (rows.some(r => r.result === 'wrong')) visit.mistake = true
  }
  return progress
}
type Language = LearningScope['language']
export type CatalogExchange = (
  args: {
    p_user_id: string
    p_version: 3
    p_language: Language
    p_known: string[]
    p_events: Attempt[]
  },
  signal: AbortSignal
) => Promise<unknown>

function validEvent(e: Attempt) {
  return (
    !!e &&
    (Object.keys(e).length === 8 ||
      (Object.keys(e).length === 10 &&
        Array.isArray(e.spans) &&
        e.spans.length <= 32 &&
        e.spans.every(
          span =>
            Array.isArray(span) &&
            span.length === 3 &&
            span.every(Number.isSafeInteger)
        ) &&
        ['choice', 'gap', 'writing'].includes(e.channel ?? ''))) &&
    catalogUuid(e.id) &&
    catalogUuid(e.session) &&
    catalogUuid(e.edition) &&
    catalogScene(e.scene) &&
    ['web', 'ios', 'android'].includes(e.platform) &&
    [0, 1, 2, 3].includes(e.attempt) &&
    [0, 1, 2, 3].includes(e.help) &&
    [
      'right',
      'wrong',
      'corrected',
      'helped',
      'revealed',
      'skipped',
      'disputed',
      'target',
      'unchecked',
      'seen',
    ].includes(e.result)
  )
}
const offline = Symbol('offline')
// Only transport failures may reuse a snapshot. Authorization failures,
// incompatible schemas and empty manifests must take effect immediately.
async function request(
  exchange: CatalogExchange,
  args: Parameters<CatalogExchange>[0]
) {
  const ctrl = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      exchange(args, ctrl.signal),
      new Promise(resolve => {
        timer = setTimeout(() => {
          resolve(offline)
          ctrl.abort()
        }, 3200)
      }),
    ])
  } catch {
    return offline
  } finally {
    clearTimeout(timer)
  }
}
function parse(raw: string | null) {
  try {
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export class ExerciseCatalog {
  private key: string
  private journal: string
  constructor(
    private owner: string,
    private language: Language,
    private storage: Storage,
    private exchange: CatalogExchange,
    private weekExchange?: WeeklyExchange
  ) {
    this.key = 'woordenaar:catalog:v3:' + owner + ':' + language
    this.journal = 'woordenaar:catalog-history:v2:' + owner + ':' + language
  }
  private locked(key: string, work: () => Promise<void>) {
    return serialize(key, () => this.storage.exclusive?.(key, work) ?? work())
  }
  private async history() {
    const raw = await this.storage.read(this.journal)
    if (!raw)
      return {
        owner: this.owner,
        language: this.language,
        progress: [],
        pending: [],
      } as Journal
    const j = parse(raw) as Journal
    if (
      j?.owner !== this.owner ||
      j.language !== this.language ||
      !Array.isArray(j.pending) ||
      !j.pending.every(validEvent) ||
      !Array.isArray(j.progress) ||
      !j.progress.every(
        v =>
          v &&
          catalogUuid(v.edition) &&
          catalogScene(v.scene) &&
          Number.isSafeInteger(v.visits) &&
          v.visits > 0
      )
    )
      throw Error('Invalid exercise history')
    return j
  }
  weekly(scope: LearningScope, revision: number) {
    if (this.weekExchange && this.language === scope.language)
      return new WeeklyPractice(
        this,
        scope,
        revision,
        this.owner,
        this.storage,
        this.weekExchange
      )
  }
  async delivered() {
    if ((await this.history()).pending.length) return false
    const second = new ExerciseCatalog(
      this.owner,
      this.language === 'ru' ? 'en' : 'ru',
      this.storage,
      this.exchange,
      this.weekExchange
    )
    return !(await second.history()).pending.length
  }
  async refresh(onlyPending = false) {
    let more = false
    let snapshot: { catalog: Catalog; progress: Visit[] } | undefined
    await this.locked(this.key, async () => {
      const initial = await this.history()
      if (onlyPending && !initial.pending.length) return
      const raw = await this.storage.read(this.key)
      const received = Date.now()
      const cache = readCatalog(parse(raw), this.owner, this.language, received)
      if (raw && !cache) await this.storage.write(this.key, '')
      const events = initial.pending.slice(0, 50)
      const weekly = this.weekExchange
      const transport: CatalogExchange =
        weekly && events.length
          ? (args, signal) =>
              weekly(
                {
                  op: 'sync',
                  language: this.language,
                  known: args.p_known,
                  events: args.p_events,
                  zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                  times: Object.fromEntries(
                    events
                      .filter(e => initial.times?.[e.id])
                      .map(e => [e.id, initial.times?.[e.id]])
                  ),
                },
                signal
              )
          : this.exchange
      const response = await request(transport, {
        p_user_id: this.owner,
        p_version: 3,
        p_language: this.language,
        p_known: cache?.editions.map(e => e.edition) ?? [],
        p_events: events,
      })
      if (response === offline) {
        if (cache && freshCatalog(cache, Date.now())) {
          snapshot = { catalog: cache, progress: pendingVisits(initial) }
        }
        return
      }
      const next = mergeCatalog(
        response,
        this.owner,
        this.language,
        received,
        cache
      )
      // Remove old bodies before a potentially quota-limited write.
      if (cache) await this.storage.write(this.key, '')
      if (!next) return
      if (next.catalog.editions.length)
        await this.storage.write(this.key, JSON.stringify(next.catalog))
      const acknowledged = new Set(events.map(e => e.id))
      if (
        acknowledged.size ||
        next.progress.length ||
        initial.progress.length
      ) {
        await this.locked(this.journal, async () => {
          const current = await this.history()
          current.pending = current.pending.filter(e => !acknowledged.has(e.id))
          if (current.times)
            for (const id of acknowledged) delete current.times[id]
          more = current.pending.length > 0
          current.progress = next.progress
          await this.storage.write(this.journal, JSON.stringify(current))
          if (more) next.progress = pendingVisits(current)
        })
      }
      snapshot = next
    }).catch(() => {})
    if (more && snapshot) this.flush()
    return snapshot
  }
  async deck(scope: LearningScope, filter?: BankFilter) {
    const next = await this.refresh()
    return next
      ? catalogDeck(scope, next.catalog, next.progress, Date.now(), filter)
      : []
  }
  async lesson(scope: LearningScope, filter: BankFilter) {
    const items = await this.deck(scope, filter)
    if (!items.length) return
    return {
      word: items.map(x => x.task),
      recorder: this.recorder(items),
      guard: async (
        run: () => void,
        before: (run: () => void) => Promise<void> | void,
        close: () => void
      ) => {
        if (await this.current(items)) await before(run)
        else close()
      },
    }
  }
  async current(items: CatalogTask[]) {
    const next = await this.refresh()
    return (
      !!next &&
      freshCatalog(next.catalog, Date.now()) &&
      items.every(item =>
        next.catalog.editions.some(
          e =>
            e.edition === item.edition &&
            e.scenes.some(s => s.id === item.scene)
        )
      )
    )
  }
  flush() {
    void this.refresh(true)
  }
  private async append(entry: Attempt) {
    const at = Date.now()
    if (!validEvent(entry)) throw Error('Invalid catalog attempt')
    await this.locked(this.journal, async () => {
      const j = await this.history()
      if (!j.pending.some(e => e.id === entry.id)) {
        j.pending.push(entry)
        if (this.weekExchange) (j.times ??= {})[entry.id] = at
      }
      await this.storage.write(this.journal, JSON.stringify(j))
    })
    this.flush()
  }
  // A projection of the SAME teacher fact, never a second assessment or clock.
  teacher(item: CatalogTask, fact: import('../teacher/facts').TeacherFact) {
    const { id, task: session, platform, attempt, format } = fact
    const result =
      fact.result === 'hinted_miss' || fact.result === 'typo'
        ? 'wrong'
        : fact.result === 'void'
          ? 'disputed'
          : fact.result === 'hint'
            ? 'seen'
            : fact.result
    return this.append({
      id,
      session,
      platform,
      attempt: Math.min(3, attempt),
      edition: item.edition,
      scene: item.scene,
      result,
      help: Number(fact.result === 'hinted_miss' || fact.result === 'helped'),
      channel:
        format === 'writing'
          ? 'writing'
          : format === 'choice'
            ? 'choice'
            : 'gap',
      spans: [],
    })
  }
  recorder(items: CatalogTask[]) {
    return {
      expose: (
        step: number,
        session: string,
        id: string,
        platform: MiniEvent['platform']
      ) => {
        const item = items[step - 1]
        if (item)
          return this.append({
            id,
            session,
            platform,
            edition: item.edition,
            scene: item.scene,
            result: 'seen',
            attempt: 0,
            help: 0,
          })
      },
      record: async (event: MiniEvent) => {
        const item = items[event.step - 1]
        if (
          !item ||
          item.edition !== event.edition ||
          event.phase === 'transfer'
        )
          throw Error('Invalid catalog step')
        const { id, session, platform, attempt, help, result } = event
        const entry = {
          id,
          session,
          platform,
          attempt,
          help,
          result,
          edition: item.edition,
          scene: item.scene,
          ...(event.channel && {
            channel: event.channel,
            spans: event.spans ?? [],
          }),
        }
        await this.append(entry)
      },
    }
  }
}
