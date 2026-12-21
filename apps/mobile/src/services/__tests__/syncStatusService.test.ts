import { getLearningSyncStatusWordIds } from '@/db/learningSyncStatus'
import { dictionaryImportDeliveryRepository } from '@/db/dictionaryImportDeliveryRepository'
import { dictionaryImportRecoveryRepository } from '@/db/dictionaryImportRecoveryRepository'
import { wordRepository } from '@/db/wordRepository'
import {
  createMockWord,
  createMockCollection,
} from '@/__tests__/helpers/factories'
import { collectionRepository } from '@/db/collectionRepository'
import { syncStatusService } from '../syncStatusService'
import { getLastSyncTimestamp } from '@/utils/network'
import { dictionaryPersonalRefreshRepository } from '@/db/dictionaryPersonalRefreshRepository'
import { dictionaryImportRepository } from '@/db/dictionaryImportRepository'
import { dictionaryContentRepository } from '@/db/dictionaryContentRepository'
import { isDictionaryContentEnabled } from '@/constants/dictionaryContent'
jest.mock('@/db/learningSyncStatus', () => ({
  getLearningSyncStatusWordIds: jest.fn().mockResolvedValue({
    uploadWordIds: [],
    downloadWordIds: [],
  }),
}))
jest.mock('@/db/dictionaryImportDeliveryRepository', () => ({
  dictionaryImportDeliveryRepository: {
    getDebtWordIds: jest.fn().mockResolvedValue([]),
  },
}))
jest.mock('@/db/dictionaryImportRecoveryRepository', () => ({
  dictionaryImportRecoveryRepository: {
    getPending: jest.fn().mockResolvedValue([]),
  },
}))

jest.mock('@/db/dictionaryPersonalRefreshRepository', () => ({
  dictionaryPersonalRefreshRepository: {
    getWordIds: jest.fn().mockResolvedValue([]),
  },
}))
jest.mock('@/db/dictionaryImportRepository', () => ({
  dictionaryImportRepository: { getPending: jest.fn().mockResolvedValue([]) },
}))

jest.mock('@/constants/dictionaryContent', () => ({
  isDictionaryFollowingEnabled: () => false,
  isDictionaryContentEnabled: jest.fn(() => false),
}))
jest.mock('@/db/dictionaryFollowingRepository', () => ({
  dictionaryFollowingRepository: {
    getPendingRefreshWordIds: jest.fn().mockResolvedValue([]),
    getMissingCardWordIds: jest.fn().mockResolvedValue([]),
  },
}))

jest.mock('@/db/dictionaryContentRepository', () => ({
  dictionaryContentRepository: {
    getPendingCommands: jest.fn(),
    getMissingCardWordIds: jest.fn(),
  },
}))

jest.mock('@/utils/network', () => ({
  getLastSyncTimestamp: jest.fn(),
  isNetworkAvailable: jest.fn().mockResolvedValue(true),
}))
jest.mock('@/db/wordRepository', () => ({
  wordRepository: {
    getReadableWordIds: jest.fn().mockResolvedValue([]),
    getPendingSyncWords: jest.fn().mockResolvedValue([]),
    getDeletedWords: jest.fn().mockResolvedValue([]),
  },
}))
jest.mock('@/db/collectionRepository', () => ({
  collectionRepository: {
    getCollectionsByUserId: jest.fn().mockResolvedValue([]),
    getPendingSyncCollections: jest.fn().mockResolvedValue([]),
    getDeletedCollections: jest.fn().mockResolvedValue([]),
  },
}))
jest.mock('@/db/progressRepository', () => ({
  progressRepository: {
    getProgressByUserId: jest.fn().mockResolvedValue([]),
    getPendingSyncProgress: jest.fn().mockResolvedValue([]),
  },
}))

const CANCELLED_LOCAL_ID = 'cancelled-local'
const PENDING_OWNER = 'test-user'
const SHARED_WORD_ID = 'shared-word'

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(getLearningSyncStatusWordIds).mockResolvedValue({
    uploadWordIds: [],
    downloadWordIds: [],
  })
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(false)
  jest
    .mocked(dictionaryContentRepository.getPendingCommands)
    .mockResolvedValue([])
  jest
    .mocked(dictionaryContentRepository.getMissingCardWordIds)
    .mockResolvedValue([])
  jest.mocked(wordRepository.getPendingSyncWords).mockResolvedValue([])
})

it('reads the last successful sync only for the requested account', async () => {
  const timestamp = '2026-09-06T12:00:00.000Z'
  jest
    .mocked(getLastSyncTimestamp)
    .mockImplementation(async userId =>
      userId === 'user-1' ? timestamp : null
    )
  expect((await syncStatusService.getSnapshot('user-1')).lastSyncAt).toBe(
    timestamp
  )
  expect((await syncStatusService.getSnapshot('user-2')).lastSyncAt).toBeNull()
  expect(getLastSyncTimestamp).toHaveBeenNthCalledWith(1, 'user-1')
  expect(getLastSyncTimestamp).toHaveBeenNthCalledWith(2, 'user-2')
})

it('counts unresolved content edits even when legacy metadata was acknowledged', async () => {
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(true)
  jest
    .mocked(dictionaryContentRepository.getPendingCommands)
    .mockResolvedValue([
      {
        sequence: 1,
        queued_at: '2026-09-21',
        status: 'conflict',
        last_error: 'stale',
        command: {
          protocol_version: 1,
          word_id: 'word',
          operation_id: 'operation',
          expected_content_version: 2,
          kind: 'edit-private',
          overrides: {},
        },
      },
    ])
  expect(await syncStatusService.getSnapshot('owner')).toMatchObject({
    pendingWords: 1,
    totalPending: 1,
  })
})

it('counts owner-scoped dictionary hydration debt after a dependency fetch fails', async () => {
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(true)
  jest
    .mocked(dictionaryContentRepository.getPendingCommands)
    .mockResolvedValue([])
  jest
    .mocked(dictionaryContentRepository.getMissingCardWordIds)
    .mockResolvedValue(['linked-word'])

  expect(await syncStatusService.getSnapshot('hydration-owner')).toMatchObject({
    pendingWords: 1,
    totalPending: 1,
  })
  expect(
    dictionaryContentRepository.getMissingCardWordIds
  ).toHaveBeenCalledWith('hydration-owner')
})

it('counts each word once across metadata, content commands and hydration debt', async () => {
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(true)
  jest.mocked(wordRepository.getPendingSyncWords).mockResolvedValue([
    {
      ...createMockWord({ word_id: SHARED_WORD_ID }),
      sync_status: 'pending',
      deleted_at: null,
      last_sync_attempt_at: null,
      synced_at: null,
    },
  ])
  jest
    .mocked(dictionaryContentRepository.getPendingCommands)
    .mockResolvedValue([
      {
        sequence: 1,
        queued_at: '2026-10-01',
        status: 'error',
        last_error: 'offline',
        command: {
          protocol_version: 1,
          word_id: SHARED_WORD_ID,
          operation_id: 'operation',
          expected_content_version: 2,
          kind: 'edit-private',
          overrides: {},
        },
      },
    ])
  jest
    .mocked(dictionaryContentRepository.getMissingCardWordIds)
    .mockResolvedValue([SHARED_WORD_ID, 'hydration-only', 'hydration-only'])
  expect(await syncStatusService.getSnapshot('owner')).toMatchObject({
    pendingWords: 2,
    totalPending: 2,
  })
})

it('isolates hydration debt by account and clears the status after recovery', async () => {
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(true)
  jest
    .mocked(dictionaryContentRepository.getMissingCardWordIds)
    .mockImplementation(async owner => (owner === 'owner' ? ['word'] : []))
  expect((await syncStatusService.getSnapshot('owner')).totalPending).toBe(1)
  expect(
    (await syncStatusService.getSnapshot('other-owner')).totalPending
  ).toBe(0)
  jest
    .mocked(dictionaryContentRepository.getMissingCardWordIds)
    .mockResolvedValue([])
  expect((await syncStatusService.getSnapshot('owner')).totalPending).toBe(0)
})

it('does not read dictionary queues while the runtime feature is dormant', async () => {
  expect((await syncStatusService.getSnapshot('owner')).totalPending).toBe(0)
  expect(dictionaryContentRepository.getPendingCommands).not.toHaveBeenCalled()
  expect(
    dictionaryContentRepository.getMissingCardWordIds
  ).not.toHaveBeenCalled()
})

it('counts unsent word and collection deletion while dictionary content is dormant', async () => {
  jest.mocked(wordRepository.getDeletedWords).mockResolvedValueOnce([
    {
      ...createMockWord({ word_id: SHARED_WORD_ID }),
      sync_status: 'deleted',
      deleted_at: '2026-10-02',
      last_sync_attempt_at: null,
      synced_at: null,
    },
  ])
  jest
    .mocked(collectionRepository.getDeletedCollections)
    .mockResolvedValueOnce([
      {
        ...createMockCollection(),
        sync_status: 'deleted',
        last_sync_attempt_at: null,
        synced_at: null,
      },
    ])
  expect(await syncStatusService.getSnapshot('owner')).toMatchObject({
    pendingWords: 1,
    pendingCollections: 1,
    totalPending: 2,
  })
  expect(dictionaryImportRecoveryRepository.getPending).not.toHaveBeenCalled()
})

it('keeps acknowledged-word import conflicts and deferred SRS hydration visible in pending status', async () => {
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(true)
  jest
    .mocked(dictionaryImportRepository.getPending)
    .mockResolvedValueOnce([
      { intent: { word_id: 'import-conflict' }, status: 'conflict' },
    ] as Awaited<ReturnType<typeof dictionaryImportRepository.getPending>>)
  jest
    .mocked(dictionaryPersonalRefreshRepository.getWordIds)
    .mockResolvedValueOnce(['deferred-learning', 'import-conflict'])
  expect(await syncStatusService.getSnapshot('owner')).toMatchObject({
    pendingWords: 2,
    totalPending: 2,
  })
})

it('counts cancellation and independent placement debt even when generic metadata appears synced', async () => {
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(true)
  jest
    .mocked(dictionaryImportDeliveryRepository.getDebtWordIds)
    .mockResolvedValueOnce([CANCELLED_LOCAL_ID, 'placement-debt'])
  jest
    .mocked(dictionaryImportRecoveryRepository.getPending)
    .mockResolvedValueOnce([
      {
        word_id: CANCELLED_LOCAL_ID,
        user_id: PENDING_OWNER,
        operation_id: 'pending-cancel',
        kind: 'cancel',
        payload_json: '{}',
        placement_revision: null,
        status: 'pending',
        last_error: null,
        request: {
          protocol_version: 1,
          operation_id: 'pending-cancel',
          original_intent: {
            protocol_version: 1,
            operation_id: 'original',
            word_id: CANCELLED_LOCAL_ID,
            collection_id: 'target',
            source: { kind: 'private-copy', content: {} },
          },
        },
      },
    ] as Awaited<
      ReturnType<typeof dictionaryImportRecoveryRepository.getPending>
    >)
  const snapshot = await syncStatusService.getSnapshot(PENDING_OWNER)
  expect(snapshot.pendingWords).toBe(2)
  expect(snapshot.totalPending).toBe(2)
})

describe('temporary SQLite contention', () => {
  beforeEach(() => jest.useFakeTimers())
  afterEach(() => {
    jest.useRealTimers()
    jest.mocked(wordRepository.getReadableWordIds).mockResolvedValue([])
  })

  it('retries a native finalize lock and returns the current owner snapshot', async () => {
    const lock = new Error(
      "Calling 'finalizeAsync' failed: SQLiteErrorException: Error code 5: database is locked"
    )
    jest.mocked(wordRepository.getReadableWordIds).mockRejectedValueOnce(lock)
    const result = syncStatusService.getSnapshot(PENDING_OWNER)
    await jest.runAllTimersAsync()
    expect(await result).toMatchObject({ totalLocalWords: 0 })
    expect(wordRepository.getReadableWordIds).toHaveBeenCalledTimes(2)
    expect(wordRepository.getReadableWordIds).toHaveBeenLastCalledWith(
      PENDING_OWNER
    )
  })

  it('surfaces a persistent lock after bounded retries instead of fabricating an empty status', async () => {
    const lock = new Error('database is locked')
    jest.mocked(wordRepository.getReadableWordIds).mockRejectedValue(lock)
    const result = expect(
      syncStatusService.getSnapshot(PENDING_OWNER)
    ).rejects.toBe(lock)
    await jest.runAllTimersAsync()
    await result
    expect(wordRepository.getReadableWordIds).toHaveBeenCalledTimes(4)
  })

  it('does not retry schema or content failures', async () => {
    const failure = new Error('no such table: words')
    jest
      .mocked(wordRepository.getReadableWordIds)
      .mockRejectedValueOnce(failure)
    await expect(syncStatusService.getSnapshot(PENDING_OWNER)).rejects.toBe(
      failure
    )
    expect(wordRepository.getReadableWordIds).toHaveBeenCalledTimes(1)
    expect(jest.getTimerCount()).toBe(0)
  })
})

it('separates missing content from uploads without discarding retained work', async () => {
  jest.mocked(isDictionaryContentEnabled).mockReturnValue(true)
  jest
    .mocked(dictionaryContentRepository.getMissingCardWordIds)
    .mockResolvedValue(['download', 'overlap'])
  jest.mocked(wordRepository.getPendingSyncWords).mockResolvedValue([
    {
      ...createMockWord({ word_id: 'overlap' }),
      sync_status: 'pending',
      deleted_at: null,
      last_sync_attempt_at: null,
      synced_at: null,
    },
  ])
  jest.mocked(getLearningSyncStatusWordIds).mockResolvedValue({
    uploadWordIds: ['learning', 'overlap'],
    downloadWordIds: ['recovery', 'overlap'],
  })
  expect(await syncStatusService.getSnapshot('owner')).toMatchObject({
    pendingWords: 4,
    pendingUploads: 2,
    pendingDownloads: 3,
    totalPending: 4,
  })
})

it('counts learning uploads and acknowledged recovery even with dictionary features off', async () => {
  jest.mocked(getLearningSyncStatusWordIds).mockResolvedValue({
    uploadWordIds: ['review', 'reset'],
    downloadWordIds: ['recovery'],
  })
  expect(await syncStatusService.getSnapshot('owner')).toMatchObject({
    pendingWords: 3,
    pendingUploads: 2,
    pendingDownloads: 1,
    totalPending: 3,
  })
  expect(getLearningSyncStatusWordIds).toHaveBeenCalledWith('owner')
  expect(
    dictionaryContentRepository.getMissingCardWordIds
  ).not.toHaveBeenCalled()
})

it('does not turn an unavailable learning queue read into an empty status', async () => {
  jest
    .mocked(getLearningSyncStatusWordIds)
    .mockRejectedValueOnce(new Error('Learning queue unavailable'))
  await expect(syncStatusService.getSnapshot('owner')).rejects.toThrow(
    'Learning queue unavailable'
  )
})
