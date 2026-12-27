import { fireEvent, render, screen } from '@testing-library/react'
import {
  automatic,
  workshop,
  workshopKeys,
  starterScope,
  changeTopic,
  WritingRound,
  writingView,
  type WritingProps,
  type MiniEvent,
} from '@woordenaar/domain'
import { WritingLesson } from './WritingLesson'

const mockInvoke = jest.fn()
const mockRecord = jest
  .fn<Promise<void>, [MiniEvent]>()
  .mockResolvedValue(undefined)
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ functions: { invoke: mockInvoke } }),
}))
jest.mock('./prepositionExchange', () => ({
  miniHistory: () => ({ record: mockRecord }),
}))
const ids = workshopKeys.split(',')
function setup(
  format: WritingProps['choice']['format'] = 'translate',
  goals = ['be']
) {
  const choice = { ...automatic, format, goals }
  const deck = workshop(starterScope, ids, [], choice).deck
  const props = {
    owner: 'test-owner',
    revision: 4,
    scope: starterScope,
    choice,
    deck,
    back: jest.fn(),
  }
  const invoke = jest.fn()
  let id = 0
  const round = new WritingRound(props, {
    invoke,
    history: { record: mockRecord },
    platform: 'web',
    uuid: () => String(++id),
  })
  const view = () => writingView(round, starterScope)
  return { round, invoke, view, props }
}
beforeEach(() => {
  jest.clearAllMocks()
})
afterEach(() => {
  jest.useRealTimers()
})
const ok = { verdict: 'accept', note: null }
const retry = { verdict: 'retry', skill: 'agreement', start: 3, end: 7 }
test('only independent reviewed scenes, five-step rotation, no clues from future topics', () => {
  const { props } = setup('writing', [])
  const modes = []
  for (let offset = 0; offset < 5; offset++) {
    const choice = { ...props.choice, offset }
    const { deck } = workshop(starterScope, ids, [], choice)
    const round = new WritingRound(
      { ...props, deck, choice },
      {
        platform: 'web',
        uuid: () => '',
        invoke: mockInvoke,
        history: { record: mockRecord },
      }
    )
    expect(new Set(round.tasks.map(x => x.edition)).size).toBe(4)
    expect(JSON.stringify(round.tasks)).not.toMatch(
      /gefietst|gelezen|omdat|waren|Hij is arts\./
    )
    modes.push(round.tasks[0].task.mode)
  }
  expect(modes).toEqual([
    'translate',
    'translate',
    'translate',
    'translate',
    'understand',
  ])
  for (const scope of [
    changeTopic(starterScope, 'spelling', 1),
    changeTopic(starterScope, 'present', 1),
  ])
    expect(
      workshop(scope, ids, [], { ...props.choice, goals: ['be'] }).deck
    ).toHaveLength(0)
})
test('first error, self correction, local resolution and dispute contain no draft', async () => {
  const { round, invoke, view } = setup()
  invoke.mockResolvedValue(retry)
  round.edit('Ik bent thuis.')
  await round.check()
  expect(view().task?.issue?.focus).toBe('bent')
  expect(view().task?.answer).toBe('')
  round.edit('Ik ben thuis.')
  await round.check()
  expect(invoke).toHaveBeenCalledTimes(1)
  round.finish('disputed')
  round.next()
  expect(view().summary[0].label).toMatch(/оспорена/)
  expect(mockRecord.mock.calls.map(([e]) => e.result)).toEqual([
    'wrong',
    'corrected',
    'disputed',
  ])
  expect(JSON.stringify(mockRecord.mock.calls)).not.toMatch(
    /thuis|bent|answer|draft/
  )
})
test('explicit deferral keeps only session memory and reuses an ambiguous attempt id', async () => {
  const { round, invoke, view } = setup()
  invoke.mockRejectedValueOnce(Error('offline')).mockResolvedValueOnce(ok)
  round.edit('Thuis ben ik.')
  await round.check()
  expect(mockRecord).not.toHaveBeenCalled()
  expect(view().task?.status).toMatch(/Без оценки/)
  round.later()
  expect(view().summary[0].pending).toBe(true)
  round.resume(0)
  expect(view().task?.draft).toBe('Thuis ben ik.')
  await round.check()
  expect(invoke.mock.calls[0][0]).toEqual(invoke.mock.calls[1][0])
  expect(mockRecord).toHaveBeenCalledTimes(1)
  round.next()
  expect(JSON.stringify(round.snapshot())).not.toContain('Thuis ben ik.')
})
test('cancel, exit and absolute expiration forget deferred answers without sending', () => {
  jest.useFakeTimers()
  for (const method of ['cancel', 'dispose', 'timeout']) {
    const { round, invoke } = setup('compose')
    round.edit('Mijn zin.')
    round.later()
    if (method === 'timeout') jest.advanceTimersByTime(86400000)
    else if (method === 'cancel') round.cancel(0)
    else round.dispose()
    round.resume(0)
    expect(JSON.stringify(round.snapshot())).not.toContain('Mijn zin.')
    expect(invoke).not.toHaveBeenCalled()
  }
})
test('a late response cannot advance another exercise or report success twice', async () => {
  const { round, invoke, view } = setup('compose', ['be', 'article'])
  let finish!: (v: unknown) => void
  invoke.mockReturnValue(
    new Promise(r => {
      finish = r
    })
  )
  round.edit('Ik ben er.')
  const first = round.check()
  await round.check()
  expect(invoke).toHaveBeenCalledTimes(1)
  round.finish('skipped')
  round.next()
  finish(ok)
  await first
  expect(view().task?.index).toBe(1)
  expect(view().task?.status).toBe('')
  expect(mockRecord).toHaveBeenCalledTimes(1)
})
test('invalid highlights, network failures and timeouts are neutral', async () => {
  jest.useFakeTimers()
  for (const result of [
    { ...retry, end: 999 },
    { verdict: 'retry', skill: 'arbitrary' },
    null,
    { verdict: 'defer', reason: 'limit' },
    new Promise(() => {}),
  ]) {
    const { round, invoke, view } = setup()
    invoke.mockResolvedValue(result)
    round.edit('Ik bent thuis.')
    void round.check()
    await jest.advanceTimersByTimeAsync(21000)
    expect(view().task?.status).toMatch(/Без оценки/)
    expect(view().task?.issue).toBeNull()
  }
  expect(mockRecord).not.toHaveBeenCalled()
})
test('reverse translation, hint and keyboard check on web', async () => {
  const { props } = setup('understand')
  render(<WritingLesson {...props} />)
  const box = screen.getByRole('textbox')
  fireEvent.click(screen.getByText('Подсказка'))
  fireEvent.change(box, { target: { value: 'Я дома.' } })
  fireEvent.keyDown(box, { key: 'Enter' })
  expect(await screen.findByText('С подсказкой')).toBeVisible()
  expect(mockInvoke).not.toHaveBeenCalled()
  expect(screen.getByRole('heading')).toHaveFocus()
  fireEvent.keyDown(screen.getByRole('heading'), { key: 'Enter' })
  expect(screen.getByText(/zijn.*С подсказкой/)).toBeVisible()
})
test('web highlights a single issue then accepts a free correction', async () => {
  const { props } = setup('compose')
  mockInvoke
    .mockResolvedValueOnce({ data: retry })
    .mockResolvedValueOnce({ data: ok })
  render(<WritingLesson {...props} />)
  const input = screen.getByRole('textbox')
  fireEvent.change(input, { target: { value: 'Ik bent hier.' } })
  fireEvent.click(screen.getByText('Проверить'))
  expect(await screen.findByText('bent')).toBeVisible()
  expect(input).toHaveValue('Ik bent hier.')
  fireEvent.change(input, { target: { value: 'Ik ben hier.' } })
  fireEvent.click(screen.getByText('Проверить'))
  expect(await screen.findByText('Самостоятельно исправлено')).toBeVisible()
  expect(mockInvoke).toHaveBeenCalledWith(
    'sentence-evaluation',
    expect.objectContaining({
      body: expect.objectContaining({
        revision: 4,
        owner: 'test-owner',
        mode: 'compose',
      }),
    })
  )
})
test('a paraphrase without the required word preserves meaning and allows a targeted correction', async () => {
  const { round, invoke, view } = setup('targeted')
  invoke.mockResolvedValue({ verdict: 'target' })
  round.edit('Ik zit thuis.')
  await round.check()
  expect(view().task?.status).toMatch(/Смысл передан/)
  expect(view().task?.answer).toBe('')
  round.why()
  expect(view().task?.example).toBe('Jij bent blij.')
  round.why()
  expect(view().task?.rule).toBe('')
  round.edit('Ik ben thuis.')
  await round.check()
  expect(mockRecord.mock.calls.map(([e]) => e.result)).toEqual([
    'target',
    'helped',
  ])
})
test('offer the sample after two corrections, without making another request', async () => {
  const { round, invoke, view } = setup()
  invoke.mockResolvedValue(retry)
  for (const answer of ['Ik bent daar.', 'Ik bent hier.', 'Ik bent thuis.']) {
    round.edit(answer)
    await round.check()
  }
  expect(view().task?.editable).toBe(false)
  expect(view().task?.note).toMatch(/образец/)
  round.edit('Ik ben thuis.')
  await round.check()
  expect(invoke).toHaveBeenCalledTimes(3)
  round.finish('revealed')
  expect(view().task?.answer).toBe('Ik ben thuis.')
})

test('meeting the required form after a valid paraphrase is not labelled a mistake', async () => {
  const { round, invoke, view } = setup('targeted')
  invoke.mockResolvedValue({ verdict: 'target' })
  round.edit('Ik zit thuis.')
  await round.check()
  round.edit('Ik ben thuis.')
  await round.check()
  expect(view().task?.note).toMatch(/Цель выполнена/)
  round.next()
  expect(view().summary[0].label).toMatch(/Цель выполнена/)
})

test('refresh while postponing a check never advances a changed or closed prompt', () => {
  const { round } = setup('targeted')
  const pending: Array<() => void> = []
  const gate = (fn: () => void) => {
    pending.push(fn)
  }
  round.edit('Ik ben hier.')
  round.guarded(gate, round.later)
  round.edit('Ik ben daar.')
  pending[0]()
  expect(round.snapshot().items[0].answer).toBe('Ik ben daar.')
  expect(round.snapshot().index).toBe(0)
  const move = jest.fn(round.later)
  round.guarded(gate, move)
  round.guarded(gate, move)
  pending[2]()
  pending[1]()
  expect(move).toHaveBeenCalledTimes(1)
  round.guarded(gate, move)
  round.dispose()
  pending[3]()
  expect(move).toHaveBeenCalledTimes(1)
})
