import {
  ILLUSTRATION_LIMIT,
  MAX_ILLUSTRATION_DESCRIPTION,
} from './word-illustration'
import { illustrationRemaining } from './shared-illustrations'
import type { Storage } from './practice-storage'

type State = {
  remaining: number | null
  previous: string
  next?: number
  remember: boolean
  storageError?: boolean
}
export class IllustrationTools {
  private state: State = { remaining: null, previous: '', remember: false }
  private listeners = new Set<() => void>()
  private generation = 0
  private editing = 0
  private timer?: ReturnType<typeof setTimeout>
  constructor(
    private readQuota: () => Promise<unknown>,
    private storage: Storage,
    private key?: string
  ) {}
  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private update(fields: Partial<State>) {
    this.state = { ...this.state, ...fields }
    for (const f of this.listeners) f()
  }
  mount = () => {
    void this.refresh()
    const id = ++this.editing
    if (this.key)
      void this.storage
        .read(this.key)
        .then(previous => {
          if (
            id === this.editing &&
            previous &&
            previous.length <= MAX_ILLUSTRATION_DESCRIPTION
          )
            this.update({ previous, remember: true })
        })
        .catch(() => {})
    return () => {
      this.editing++
      this.generation++
      clearTimeout(this.timer)
    }
  }
  refresh = async () => {
    const id = ++this.generation
    clearTimeout(this.timer)
    try {
      const data = await this.readQuota()
      if (this.generation !== id) return
      const remaining = illustrationRemaining(data)
      const delay = (data as { retryAfterSeconds?: number } | null)
        ?.retryAfterSeconds
      this.update({
        remaining,
        next: remaining === 0 && delay ? Date.now() + delay * 1000 : undefined,
      })
      if (
        remaining === 0 &&
        delay &&
        Number.isInteger(delay) &&
        delay > 0 &&
        delay <= 86400
      )
        this.timer = setTimeout(() => void this.refresh(), (delay + 1) * 1000)
    } catch {
      if (this.generation === id) this.update({ remaining: null })
    }
  }
  applied(action: string, description: string) {
    if (action === 'save-personal' || action === 'use')
      void this.save(description)
    if (action === 'reset-personal') this.remember(false)
  }
  generated(data: unknown) {
    const remaining = illustrationRemaining(data)
    if (remaining === null) return
    ++this.generation
    clearTimeout(this.timer)
    this.update({ remaining })
    if (!remaining) void this.refresh()
  }
  remember = (on: boolean) => {
    ++this.editing
    this.update({ remember: on, storageError: false })
    if (!on) void this.save('')
  }
  // The text never goes in the illustration cache or the approval payload.
  // Persistence is optional, local to an owner/card and only on confirmation.
  save = async (description: string) => {
    const id = ++this.editing
    const previous = description.trim()
    this.update({ previous, storageError: false })
    if (!this.key) return
    try {
      await this.storage.write(this.key, this.state.remember ? previous : '')
    } catch {
      if (id === this.editing) this.update({ storageError: true })
    }
  }
}
export function illustrationToolKey(
  user?: string,
  word?: string,
  entry?: string
) {
  return user && word
    ? 'woordenaar:illustration-cue:v1:' +
        JSON.stringify([user, word, entry ?? ''])
    : undefined
}
export function quotaLabel(remaining: number | null, next?: number) {
  if (remaining === 0 && next)
    return `0 of ${ILLUSTRATION_LIMIT} previews left. Try again after ${new Date(next).toLocaleString(undefined, { hour: '2-digit', minute: '2-digit', month: 'short', day: 'numeric' })}.`
  return remaining === null
    ? `Up to ${ILLUSTRATION_LIMIT} previews per 24 hours. Failed generations don’t count.`
    : `${remaining} of ${ILLUSTRATION_LIMIT} previews left in this 24-hour period. Failed generations don’t count.`
}
