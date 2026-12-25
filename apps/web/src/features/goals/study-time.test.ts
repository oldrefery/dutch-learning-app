import {
  StudyTime,
  studyProgress,
  todayPlan,
  noSkills,
  readDailyGoal,
} from '@woordenaar/domain'
test('a failed upload survives restart, isolation by learner, idle and hidden time', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-24T11:00:00Z'))
  try {
    const values = new Map<string, string>()
    const store = {
      read: async (k: string) => values.get(k) ?? null,
      write: async (k: string, v: string) => {
        values.set(k, v)
      },
    }
    const send = jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true)
    const r = new StudyTime('a', store, send)
    const now = Date.now()
    r.touch()
    jest.setSystemTime(now + 120000)
    r.clock.visibility(false)
    jest.setSystemTime(now + 300000)
    r.clock.visibility(true)
    jest.setSystemTime(now + 310000)
    r.clock.wait(true)
    jest.setSystemTime(now + 410000)
    expect(await r.flush()).toBe(false)
    await new StudyTime('b', store, send).flush()
    expect(send).toHaveBeenCalledTimes(1)
    await Promise.all([new StudyTime('a', store, send).flush(), r.flush()])
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[1][0]).toEqual([
      [now, now + 60000, expect.any(Number)],
      [now + 300000, now + 310000, expect.any(Number)],
    ])
  } finally {
    jest.useRealTimers()
  }
})
test('new minutes never convert old successes or double count cards', () => {
  const day = '2026-12-24'
  const before = '2026-12-23'
  const progress = studyProgress(
    day,
    readDailyGoal({
      target: 10,
      days: { [before]: ['1', '2', '3', '4', '5'] },
      study: {
        minutes: 5,
        grammarToday: true,
        time: { [day]: 299999 },
        goals: {
          [before]: { cards: 5, minutes: null },
          [day]: { cards: 10, minutes: 5 },
        },
      },
    })
  )
  expect(progress.week.slice(-2).map(d => d.reached)).toEqual([true, false])
  expect(progress.percent).toBe(99)
  expect(todayPlan(0, 10, 20, noSkills, 'home', false, 5, false)).toMatchObject(
    { cards: 4, minutes: 5, next: 'review' }
  )
  expect(todayPlan(2, 10, 20, noSkills, 'home', false, 5, false).next).toBe(
    'grammar'
  )
  expect(todayPlan(4, 10, 5, noSkills, 'home', false, 5, true).cards).toBe(2)
  expect(todayPlan(4, 10, 0, noSkills, 'home', false, 5, true).next).toBe(
    'grammar'
  )
  expect(todayPlan(5, 10, 5, noSkills, 'home', false, 5, false).next).toBe(
    'done'
  )
})
