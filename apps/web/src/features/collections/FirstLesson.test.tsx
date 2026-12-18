import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { firstLessonEnabled } from '@woordenaar/domain'
import { FirstLesson } from './FirstLesson'

const mockRouter = { push: jest.fn(), refresh: jest.fn() }
const mockRpc = jest.fn()
jest.mock('next/navigation', () => ({ useRouter: () => mockRouter }))
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ rpc: mockRpc }),
}))

const collectionId = '12345678-aaaa-4444-9999-123456789012'
const receipt = {
  collectionId,
  packId: 'dutch-a1-01',
  version: '1.0.0',
  wordIds: ['a', 'b', 'c'],
  entryIds: ['1', '2', '3'],
}
beforeEach(() => jest.resetAllMocks())

test('first lesson requires a configured non-pilot backend', () => {
  expect(firstLessonEnabled(undefined)).toBe(false)
  expect(firstLessonEnabled('https://rvxykehwxjxfqckybtdg.supabase.co/')).toBe(
    false
  )
  expect(firstLessonEnabled('https://example.supabase.co')).toBe(true)
})

test('starts once on explicit tap even if observation is offline', async () => {
  mockRpc.mockImplementation(async name => {
    if (name === 'start_first_lesson_v1') return { data: receipt }
    throw new Error('offline')
  })
  render(<FirstLesson userId="owner" day="2026-12-18" />)
  expect(mockRpc).toHaveBeenCalledTimes(1)
  expect(mockRpc).toHaveBeenCalledWith('record_onboarding_step_v1', {
    p_user_id: 'owner',
    p_step: 'shown',
    p_platform: 'web',
  })
  const start = screen.getByRole('button', { name: 'Start first lesson' })
  fireEvent.click(start)
  fireEvent.click(start)
  await waitFor(() => expect(mockRouter.push).toHaveBeenCalledTimes(1))
  expect(mockRpc).toHaveBeenCalledWith('start_first_lesson_v1', {
    p_user_id: 'owner',
    p_day: '2026-12-18',
    p_platform: 'web',
  })
  expect(mockRouter.push).toHaveBeenCalledWith(
    '/app/review?quick=1&firstLesson=1&scope=collection-due&collectionId=' +
      collectionId
  )
})

test('refuses incomplete receipts and can retry', async () => {
  let first = true
  mockRpc.mockImplementation(async name => {
    if (name !== 'start_first_lesson_v1') return {}
    if (!first) return { data: receipt }
    first = false
    return { data: { ...receipt, wordIds: ['a', 'b', 'a'] } }
  })
  render(<FirstLesson userId="owner" day="2026-12-18" />)
  fireEvent.click(screen.getByRole('button'))
  expect(await screen.findByRole('alert')).toBeVisible()
  expect(mockRouter.push).not.toHaveBeenCalled()
  fireEvent.click(screen.getByText('Try again'))
  await waitFor(() => expect(mockRouter.push).toHaveBeenCalledTimes(1))
})
