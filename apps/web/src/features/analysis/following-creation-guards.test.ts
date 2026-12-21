/** @jest-environment @stryker-mutator/jest-runner/jest-env/node */
import { requireWordAnalysisAccess, saveAnalyzedWord } from './actions'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/lib/auth/session', () => ({ requireAuthContext: jest.fn() }))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))
beforeEach(() => {
  jest.clearAllMocks()
  process.env.DICTIONARY_CONTENT_ENABLED = 'true'
  process.env.DICTIONARY_FOLLOWING_ENABLED = 'true'
})
afterEach(() => {
  delete process.env.DICTIONARY_CONTENT_ENABLED
  delete process.env.DICTIONARY_FOLLOWING_ENABLED
})
it('requires full access for analysis, image search and personal saves in following mode', async () => {
  jest
    .mocked(requireAuthContext)
    .mockResolvedValue({ userId: 'owner', accessLevel: 'read_only' } as never)
  await expect(requireWordAnalysisAccess()).rejects.toThrow('Full access')
  expect(
    await saveAnalyzedWord({ status: 'idle', message: null }, new FormData())
  ).toMatchObject({
    status: 'error',
    message: expect.stringMatching(/Full access/),
  })
  expect(createClient).not.toHaveBeenCalled()
  jest
    .mocked(requireAuthContext)
    .mockResolvedValue({ userId: 'owner', accessLevel: 'full_access' } as never)
  await expect(requireWordAnalysisAccess()).resolves.toBeUndefined()
})
it('requires full access for legacy provider calls when following is OFF', async () => {
  process.env.DICTIONARY_FOLLOWING_ENABLED = 'false'
  jest
    .mocked(requireAuthContext)
    .mockResolvedValue({ userId: 'owner', accessLevel: 'read_only' } as never)
  await expect(requireWordAnalysisAccess()).rejects.toThrow('Full access')
  jest
    .mocked(requireAuthContext)
    .mockResolvedValue({ userId: 'owner', accessLevel: 'full_access' } as never)
  await expect(requireWordAnalysisAccess()).resolves.toBeUndefined()
  expect(createClient).not.toHaveBeenCalled()
})
