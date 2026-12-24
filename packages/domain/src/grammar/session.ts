import type { LearningScope } from '../learning-scope'
import type { MiniTask } from '../mini-lesson'
import { activeGrammar } from './bank'
import {
  automatic,
  workshop,
  workshopKeys,
  type WorkshopChoice,
  type GrammarLibrary,
} from './workshop'

export type WorkshopProps = {
  owner: string
  scope: LearningScope
  library: GrammarLibrary
  back: () => void
}
type Read = (signal: AbortSignal) => Promise<unknown>
type State = {
  active?: string[]
  busy: boolean
  expanded: string
  choice: WorkshopChoice
  deck?: MiniTask[]
}
export class WorkshopSession {
  private state: State = {
    busy: true,
    expanded: '',
    choice: { ...automatic, offset: Math.floor(Math.random() * 24) },
  }
  private listeners = new Set<() => void>()
  private generation = 0
  constructor(private read: Read) {}
  snapshot = () => this.state
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private update(patch: Partial<State>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach(cb => cb())
  }
  load = () => {
    const request = ++this.generation
    this.update({ busy: true, active: undefined })
    void activeGrammar(workshopKeys, this.read).then(active => {
      if (this.generation === request) this.update({ active, busy: false })
    })
    return () => {
      this.generation++
    }
  }
  expand = (id: string) =>
    this.update({ expanded: this.state.expanded === id ? '' : id })
  choose = (patch: Partial<WorkshopChoice>) => {
    this.generation++
    this.update({ busy: false, choice: { ...this.state.choice, ...patch } })
  }
  toggle = (id: string) => {
    const { goals } = this.state.choice
    this.choose({
      goals: goals.includes(id) ? goals.filter(x => x !== id) : [...goals, id],
    })
  }
  menu = () => {
    this.update({
      deck: undefined,
      choice: { ...this.state.choice, offset: this.state.choice.offset + 1 },
    })
    this.load()
  }
  async start(
    scope: LearningScope,
    library: GrammarLibrary,
    before: (action: () => void) => Promise<void>
  ) {
    if (this.state.busy || !this.state.active?.length || this.state.deck) return
    const request = ++this.generation
    this.update({ busy: true })
    try {
      const active = await activeGrammar(workshopKeys, this.read)
      if (request !== this.generation) return
      this.update({ active })
      const { deck } = workshop(scope, active, library, this.state.choice)
      for (const task of deck) {
        if (!task.blocks) continue
        const blocks = [...task.blocks]
        for (let i = blocks.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1))
          ;[blocks[i], blocks[j]] = [blocks[j], blocks[i]]
        }
        if (!task.answers.some(([line]) => line === blocks.join(' ')))
          task.blocks = blocks
      }
      if (deck.length)
        await before(() => {
          if (request === this.generation) this.update({ deck })
        })
    } finally {
      if (request === this.generation) this.update({ busy: false })
    }
  }
}
