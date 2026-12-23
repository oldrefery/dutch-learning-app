import { serialize, type Storage } from './practice-storage'
import {
  intersectScope,
  isScope,
  scopeKey,
  starterScope,
  type LearningScope,
  type scopeMessages,
} from './learning-scope'

export type ProfileRecord = {
  owner: string
  revision: number
  profile: LearningScope
}
export type ScopeExchange = (
  owner: string,
  signal: AbortSignal,
  write?: ProfileRecord
) => Promise<unknown>
type Cached = ProfileRecord & { pending: boolean }
type Status = keyof typeof scopeMessages
const initial = {
  profile: starterScope,
  revision: 0,
  status: 'loading' as Status,
}
export const scopeStorageKey = (owner: string) => 'woordenaar:scope:v1:' + owner
function read(owner: string, value: unknown) {
  const r = value as ProfileRecord & { conflict: boolean }
  if (
    !r ||
    r.owner !== owner ||
    !Number.isSafeInteger(r.revision) ||
    r.revision < 0 ||
    typeof r.conflict !== 'boolean'
  )
    throw Error('Profile mismatch')
  if (r.revision === 0 && r.profile === null)
    return { ...r, profile: starterScope }
  if (!isScope(r.profile) || !r.revision)
    throw Error('Invalid learning profile')
  return r
}
function cache(owner: string, value: string | null): Cached {
  if (!value) return { ...initial, owner, pending: false }
  const row = JSON.parse(value)
  if (
    row?.owner !== owner ||
    !isScope(row.profile) ||
    typeof row.pending !== 'boolean' ||
    !Number.isSafeInteger(row.revision) ||
    row.revision < 0
  )
    throw Error('Invalid cache')
  return row
}
const same = (a: LearningScope, b: LearningScope) => scopeKey(a) === scopeKey(b)
export class LearningProfile {
  private state = initial
  private listeners = new Set<() => void>()
  private refreshTask?: Promise<void>
  private advancing = false
  private key: string
  constructor(
    private owner: string,
    private storage: Storage,
    private exchange: ScopeExchange
  ) {
    this.key = scopeStorageKey(owner)
  }
  snapshot = () => this.state
  serverSnapshot = () => initial
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private notify(row: Pick<Cached, 'revision' | 'profile'>, status: Status) {
    if (
      this.state.status === status &&
      this.state.revision === row.revision &&
      same(this.state.profile, row.profile)
    )
      return
    const profile = same(this.state.profile, row.profile)
      ? this.state.profile
      : row.profile
    this.state = { revision: row.revision, profile, status }
    this.listeners.forEach(fn => fn())
  }
  private async request(write?: ProfileRecord) {
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort()
          reject(Error('Profile timeout'))
        }, 4500)
      })
      return read(
        this.owner,
        await Promise.race([
          this.exchange(this.owner, controller.signal, write),
          timeout,
        ])
      )
    } finally {
      clearTimeout(timer)
    }
  }
  // Keep a durable narrowing before the first network call. Never queue
  // an expansion. A stale write may only converge toward the intersection.
  private async reconcile(local: Cached, change?: ProfileRecord) {
    const { owner } = local
    let write = change ?? (local.pending ? local : undefined)
    let fallback = local
    let conflict = false
    if (change) {
      const limited = intersectScope(change.profile, local.profile)
      if (!same(limited, local.profile)) {
        fallback = { ...local, profile: limited, pending: true }
        this.notify(fallback, 'syncing')
        await this.storage.write(this.key, JSON.stringify(fallback))
      }
      if (local.pending || change.revision !== local.revision) {
        write = { ...local, profile: limited }
        conflict = !same(change.profile, limited)
      }
    }
    for (let tries = 0; tries < 3; tries++) {
      let remote
      try {
        remote = await this.request(write)
      } catch {
        break
      }
      if (remote.revision < fallback.revision) break
      if (!remote.conflict) {
        const saved = {
          owner,
          profile: remote.profile,
          revision: remote.revision,
          pending: false,
        }
        if (
          local.pending ||
          change ||
          !same(local.profile, saved.profile) ||
          local.revision !== saved.revision
        )
          await this.storage.write(this.key, JSON.stringify(saved))
        this.notify(saved, conflict ? 'conflict' : 'ready')
        return
      }
      if (!write) break
      conflict = true
      const profile = intersectScope(write.profile, remote.profile)
      fallback = {
        owner,
        profile: intersectScope(fallback.profile, profile),
        revision: remote.revision,
        pending: true,
      }
      await this.storage.write(this.key, JSON.stringify(fallback))
      write = fallback
    }
    // A previous unrestricted grant cannot be established on a failed read.
    this.notify(
      { ...fallback, profile: intersectScope(fallback.profile, starterScope) },
      fallback.pending ? 'pending' : 'offline'
    )
  }
  private run(change?: ProfileRecord) {
    const work = async () => {
      const raw = await this.storage.read(this.key)
      await this.reconcile(cache(this.owner, raw), change)
    }
    return serialize(
      this.key,
      () => this.storage.exclusive?.(this.key, work) ?? work()
    ).catch(() =>
      this.notify(
        {
          ...this.state,
          profile: intersectScope(this.state.profile, starterScope),
        },
        'error'
      )
    )
  }
  refresh = () =>
    (this.refreshTask ??= this.run().finally(() => {
      this.refreshTask = undefined
    }))
  save = (profile: LearningScope, revision: number) => {
    if (!isScope(profile)) throw Error('Invalid profile')
    const record = { owner: this.owner, revision, profile }
    this.notify(
      { ...this.state, profile: intersectScope(profile, this.state.profile) },
      'syncing'
    )
    return this.run(record)
  }
  // Changing the scope invalidates the mounted deck. Never advance an old one.
  before = async (action: () => void) => {
    const previous = this.state
    if (this.advancing || previous.status === 'syncing') return
    this.advancing = true
    try {
      await this.refresh()
    } finally {
      this.advancing = false
    }
    if (
      this.state.revision === previous.revision &&
      same(this.state.profile, previous.profile) &&
      this.state.status !== 'syncing'
    )
      action()
  }
}
