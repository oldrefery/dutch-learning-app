import type { LearningScope } from '../learning-scope'
import type { MiniTask } from '../mini-lesson'
import {
  readProgress,
  type GrammarProgress,
  type ProgressConnection,
} from './progression'
import { activeGrammar, grammarTransfer } from './bank'
import {
  automatic,
  workshop,
  workshopKeys,
  type WorkshopChoice,
  type GrammarLibrary,
} from './workshop'

export type WorkshopProps = {
  quick?: boolean
  owner: string
  scope: LearningScope
  library: GrammarLibrary
  back: () => void
}
type Read = (signal: AbortSignal) => Promise<unknown>
export type PracticeRoute =
  'normal' | 'easier' | 'diagnostic' | 'weekly' | 'mistakes'
type State = {
  error?: boolean
  route?: PracticeRoute
  history?: GrammarProgress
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
  constructor(
    private read: Read,
    private progress?: ProgressConnection
  ) {}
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
    this.update({
      busy: true,
      active: undefined,
      history: undefined,
      error: false,
    })
    void Promise.all([
      activeGrammar(workshopKeys, this.read),
      readProgress(this.progress),
    ]).then(([active, history]) => {
      if (this.generation === request)
        this.update({ active, history, busy: false })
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
  async advance(action: () => void, before: (fn: () => void) => Promise<void>) {
    const deck = this.state.deck,
      id = this.generation
    if (!deck) return
    const active = await activeGrammar(workshopKeys, this.read)
    if (this.generation !== id) return
    if (deck.some(q => !q.grammar || !active.includes(q.grammar.edition))) {
      this.menu()
      return
    }
    await before(() => {
      if (id === this.generation) action()
    })
  }
  async start(
    scope: LearningScope,
    library: GrammarLibrary,
    before: (action: () => void) => Promise<void>,
    route: PracticeRoute = 'normal'
  ) {
    if (this.state.busy || !this.state.active?.length || this.state.deck) return
    const request = ++this.generation
    this.update({ busy: true })
    try {
      const [active, history] = await Promise.all([
        activeGrammar(workshopKeys, this.read),
        readProgress(this.progress),
      ])
      if (request !== this.generation) return
      this.update({ active, history, error: false })
      const { deck: normal, path } = workshop(
        scope,
        active,
        library,
        this.state.choice,
        history
      )
      let deck =
        route === 'normal' ? normal : route === 'weekly' ? [] : path[route]
      if (route === 'weekly') {
        const transfer = path.transfer
        if (transfer && history) {
          let allowed = false
          await before(() => {
            allowed = true
          })
          if (!allowed || request !== this.generation) return
          const confirmed = await readProgress(this.progress, transfer.edition)
          if (request !== this.generation) return
          if (confirmed?.day === history.day) {
            const task = grammarTransfer(scope, active, {
              ...transfer,
              today: history.day,
              online: true,
              seen: [],
              opened: false,
            })
            if (task) deck = [task]
          }
        }
      }
      if (!deck.length) {
        this.update({ error: true })
        return
      }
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
          if (request === this.generation) this.update({ deck, route })
        })
    } finally {
      if (request === this.generation) this.update({ busy: false })
    }
  }
}
