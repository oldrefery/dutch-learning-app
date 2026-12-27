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

type Attempt = {
  id: string
  session: string
  edition: string
  scene: string
  platform: MiniEvent['platform']
  attempt: number
  help: number
  result: MiniEvent['result']
}
type Journal = {
  owner: string
  language: string
  progress: Visit[]
  pending: Attempt[]
}
type Language = LearningScope['language']
export type CatalogExchange = (
  args: {
    p_user_id: string
    p_version: 2
    p_language: Language
    p_known: string[]
    p_events: Attempt[]
  },
  signal: AbortSignal
) => Promise<unknown>

function validEvent(e: Attempt) {
  return (
    !!e &&
    Object.keys(e).length === 8 &&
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
    private exchange: CatalogExchange
  ) {
    this.key = 'woordenaar:catalog:v2:' + owner + ':' + language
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
      const response = await request(this.exchange, {
        p_user_id: this.owner,
        p_version: 2,
        p_language: this.language,
        p_known: cache?.editions.map(e => e.edition) ?? [],
        p_events: events,
      })
      if (response === offline) {
        if (cache && freshCatalog(cache, Date.now())) {
          const seen = new Set<string>()
          const progress = initial.progress.slice()
          for (const row of initial.pending) {
            const key = row.session + row.edition + row.scene
            if (seen.has(key)) continue
            seen.add(key)
            const visit = progress.find(
              v => v.edition === row.edition && v.scene === row.scene
            )
            if (visit) visit.visits++
            else
              progress.push({
                edition: row.edition,
                scene: row.scene,
                visits: 1,
              })
          }
          snapshot = { catalog: cache, progress }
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
          more = current.pending.length > 0
          current.progress = next.progress
          await this.storage.write(this.journal, JSON.stringify(current))
        })
      }
      snapshot = next
    }).catch(() => {})
    if (more && snapshot) this.flush()
    return snapshot
  }
  async deck(scope: LearningScope) {
    const next = await this.refresh()
    return next
      ? catalogDeck(scope, next.catalog, next.progress, Date.now())
      : []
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
  recorder(items: CatalogTask[]) {
    return {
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
        }
        if (!validEvent(entry)) throw Error('Invalid catalog attempt')
        await this.locked(this.journal, async () => {
          const j = await this.history()
          if (!j.pending.some(e => e.id === id)) j.pending.push(entry)
          await this.storage.write(this.journal, JSON.stringify(j))
        })
        this.flush()
      },
    }
  }
}
