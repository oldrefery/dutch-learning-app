import { redirect } from 'next/navigation'
import { deleteCollection } from './actions'
import { INITIAL_COLLECTION_FORM_STATE } from './form-state'
import {
  form,
  setupActions,
  rpc,
  redirectSignal,
  userId,
  collectionId,
  targetId,
  wordId,
} from '../words/__tests__/action-fixture'
jest.mock('next/cache', () => ({ revalidatePath: jest.fn() }))
jest.mock('next/navigation', () => ({ redirect: jest.fn() }))
jest.mock('@/lib/auth/session', () => ({ requireAuthContext: jest.fn() }))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))
const snapshot = {
  ownerId: userId,
  sourceId: collectionId,
  sourceName: 'Travel',
  sourceShared: false,
  wordIds: [wordId],
}
const targets = [{ id: targetId, name: 'Dutch', isShared: true }]
const submit = (fields: Record<string, string>) =>
  deleteCollection(
    snapshot,
    targets,
    INITIAL_COLLECTION_FORM_STATE,
    form(fields)
  )
beforeEach(() => {
  jest.clearAllMocks()
  setupActions()
})
it('prevents accidental deletion and unconfirmed sharing', async () => {
  for (const data of [
    {},
    { mode: 'delete', confirmation: 'Travel?' },
    { mode: 'create', name: ' ' },
    { mode: 'move', target: targetId },
    { mode: 'move', target: collectionId },
  ]) {
    expect(await submit({ ...data } as Record<string, string>)).toMatchObject({
      status: 'error',
    })
  }
  expect(rpc).not.toHaveBeenCalled()
  expect(redirect).not.toHaveBeenCalled()
})
it('moves to a confirmed shared collection in one call then opens it', async () => {
  rpc.mockResolvedValue({ data: { targetId, count: 1 }, error: null })
  await expect(
    submit({ mode: 'move', target: targetId, share: targetId })
  ).rejects.toBe(redirectSignal)
  expect(rpc).toHaveBeenCalledWith('resolve_collection_v1', {
    p_request: {
      ...snapshot,
      targetId,
      mode: 'move',
      targetName: 'Dutch',
      targetShared: true,
    },
  })
  expect(redirect).toHaveBeenCalledWith(
    '/app/collections/' + targetId + '?moved=1'
  )
})
it('does not redirect or delete after a conflict or incomplete acknowledgement', async () => {
  rpc
    .mockResolvedValueOnce({
      data: null,
      error: { message: 'collection_changed' },
    })
    .mockResolvedValueOnce({ data: { targetId, count: 0 }, error: null })
  for (let i = 0; i < 2; i++)
    expect(await submit({ mode: 'create', name: ' School ' })).toMatchObject({
      status: 'error',
    })
  expect(rpc).toHaveBeenCalledTimes(2)
  expect(rpc).toHaveBeenLastCalledWith('resolve_collection_v1', {
    p_request: {
      ...snapshot,
      targetId: null,
      mode: 'create',
      targetName: 'School',
      targetShared: false,
    },
  })
  expect(redirect).not.toHaveBeenCalled()
})
it('deletes only when explicitly selected and confirmed by name', async () => {
  rpc.mockResolvedValue({ data: { targetId: null, count: 1 }, error: null })
  await expect(submit({ mode: 'delete', confirmation: 'Travel' })).rejects.toBe(
    redirectSignal
  )
  expect(redirect).toHaveBeenCalledWith('/app/collections')
})
