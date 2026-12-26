import { randomUUID } from 'node:crypto'
import {
  TeacherReviewOutbox,
  type TeacherReviewCommand,
} from '@woordenaar/domain'

const owner = randomUUID()
const command: TeacherReviewCommand = {
  word: randomUUID(),
  event: randomUUID(),
  day: '2026-12-26',
  due: '2026-12-24',
  last: null,
  profile: 0,
  opened: '2026-12-26T12:00:00Z',
  collection: null,
  at: '2026-12-26T12:00:03Z',
  ms: 3000,
  assessment: 'good',
}
test.each([
  command,
  {
    ...command,
    correction: randomUUID(),
    revision: 0,
    assessment: 'easy' as const,
  },
])(
  'pending review or correction survives restart and never crosses accounts',
  async c => {
    const memory = new Map<string, string>()
    const send = jest
      .fn()
      .mockRejectedValueOnce(Error('connection lost'))
      .mockResolvedValueOnce({
        status: 'saved',
        word: c.word,
        event: c.event,
        next: '2026-12-27',
        assessment: c.assessment,
        revision: c.correction ? 1 : 0,
        remaining: 2,
      })
    const refresh = jest.fn()
    const create = (id: string) =>
      new TeacherReviewOutbox(
        id,
        randomUUID,
        {
          read: async k => memory.get(k) ?? null,
          write: async (k, v) => {
            memory.set(k, v)
          },
        },
        send,
        refresh
      )
    expect(await create(owner).deliver(c)).toEqual({ status: 'pending' })
    expect(refresh).not.toHaveBeenCalled()
    expect(await create(randomUUID()).deliver()).toBeUndefined()
    expect(await create(owner).deliver({ ...c, event: randomUUID() })).toEqual({
      status: 'storage',
    })
    await Promise.all([create(owner).deliver(), create(owner).deliver()])
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls.map(([id, event]) => [id, event])).toEqual([
      [owner, c],
      [owner, c],
    ])
    expect(refresh).toHaveBeenCalledTimes(1)
  }
)
test('unavailable storage and mismatched receipts cannot acknowledge a review', async () => {
  const send = jest.fn().mockResolvedValue({
    status: 'saved',
    word: command.word,
    event: randomUUID(),
    next: '2026-12-27',
    assessment: 'good',
    revision: 0,
    remaining: 0,
  })
  const refresh = jest.fn()
  const store = {
    read: async () => null,
    write: jest.fn().mockRejectedValueOnce(Error('full')),
  }
  const box = new TeacherReviewOutbox(owner, randomUUID, store, send, refresh)
  expect(await box.deliver(command)).toEqual({ status: 'storage' })
  expect(send).not.toHaveBeenCalled()
  expect(await box.deliver(command)).toEqual({ status: 'pending' })
  expect(refresh).not.toHaveBeenCalled()
})

test('rejects malformed or text-bearing entries before queueing or replay', async () => {
  const send = jest.fn()
  const write = jest.fn()
  for (const fields of [
    { answer: 'free text' },
    { ms: -1 },
    { correction: randomUUID() },
    { last: 'free text' },
    { day: '2026-02-31' },
    { assessment: 'pass' },
    { collection: { id: command.word } },
  ]) {
    const bad = { ...command, ...fields } as TeacherReviewCommand
    const box = new TeacherReviewOutbox(
      owner,
      randomUUID,
      { read: async () => JSON.stringify(bad), write },
      send,
      () => {}
    )
    expect(await box.deliver()).toEqual({ status: 'storage' })
    const fresh = new TeacherReviewOutbox(
      owner,
      randomUUID,
      { read: async () => null, write },
      send,
      () => {}
    )
    expect(await fresh.deliver(bad)).toEqual({ status: 'storage' })
  }
  expect(send).not.toHaveBeenCalled()
  expect(write).not.toHaveBeenCalled()
})
test('a wrong grade at the same revision or an invalid date cannot clear a pending command', async () => {
  const saved = {
    status: 'saved',
    event: command.event,
    word: command.word,
    assessment: 'good',
    revision: 0,
    remaining: 0,
    next: '2026-12-27',
  }
  const send = jest
    .fn()
    .mockResolvedValueOnce({ ...saved, assessment: 'again' })
    .mockResolvedValueOnce({ ...saved, next: '2026-02-31' })
    .mockResolvedValueOnce({ ...saved, revision: 1, assessment: 'hard' })
  const write = jest.fn()
  const box = new TeacherReviewOutbox(
    owner,
    randomUUID,
    { read: async () => JSON.stringify(command), write },
    send,
    () => {}
  )
  expect(await box.deliver()).toEqual({ status: 'pending' })
  expect(await box.deliver()).toEqual({ status: 'pending' })
  expect(write).not.toHaveBeenCalled()
  expect(await box.deliver()).toMatchObject({
    status: 'saved',
    revision: 1,
    assessment: 'hard',
  })
  expect(write).toHaveBeenCalledTimes(1)
})
