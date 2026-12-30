import userEvent from '@testing-library/user-event'
import { LearningProfile, type CatalogExchange } from '@woordenaar/domain'
import {
  catalogReply,
  syncCatalog,
  weekReply,
  id,
  other,
} from '../../../../../packages/domain/test/graded-catalog'
import { PracticeGate } from '@/features/settings/useLearningProfile'
import { GrammarWorkshop } from './GrammarWorkshop'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import {
  grammarPractice,
  automatic,
  starterScope,
  openScope,
  changeTopic,
  grammarLibrary,
  workshop,
  workshopKeys,
  MiniRound,
  miniView,
  gradeMini,
  WorkshopSession,
  preparePrepositionMaterial,
  type MiniEvent,
} from '@woordenaar/domain'
import { published } from '../../../../../packages/domain/src/grammar/release'
import { Lesson } from './MiniLesson'
import { ScopedPractice } from './ScopedPractice'
const mockRpc = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: mockRpc }),
}))
const ids = workshopKeys.split(',')
const fixture = {
  word_id: 'private-id',
  collection_id: 'mine',
  part_of_speech: 'verb',
  article: null,
  preposition: null,
  examples: [{ nl: 'Private sentence' }],
  dutch_lemma: 'schrijven',
  translations: { ru: ['писать'], en: ['to write'] },
}
const library = grammarLibrary(
  [
    fixture,
    { ...fixture, collection_id: 'empty', dictionary_content_conflict: true },
  ],
  [
    { id: 'mine', name: 'A1' },
    { id: 'empty', name: 'B2' },
  ]
)
test('nine groups, collection limits, multiple topics, and a hard starter boundary through hints and answers', () => {
  const menu = workshop(openScope, ids, [], automatic)
  expect(menu.categories).toHaveLength(9)
  expect(menu.categories.every(c => c.count > 0)).toBe(true)
  expect(menu.categories.flatMap(c => c.items)).toHaveLength(24)
  expect(JSON.stringify(library)).not.toMatch(/Private|private-id|писать/)
  expect(
    workshop(starterScope, ids, library, { ...automatic, collection: 'empty' })
      .deck
  ).toEqual([])
  expect(
    workshop(starterScope, ids, library, {
      ...automatic,
      collection: 'mine',
      format: 'gap',
    }).deck.map(q => q.prompt)
  ).toEqual(['Ik ___ een brief.', 'Ik ___ mijn naam.'])
  const topics = workshop(starterScope, ids, [], {
    ...automatic,
    goals: ['article', 'be'],
  })
  expect(topics.deck).toHaveLength(4)
  for (const { id: format } of menu.choices) {
    const restricted = workshop(starterScope, ids, [], { ...automatic, format })
    const tasks = restricted.categories.flatMap(c =>
      c.items.flatMap(o => o.tasks)
    )
    expect(tasks.length).toBeGreaterThan(0)
    expect(tasks.every(q => ids.slice(0, 8).includes(q.grammar!.edition))).toBe(
      true
    )
    expect(JSON.stringify(tasks)).not.toMatch(
      /gefietst|lazen|omdat|werkt mijn zus|kinderen|zouden/
    )
    for (const item of workshop(openScope, ids, [], {
      ...automatic,
      format,
    }).categories.flatMap(c => c.items)) {
      const entry = published.find(e => e.id === item.id)!
      for (const q of item.tasks) {
        expect(q.grammar?.phase).not.toBe('transfer')
        expect(q.cue).not.toBe(entry.tasks[2].cue.ru)
        expect(gradeMini(q, q.answers[0]).every(Boolean)).toBe(true)
        if (q.incorrect) expect(gradeMini(q, [q.incorrect])).toEqual([false])
        if (q.choices) expect(q.choices).toContain(q.answers[0][0])
        if (q.blocks)
          for (const [line] of q.answers) {
            const built = [...q.blocks]
              .sort((a, b) => b.length - a.length)
              .reduce((s, b) => s.replace(b, ' '), line)
            expect(built.trim()).toBe('')
          }
      }
    }
  }
  const learning = changeTopic(starterScope, 'perfect', 1)
  const motion = { ...automatic, goals: ['motion'] }
  expect(workshop(learning, ids, [], motion).deck).toHaveLength(1)
  expect(workshop(starterScope, ids, [], motion).deck).toHaveLength(0)
  expect(workshop(openScope, [], [], motion).deck).toHaveLength(0)
  expect(
    workshop({ ...openScope, language: 'en' }, ids, [], motion).deck[0].cue
  ).toMatch(/cycled/)
})
test('only valid orders can be submitted. Alternative V2, feedback, no duplicate, no learner text', async () => {
  const tasks = workshop(openScope, ids, [], {
    ...automatic,
    format: 'order',
    goals: ['fronting'],
  }).deck
  const events: MiniEvent[] = []
  const round = new MiniRound(
    {
      record: async e => {
        events.push(e)
      },
    },
    openScope,
    tasks,
    'ios',
    () => String(events.length)
  )
  const blocks = tasks[1].blocks!
  round.arrange([0, 0])
  round.arrange([10])
  await round.submit()
  expect(events).toHaveLength(0)
  round.arrange([0, 1, 2, 3])
  await round.submit()
  round.arrange(
    ['thuis', 'werk', 'jij', 'meestal'].map(s => tasks[0].blocks!.indexOf(s))
  )
  await round.submit()
  expect(round.snapshot().done).toBe('corrected')
  round.next()
  round.arrange(['mijn zus', 'werkt', 'in Utrecht'].map(s => blocks.indexOf(s)))
  await Promise.all([round.submit(), round.submit()])
  expect(miniView(openScope, round.snapshot()).sentence).toBe(
    'Mijn zus werkt in Utrecht.'
  )
  expect(events.map(e => e.result)).toEqual(['wrong', 'corrected', 'right'])
  expect(JSON.stringify(events)).not.toMatch(/Utrecht|thuis/)
})
test('a late response cannot open a different selection or withdrawn task', async () => {
  let resolve!: (r: string[]) => void
  const read = jest
    .fn()
    .mockResolvedValueOnce(ids)
    .mockImplementationOnce(
      () =>
        new Promise(r => {
          resolve = r
        })
    )
    .mockResolvedValue([])
  const session = new WorkshopSession(read)
  session.load()
  await waitFor(() => expect(session.snapshot().active).toEqual(ids))
  const before = jest.fn()
  const promise = session.start(openScope, [], before)
  session.toggle('motion')
  resolve(ids)
  await promise
  await session.start(openScope, [], before)
  expect(session.snapshot().deck).toBeUndefined()
  expect(before).not.toHaveBeenCalled()
})
test('open Grammar, retry a failed catalog, select topic, reorder by keyboard and return', async () => {
  const old = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
  let fail = true
  mockRpc.mockImplementation((name, args) => ({
    abortSignal: async () => {
      if (name === 'grammar_catalog_v1' && fail) {
        fail = false
        throw Error('offline')
      }
      return {
        data:
          name === 'grammar_catalog_v1'
            ? ids
            : name === 'learning_scope_v2'
              ? {
                  owner: args.p_user_id,
                  revision: 1,
                  profile: starterScope,
                  conflict: false,
                }
              : true,
        error: null,
      }
    },
  }))
  try {
    render(
      <ScopedPractice
        userId="grammar-web"
        library={library}
        material={preparePrepositionMaterial([])}
        questions={{ articles: [], prepositions: [] }}
      />
    )
    const click = async (name: string | RegExp) =>
      fireEvent.click(await screen.findByRole('button', { name }))
    await click('Грамматика')
    await click('Повторить загрузку')
    expect(
      mockRpc.mock.calls.map(x => x[0]).filter(n => n === 'grammar_catalog_v1')
    ).toHaveLength(2)
    fireEvent.change(await screen.findByLabelText(/Формат/), {
      target: { value: 'order' },
    })
    await click(/Простая фраза/)
    fireEvent.click(screen.getByRole('checkbox', { name: /Быть/ }))
    await click('Начать · 2')
    await click('ben')
    await click('ik')
    fireEvent.keyDown(screen.getByRole('button', { name: 'Убрать · ik' }), {
      key: 'ArrowLeft',
      altKey: true,
    })
    await click('thuis')
    await click('Проверить')
    expect(await screen.findByText('Ik ben thuis.')).toBeVisible()
    await click('К темам')
    await click('К выбору заданий')
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Грамматика' })).toHaveFocus()
    )
  } finally {
    if (old === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = old
  }
})

test('themes use only currently available starter prompts, including the follow-up', () => {
  const themes = workshop(starterScope, ids, [], automatic).themes
  expect(themes.length).toBeGreaterThan(0)
  for (const theme of themes) {
    const { deck } = workshop(starterScope, ids, [], {
      ...automatic,
      goals: theme.goals,
    })
    expect(deck.length).toBeGreaterThan(0)
    expect(theme.goals).not.toEqual(expect.arrayContaining(['read-past']))
    for (const task of deck) expect(task.grammar?.phase).not.toBe('transfer')
  }
  expect(workshop(starterScope, [], [], automatic).themes).toEqual([])
  expect(
    workshop(starterScope, ids, [], { ...automatic, collection: 'empty' })
      .themes
  ).toEqual([])
})

test('choose ken by keyboard with a retry and continue once', async () => {
  const user = userEvent.setup()
  const tasks = grammarPractice(openScope, ids, [], 'lesson')
  const deck = ['familiar', 'children'].map(
    goal => tasks.find(g => g.goal === goal)!.task
  )
  const record = jest.fn().mockResolvedValue(undefined)
  render(
    <Lesson
      recorder={{ record }}
      owner="familiar-keys"
      word={deck}
      scope={openScope}
      catalog={ids}
      before={async run => run()}
      back={() => {}}
    />
  )
  const prompt = screen.getByRole('heading')
  expect(prompt).toHaveFocus()
  const choice = (name: string) => screen.getByRole('button', { name })
  expect(choice('ken')).toHaveAttribute('aria-keyshortcuts', '1')
  await user.keyboard('{ArrowLeft}')
  expect(choice('kent')).toHaveFocus()
  await user.keyboard('{ArrowRight}{ArrowRight}')
  expect(choice('weet')).toHaveFocus()
  expect(record).not.toHaveBeenCalled()
  await user.keyboard('3')
  await waitFor(() => expect(record).toHaveBeenCalledTimes(1))
  expect(record.mock.calls[0][0].result).toBe('wrong')
  await waitFor(() => expect(prompt).toHaveFocus())
  await user.keyboard('{ArrowRight}{Enter}')
  await waitFor(() => expect(prompt).toHaveTextContent('Ik ken mijn buurman.'))
  expect(record.mock.calls[1][0].result).toBe('corrected')
  await user.keyboard('2{Enter}')
  expect(record).toHaveBeenCalledTimes(2)
  const field = await screen.findByRole('textbox')
  await waitFor(() => expect(field).toHaveFocus())
  await user.keyboard('13{ArrowLeft}2')
  expect(field).toHaveValue('123')
})

test('full sentences earn first-try credit in both gap exercises', async () => {
  const platform = 'web'
  const id = workshopKeys.split(',')
  const tasks = [
    grammarPractice(openScope, id, [], 'lesson').find(
      g => g.goal === 'children'
    )!.task,
    grammarPractice(openScope, id, [], 'independent').find(
      g => g.goal === 'ending'
    )!.task,
  ]

  render(
    <Lesson
      owner={'gaps-' + platform}
      word={tasks}
      scope={openScope}
      catalog={id}
      before={async run => run()}
      back={() => {}}
    />
  )
  for (const value of ['de kinderen spelen', 'De kleine hond slaapt.']) {
    fireEvent.change(await screen.findByRole('textbox'), { target: { value } })
    fireEvent.click(screen.getByText('Проверить'))
    expect(await screen.findByText('Сразу без подсказки')).toBeVisible()
    expect(document.querySelector('s')).toBeNull()
    if (value === 'de kinderen spelen')
      fireEvent.click(screen.getByText('Дальше'))
  }
})

test.each([false, true])(
  'signed-in web catalog, revoke before submission %s',
  async revoke => {
    let withdrawn = false
    const platform = 'web'
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
    const gate = new LearningProfile(
      id,
      { read: async () => null, write: async () => {} },
      async () => ({
        owner: id,
        revision: 1,
        profile: starterScope,
        conflict: false,
      })
    )
    await gate.refresh()
    const sent: Parameters<CatalogExchange>[0][] = []
    mockRpc.mockImplementation((name, args) => ({
      abortSignal: async () => {
        if (
          name === 'grammar_catalog_v2' ||
          (name === 'graded_week_v1' && syncCatalog(args))
        ) {
          const a =
            syncCatalog(args) ?? (args as Parameters<CatalogExchange>[0])
          sent.push(a)
          return {
            data:
              a.p_user_id === id
                ? {
                    ...catalogReply(a),
                    ...(withdrawn && { active: [], changed: [] }),
                  }
                : null,
            error: null,
          }
        }
        return { data: name === 'grammar_catalog_v1' ? [] : null, error: null }
      },
    }))
    const view = (owner: string) => (
      <PracticeGate.Provider value={gate}>
        <GrammarWorkshop
          scope={starterScope}
          owner={owner}
          back={() => {}}
          library={[]}
        />
      </PracticeGate.Provider>
    )
    try {
      const { rerender } = render(view(id))
      fireEvent.click(await screen.findByText('Тематические примеры · 1'))
      fireEvent.change(await screen.findByRole('textbox'), {
        target: { value: 'ik BEN thuis' },
      })
      withdrawn = revoke
      fireEvent.click(screen.getByText('Проверить'))
      if (revoke) {
        await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
        expect(screen.queryByText('Сразу без подсказки')).toBeNull()
        expect(sent.flatMap(a => a.p_events)).toEqual([
          expect.objectContaining({
            scene: 'home',
            result: 'seen',
            attempt: 0,
          }),
        ])
        return
      }
      expect(await screen.findByText('Сразу без подсказки')).toBeVisible()
      expect(sent.flatMap(a => a.p_events)).toEqual([
        expect.objectContaining({ scene: 'home', result: 'seen', attempt: 0 }),
        expect.objectContaining({ platform, scene: 'home', result: 'right' }),
      ])
      rerender(view(other))
      expect(screen.queryByText('Сразу без подсказки')).toBeNull()
      expect(screen.queryByText('Ik ben thuis.')).toBeNull()
    } finally {
      localStorage.clear()
      if (url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
      else process.env.NEXT_PUBLIC_SUPABASE_URL = url
    }
  }
)

test('weekly check by request only on web', async () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321'
  const gate = new LearningProfile(
    id,
    { read: async () => null, write: async () => {} },
    async () => ({
      owner: id,
      revision: 1,
      profile: starterScope,
      conflict: false,
    })
  )
  await gate.refresh()
  const sent: unknown[] = []
  mockRpc.mockImplementation((name, args) => ({
    abortSignal: async () => {
      sent.push(args)
      return { data: weekReply(name, args), error: null }
    },
  }))
  try {
    render(
      <PracticeGate.Provider value={gate}>
        <GrammarWorkshop
          scope={starterScope}
          owner={id}
          back={() => {}}
          library={[]}
        />
      </PracticeGate.Provider>
    )
    const button = await screen.findByText(/Неделя спустя/)
    expect(screen.queryByText('Я на рынке.')).toBeNull()
    expect(JSON.stringify(sent)).not.toContain('"claim"')
    fireEvent.click(button)
    expect(await screen.findByText('Я на рынке.')).toBeVisible()
    const field = await screen.findByRole('textbox')
    fireEvent.change(field, { target: { value: 'ben' } })
    fireEvent(document, new Event('visibilitychange'))
    await waitFor(() => expect(JSON.stringify(sent)).toContain('"validate"'))
    expect(field).toHaveValue('ben')
    expect(JSON.stringify(sent).match(/"claim"/g)).toHaveLength(1)
    fireEvent.click(screen.getByText('Проверить'))
    await waitFor(() =>
      expect(sent).toContainEqual(
        expect.objectContaining({
          p_request: expect.objectContaining({
            op: 'submit',
            result: 'right',
            attempt: 1,
            help: 0,
          }),
        })
      )
    )
    expect(JSON.stringify(sent)).not.toMatch(/markt|\bben\b/)
  } finally {
    localStorage.clear()
    if (url === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = url
  }
})

test('two gaps support Enter, an unassisted retry, a dispute and an explicit review day', async () => {
  const user = userEvent.setup()
  const record = jest.fn(async () => {})
  const weekly = { kind: 'review' as const, edition: id, day: 3 }
  render(
    <Lesson
      recorder={{ record }}
      owner={id}
      weekly={weekly}
      measure="grammar"
      scope={starterScope}
      back={() => {}}
      catalog={[]}
      before={async run => run()}
      word={[
        {
          kind: 'pair',
          grammar: { edition: id, phase: 'independent' },
          cue: 'Я жду тебя.',
          instruction: 'Вставьте два слова',
          prompt: 'Ik ___ ___ jou.',
          answers: [['wacht', 'op']],
          why: 'Wachten op.',
        },
      ]}
    />
  )
  expect(screen.getByText(/Короткое повторение · день 3/)).toBeVisible()
  expect(screen.queryByText(/Проверка через неделю/)).toBeNull()
  const [a, b] = screen.getAllByRole('textbox')
  await user.type(a, 'wacht{Enter}')
  expect(b).toHaveFocus()
  expect(record).not.toHaveBeenCalled()
  await user.keyboard('in{Enter}')
  expect(b).toHaveFocus()
  expect(a).toHaveValue('wacht')
  expect(record).toHaveBeenCalledWith(
    expect.objectContaining({ result: 'wrong', help: 0 })
  )
  await user.clear(b)
  await user.keyboard('op{Enter}')
  expect(await screen.findByText('Исправлено самостоятельно')).toBeVisible()
  await user.click(screen.getByText('Оспорить проверку'))
  expect(await screen.findByText('Проверка отложена')).toBeVisible()
  expect(record).toHaveBeenCalledTimes(3)
})
