import { reconcileMissingCollection } from '../collectionPlacement'
import { createTestDatabase } from './sqlite.fixture'
import { resolveCollection } from '@/services/collectionTransfer'
import { syncManager } from '@/services/syncManager'
import { supabase } from '@/lib/supabase'
import { wordRepository } from '../wordRepository'

jest.mock('../initDB')
jest.mock('@/services/syncManager', () => ({
  syncManager: { performSync: jest.fn() },
}))
jest.mock('@/lib/supabase', () => ({ supabase: { rpc: jest.fn() } }))
jest.mock('@/services/dictionaryImportOwner', () => ({
  withDictionaryOwner: (_id: string, run: (owner: unknown) => unknown) =>
    run({ check: jest.fn(), assert: jest.fn() }),
}))

const owner = { assert: jest.fn(), check: jest.fn() }
let db: ReturnType<typeof createTestDatabase>
const word = (id: string) =>
  db.prepare('SELECT * FROM words WHERE word_id=?').get(id)
const source = () =>
  db.prepare("SELECT name FROM collections WHERE collection_id='from'").get()
const add = (id: string, status = 'synced') =>
  db
    .prepare(
      `INSERT INTO words(word_id,collection_id,user_id,dutch_lemma,translations,next_review_date,created_at,updated_at,interval_days,repetition_count,usage_notes,sync_status)
VALUES (?,'from','me',?,'{}','2027-01-11','2026-01-01','2026-12-31',9,5,'personal',?)`
    )
    .run(id, id, status)
const moved = (id: string) => ({
  word_id: id,
  collection_id: 'to',
  deleted_at: null,
})
const snapshot = {
  ownerId: 'me',
  sourceId: 'from',
  sourceName: 'Travel',
  sourceShared: false,
  wordIds: ['one'],
}
const choice = { mode: 'create', name: 'New' } as const
const sync = jest.mocked(syncManager.performSync)
const success = {
  success: true,
  wordsSynced: 0,
  progressSynced: 0,
  timestamp: '',
}
beforeEach(() => {
  jest.clearAllMocks()
  sync.mockResolvedValue(success)
  db = createTestDatabase()
  db.exec(`INSERT INTO collections(collection_id,user_id,name,created_at,updated_at)
  VALUES ('from','me','Travel','2026','2026'),('to','me','Dutch','2026','2026')`)
})
afterEach(() => db.close())

it('keeps unsent learning and personal fields while applying 201 remote moves', async () => {
  for (let i = 0; i < 201; i++) add(String(i), i === 0 ? 'pending' : 'synced')
  const before = word('0')
  const read = jest.fn(async (ids: string[]) => ids.map(moved))
  await reconcileMissingCollection('me', 'from', owner, read)
  expect(read).toHaveBeenCalledTimes(3)
  expect(source()).toBeUndefined()
  expect(word('0')).toEqual({ ...before, collection_id: 'to' })
  expect(
    db
      .prepare(
        "SELECT COUNT(*) AS n FROM words WHERE collection_id='to' AND deleted_at IS NULL"
      )
      .get()?.n
  ).toBe(201)
})
it('rolls back a partial move if the destination is missing', async () => {
  add('one')
  add('two')
  await expect(
    reconcileMissingCollection('me', 'from', owner, async () => [
      moved('one'),
      { ...moved('two'), collection_id: 'gone' },
    ])
  ).rejects.toThrow('placement')
  expect(word('one')?.collection_id).toBe('from')
  expect(source()).toBeDefined()
})
it('keeps local additions and never re-uploads a confirmed deletion', async () => {
  add('one')
  add('new', 'pending')
  await reconcileMissingCollection('me', 'from', owner, async () => [
    { word_id: 'one', deleted_at: '2027-01-01', collection_id: null },
  ])
  expect(word('one')).toMatchObject({
    sync_status: 'synced',
    deleted_at: '2027-01-01',
  })
  expect(word('new')).toMatchObject({
    sync_status: 'pending',
    deleted_at: null,
  })
  expect(source()).toBeDefined()
})
it('repairs a stale tombstone and leaves newly downloaded placements alone', async () => {
  add('one')
  db.exec("UPDATE words SET deleted_at='2027',sync_status='deleted'")
  await reconcileMissingCollection(
    'me',
    'from',
    owner,
    async () => [moved('one')],
    ['one']
  )
  expect(word('one')).toMatchObject({
    collection_id: 'to',
    sync_status: 'synced',
    deleted_at: null,
  })
  db.exec("DELETE FROM collections WHERE collection_id='to'")
  expect(await wordRepository.deleteOrphanWords('me')).toEqual({ count: 0 })
})
it('never submits while offline or after a same-count local replacement', async () => {
  add('two')
  sync.mockResolvedValueOnce({ ...success, success: false })
  expect(await resolveCollection(snapshot, choice)).toMatchObject({
    error: expect.stringMatching(/internet/),
  })
  expect(await resolveCollection(snapshot, choice)).toMatchObject({
    error: expect.stringMatching(/changed/),
  })
  expect(supabase.rpc).not.toHaveBeenCalled()
  expect(source()).toBeDefined()
})
it('reports a committed move with failed refresh without falling back to deletion', async () => {
  add('one')
  sync
    .mockResolvedValueOnce(success)
    .mockResolvedValueOnce({ ...success, success: false })
  jest.mocked(supabase.rpc).mockResolvedValueOnce({
    data: { targetId: 'new', count: 1 },
    error: null,
  } as never)
  expect(await resolveCollection(snapshot, choice)).toEqual({
    targetId: 'new',
    count: 1,
    refreshed: false,
  })
  expect(supabase.rpc).toHaveBeenCalledTimes(1)
  expect(supabase.rpc).toHaveBeenCalledWith('resolve_collection_v1', {
    p_request: {
      ...snapshot,
      mode: 'create',
      targetName: 'New',
      targetShared: false,
      targetId: null,
    },
  })
})
