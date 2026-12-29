import type { LearningScope } from '../learning-scope'
import type { ExerciseCatalog } from './catalog-store'
import { catalogDeck, type CatalogTask } from './catalog'
import { writingFormat } from './workshop'
import type { BankFilter } from './catalog-selection'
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
  catalogAvailable?: boolean
  snapshot?: Awaited<ReturnType<ExerciseCatalog['refresh']>>
  catalogItems?: CatalogTask[]
}
export class WorkshopSession {
  private state: State = {
    busy: true,
    expanded: '',
    choice: { ...automatic, offset: Math.floor(Math.random() * 24) },
  }
  private listeners = new Set<() => void>()
  private generation = 0
  private loading = 0
  constructor(
    private read: Read,
    private progress?: ProgressConnection,
    private catalog?: ExerciseCatalog,
    private scope?: LearningScope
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
    const loading = ++this.loading
    this.update({
      busy: true,
      active: undefined,
      catalogAvailable: false,
      snapshot: undefined,
      history: undefined,
      error: false,
    })
    if (this.catalog && this.scope)
      void this.catalog.refresh().then(snapshot => {
        if (this.loading === loading && snapshot && this.scope)
          this.update({
            snapshot,
            catalogAvailable: !!catalogDeck(
              this.scope,
              snapshot.catalog,
              snapshot.progress,
              Date.now(),
              { thematic: true }
            ).length,
          })
      })
    void Promise.all([
      activeGrammar(workshopKeys, this.read),
      readProgress(this.progress),
    ]).then(([active, history]) => {
      if (this.generation === request)
        this.update({ active, history, busy: false })
    })
    return () => {
      this.loading++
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
      catalogItems: undefined,
      choice: { ...this.state.choice, offset: this.state.choice.offset + 1 },
    })
    this.load()
  }
  recorder() {
    const items = this.state.catalogItems
    return items ? this.catalog?.recorder(items) : undefined
  }
  private filter(
    library: GrammarLibrary,
    thematic = false,
    mistakes = false
  ): BankFilter {
    const { collection, goals, format } = this.state.choice
    return {
      cards: library
        .filter(c => !collection || c.id === collection)
        .flatMap(c => c.pins ?? []),
      thematic: thematic && !collection,
      goals,
      mistakes,
      writing: writingFormat(format),
      seconds: 300,
      limit:
        format === 'mix' || format === 'gap' || writingFormat(format) ? 4 : 0,
    }
  }
  available(library: GrammarLibrary, thematic = false, mistakes = false) {
    const { snapshot } = this.state
    return this.scope && snapshot
      ? catalogDeck(
          this.scope,
          snapshot.catalog,
          snapshot.progress,
          Date.now(),
          this.filter(library, thematic, mistakes)
        ).length
      : 0
  }
  menuOptions(library: GrammarLibrary, legacyCount: number) {
    const own = this.available(library)
    const more = own ? 0 : this.available(library, true)
    const retry = this.available(library, true, true)
    const ru = this.scope?.language === 'ru'
    const canStart = !!(own || legacyCount)
    const options = []
    if (retry)
      options.push({
        mistakes: true,
        label:
          (ru ? 'Повторить после ошибок' : 'Practise mistakes') + ' · ' + retry,
      })
    if (more)
      options.push({
        mistakes: false,
        label: (ru ? 'Тематические примеры' : 'Topic examples') + ' · ' + more,
      })
    return {
      options,
      canStart,
      empty: !this.state.active?.length && !this.state.catalogAvailable,
      startDisabled: this.state.busy || !canStart,
      startLabel: own
        ? (ru ? 'Практика по моим словам' : 'Practise my words') + ' · ' + own
        : undefined,
    }
  }
  async startCatalog(
    before: (fn: () => void) => Promise<void>,
    library?: GrammarLibrary,
    mistakes = false
  ) {
    if (!this.catalog || !this.scope || this.state.busy || this.state.deck)
      return
    const id = ++this.generation
    this.update({ busy: true })
    try {
      const items = await this.catalog.deck(
        this.scope,
        library ? this.filter(library, true, mistakes) : undefined
      )
      if (id !== this.generation) return
      if (!items.length) {
        this.load()
        return
      }
      await before(() => {
        if (id === this.generation)
          this.update({
            deck: items.map(x => x.task),
            catalogItems: items,
            route: mistakes ? 'mistakes' : 'normal',
          })
      })
    } finally {
      if (id === this.generation) this.update({ busy: false })
    }
  }
  async advance(action: () => void, before: (fn: () => void) => Promise<void>) {
    const deck = this.state.deck,
      id = this.generation
    if (!deck) return
    const items = this.state.catalogItems
    const active = items
      ? await this.catalog?.current(items)
      : await activeGrammar(workshopKeys, this.read)
    if (this.generation !== id) return
    if (
      Array.isArray(active)
        ? deck.some(q => !q.grammar || !active.includes(q.grammar.edition))
        : !active
    ) {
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
    if (this.state.busy || this.state.deck) return
    const request = ++this.generation
    this.update({ busy: true })
    try {
      const [active, history, bank] = await Promise.all([
        activeGrammar(workshopKeys, this.read),
        readProgress(this.progress),
        route === 'normal' && this.catalog
          ? this.catalog.deck(scope, this.filter(library))
          : undefined,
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
      const items = bank?.length ? bank : undefined
      let deck = items
        ? items.map(i => i.task)
        : route === 'normal'
          ? normal
          : route === 'weekly'
            ? []
            : path[route]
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
          if (request === this.generation)
            this.update({ deck, route, catalogItems: items })
        })
    } finally {
      if (request === this.generation) this.update({ busy: false })
    }
  }
}
