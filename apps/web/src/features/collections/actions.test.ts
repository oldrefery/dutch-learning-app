import { revalidatePath } from 'next/cache'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'
import { createCollection } from './actions'
import { INITIAL_COLLECTION_FORM_STATE } from './form-state'

jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('@/lib/auth/session', () => ({ requireAuthContext: jest.fn() }))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))

const query = {
  eq: jest.fn().mockReturnThis(),
  select: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  maybeSingle: jest.fn(),
  insert: jest.fn().mockReturnThis(),
  single: jest.fn(),
}
const owner = { userId: 'owner', email: null }
const submit = () => {
  const form = new FormData()
  form.set('name', '  Trip  ')
  return createCollection(INITIAL_COLLECTION_FORM_STATE, form)
}

beforeEach(() => {
  jest
    .mocked(requireAuthContext)
    .mockResolvedValue({ ...owner, accessLevel: 'full_access' })
  jest.mocked(createClient).mockResolvedValue({
    from: jest.fn(() => query),
  } as unknown as Awaited<ReturnType<typeof createClient>>)
})

test('a repeated submission offers the existing owner collection instead of inserting twice', async () => {
  const saved = { data: { collection_id: 'trip-id' }, error: null }
  query.maybeSingle
    .mockResolvedValueOnce({ data: null, error: null })
    .mockResolvedValueOnce(saved)
  query.single.mockResolvedValueOnce(saved)
  expect(await submit()).toMatchObject({
    status: 'success',
    collectionId: 'trip-id',
  })
  expect(await submit()).toMatchObject({
    status: 'error',
    collectionId: 'trip-id',
    fieldErrors: { name: expect.any(String) },
  })
  expect(query.eq).toHaveBeenCalledWith('user_id', owner.userId)
  expect(query.eq).toHaveBeenCalledWith('name', 'Trip')
  expect(query.insert).toHaveBeenCalledTimes(1)
  expect(query.insert).toHaveBeenCalledWith({
    name: 'Trip',
    user_id: owner.userId,
  })
  expect(revalidatePath).toHaveBeenCalledTimes(1)
})

test('does not write when the owner lookup fails', async () => {
  query.maybeSingle.mockResolvedValueOnce({
    data: null,
    error: { code: 'timeout' },
  })
  expect(await submit()).toMatchObject({ status: 'error' })
  expect(query.insert).not.toHaveBeenCalled()
  expect(revalidatePath).not.toHaveBeenCalled()
})

test('rejects a read-only account before looking up names', async () => {
  jest
    .mocked(requireAuthContext)
    .mockResolvedValue({ ...owner, accessLevel: 'read_only' })
  expect(await submit()).toMatchObject({ status: 'error' })
  expect(createClient).not.toHaveBeenCalled()
})
