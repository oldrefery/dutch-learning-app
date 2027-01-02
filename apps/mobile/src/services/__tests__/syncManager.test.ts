import { reconcileMissingCollection } from '@/db/collectionPlacement'
import {
  IncompleteDictionaryBatchError,
  PendingLegacyDictionaryCommandsError,
} from '../dictionaryFollowingErrors'
import { DictionaryModeReconciliationRequiredError } from '@/db/dictionaryModeReconciliationRepository'
import { dictionaryImportRecoverySync } from '../dictionaryImportRecoverySync'
import { dictionaryImportDeliveryRepository } from '@/db/dictionaryImportDeliveryRepository'
/**
 * Integration tests for SyncManager
 * Tests offline-first sync orchestration with mocks
 */

import { SyncManager } from '../syncManager'
import {
  createMockWord,
  createMockCollection,
} from '@/__tests__/helpers/factories'
import { learningOperationQueue } from '../learningOperationQueue'
import * as networkUtils from '@/utils/network'
import { supabase, wordService, collectionService } from '@/lib/supabase'
import { Sentry } from '@/lib/sentry'
import { dictionaryImportSync } from '../dictionaryImportSync'
import { dictionaryImportRepository } from '@/db/dictionaryImportRepository'
import { dictionaryPersonalRefreshRepository } from '@/db/dictionaryPersonalRefreshRepository'
import { collectionRepository } from '@/db/collectionRepository'
import { wordRepository } from '@/db/wordRepository'
import { progressRepository } from '@/db/progressRepository'
import { reviewEventRepository } from '@/db/reviewEventRepository'
import { learningResetRepository } from '@/db/learningResetRepository'
import { getLearningQueueHealth } from '@/db/learningQueueHealth'
import { reviewCorrectionRepository } from '@/db/reviewCorrectionRepository'
import { reviewCorrectionSync } from '../reviewCorrectionSync'
import {
  dictionaryContentSync,
  DictionaryContentConflictError,
} from '../dictionaryContentSync'
jest.mock('@/db/collectionPlacement', () => ({
  reconcileMissingCollection: jest.fn(),
}))
jest.mock('@/db/dictionaryImportDeliveryRepository', () => ({
  dictionaryImportDeliveryRepository: {
    getAll: jest.fn().mockResolvedValue([]),
    hydrateDeliveredPlacement: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('@/db/dictionaryImportRecoveryRepository', () => ({
  dictionaryImportRecoveryRepository: {
    getPending: jest.fn().mockResolvedValue([]),
  },
}))
jest.mock('@/db/dictionaryImportDeletionRepository', () => ({
  dictionaryImportDeletionRepository: {
    assertSettled: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('../dictionaryImportRecoverySync', () => ({
  dictionaryImportRecoverySync: { push: jest.fn().mockResolvedValue(0) },
}))
jest.mock('@/db/dictionaryPersonalRefreshRepository', () => ({
  dictionaryPersonalRefreshRepository: {
    getWordIds: jest.fn().mockResolvedValue([]),
    acknowledge: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('@/db/dictionaryImportRepository', () => ({
  dictionaryImportRepository: {
    getPending: jest.fn().mockResolvedValue([]),
    getAcknowledgedWordIds: jest.fn().mockResolvedValue([]),
  },
}))
jest.mock('../dictionaryImportSync', () => ({
  dictionaryImportSync: { push: jest.fn().mockResolvedValue(0) },
  DictionaryImportConflictError: class extends Error {},
}))
jest.mock('@/db/dictionaryContentRepository', () => ({
  dictionaryContentRepository: {
    requireCardRefresh: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('../reviewCorrectionRecovery', () => ({
  recoverConfirmedReviewCorrections: jest.fn(),
}))

jest.mock('@/db/reviewCorrectionRepository', () => ({
  reviewCorrectionRepository: { getNext: jest.fn().mockResolvedValue(null) },
}))
jest.mock('../reviewCorrectionSync', () => ({
  reviewCorrectionSync: {
    isAvailable: jest.fn().mockResolvedValue(false),
    pull: jest.fn().mockResolvedValue(0),
    push: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('../dictionaryContentSync', () => ({
  DictionaryContentConflictError: class extends Error {},
  dictionaryContentSync: {
    isAvailable: jest.fn().mockResolvedValue(false),
    pull: jest.fn().mockResolvedValue(0),
    pullRequired: jest.fn().mockResolvedValue(0),
    push: jest.fn().mockResolvedValue(0),
    refreshChanges: jest.fn().mockResolvedValue(0),
  },
}))

jest.mock('@/db/learningQueueHealth', () => ({
  getLearningQueueHealth: jest.fn().mockResolvedValue({
    count: 0,
    reviews: 0,
    resets: 0,
    oldestAgeSeconds: null,
  }),
}))

jest.mock('@/db/learningResetRepository', () => ({
  learningResetRepository: {
    getNext: jest.fn().mockResolvedValue(null),
    acknowledge: jest.fn().mockResolvedValue(undefined),
  },
}))

jest.mock('@/lib/supabaseClient')
jest.mock('@/lib/supabase')
jest.mock('@/utils/network')
jest.mock('@/db/wordRepository', () => ({
  wordRepository: {
    getReadableWordIds: jest.fn().mockResolvedValue([]),
    hasSparsePersonalRows: jest.fn().mockResolvedValue(false),
    getSparsePersonalWordIds: jest.fn().mockResolvedValue([]),
    preserveLegacyPendingContent: jest.fn().mockResolvedValue(undefined),
    saveWords: jest.fn().mockResolvedValue(undefined),
    getAcknowledgedLearningWordIds: jest.fn().mockResolvedValue([]),
    reconcileAcknowledgedLearning: jest.fn().mockResolvedValue(undefined),
    saveRemoteWordTombstones: jest.fn().mockResolvedValue(undefined),
    getPendingSyncWords: jest.fn().mockResolvedValue([]),
    getDeletedWords: jest.fn().mockResolvedValue([]),
    markWordsSynced: jest.fn().mockResolvedValue(undefined),
    reconcilePushedWords: jest.fn().mockResolvedValue(undefined),
    markWordTombstonesSynced: jest.fn().mockResolvedValue(undefined),
    markWordsError: jest.fn().mockResolvedValue(undefined),
    deleteWordsByCollection: jest.fn().mockResolvedValue(undefined),
    deleteOrphanWords: jest.fn().mockResolvedValue({ count: 0 }),
    deleteInvalidWords: jest.fn().mockResolvedValue({ count: 0, words: [] }),
  },
}))
jest.mock('@/db/progressRepository', () => ({
  progressRepository: {
    getPendingSyncProgress: jest.fn().mockResolvedValue([]),
    getDeletedProgress: jest.fn().mockResolvedValue([]),
    saveProgress: jest.fn().mockResolvedValue(undefined),
    saveRemoteProgressTombstones: jest.fn().mockResolvedValue(undefined),
    markProgressSynced: jest.fn().mockResolvedValue(undefined),
    reconcilePushedProgress: jest.fn().mockResolvedValue(undefined),
    markProgressTombstonesSynced: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('@/db/reviewEventRepository', () => ({
  reviewEventRepository: {
    getPendingSyncEvents: jest.fn().mockResolvedValue([]),
    saveRemoteEvents: jest.fn().mockResolvedValue(undefined),
    reconcilePushedEvents: jest.fn().mockResolvedValue(undefined),
    reconcileTeacherConflict: jest.fn().mockResolvedValue(undefined),
  },
}))
jest.mock('@/db/collectionRepository', () => ({
  collectionRepository: {
    getPendingSyncCollections: jest.fn().mockResolvedValue([]),
    markCollectionsSynced: jest.fn().mockResolvedValue(undefined),
    reconcilePushedCollections: jest.fn().mockResolvedValue(undefined),
    getDeletedCollections: jest.fn().mockResolvedValue([]),
    saveCollections: jest.fn().mockResolvedValue(undefined),
    deleteCollection: jest.fn().mockResolvedValue(undefined),
    getCollectionsByIds: jest.fn().mockResolvedValue([]),
    getCollectionsByUserId: jest.fn().mockResolvedValue([]),
  },
}))

describe('SyncManager', () => {
  const SYNC_ERROR_FINGERPRINT = 'sync-manager'
  const DICTIONARY_PROTOCOL_UNAVAILABLE =
    'Dictionary content protocol is unavailable'
  const JWT_EXPIRED = 'JWT expired'
  // Helper functions to generate random test data
  const SYNC_AUTH_PRECHECK_ERROR =
    'Authentication expired. Please sign in again to sync.'
  const generateId = (prefix: string) =>
    `${prefix}_${Math.random().toString(36).substring(2, 9)}`
  const MAIN_COLLECTION_ID = 'collection-main'
  const REMOTE_WORD_ID = 'word-remote'
  const DEFAULT_TIMESTAMP = '2026-02-23T00:00:00.000Z'
  const SERVER_TIMESTAMP = '2026-07-25T16:00:00.000Z'
  const DEFAULT_REVIEW_DATE = '2026-02-23'
  const createSession = (expiresInSeconds: number) => ({
    user: { id: userId },
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    expires_at: Math.floor(Date.now() / 1000) + expiresInSeconds,
  })

  const createPendingWord = (overrides: Record<string, unknown> = {}) => ({
    word_id: generateId('word'),
    user_id: userId,
    collection_id: MAIN_COLLECTION_ID,
    dutch_lemma: 'huis',
    dutch_original: 'huis',
    part_of_speech: 'noun',
    is_irregular: false,
    is_reflexive: false,
    is_expression: false,
    expression_type: null,
    is_separable: false,
    prefix_part: null,
    root_verb: null,
    article: 'het',
    plural: null,
    translations: { en: ['house'] },
    examples: [],
    synonyms: [],
    antonyms: [],
    conjugation: null,
    preposition: null,
    image_url: null,
    tts_url: null,
    interval_days: 1,
    repetition_count: 0,
    easiness_factor: 2.5,
    next_review_date: DEFAULT_REVIEW_DATE,
    last_reviewed_at: null,
    analysis_notes: null,
    usage_notes: null,
    created_at: DEFAULT_TIMESTAMP,
    updated_at: DEFAULT_TIMESTAMP,
    sync_status: 'pending',
    ...overrides,
  })

  const createWordsPullQuery = (
    range: jest.Mock = jest.fn().mockResolvedValue({ data: [], error: null })
  ) => {
    const query = {
      eq: jest.fn(),
      gte: jest.fn(),
      in: jest.fn(),
      is: jest.fn(),
      order: jest.fn(),
      range,
    }
    query.eq.mockReturnValue(query)
    query.gte.mockReturnValue(query)
    query.in.mockReturnValue(query)
    query.is.mockReturnValue(query)
    query.order.mockReturnValue(query)
    return query
  }

  const createProgressPullQuery = createWordsPullQuery

  const createServerAcknowledgements = (
    payload: unknown
  ): Record<string, unknown>[] => {
    const rows = Array.isArray(payload) ? payload : [payload]

    return rows
      .filter(
        (row): row is Record<string, unknown> =>
          typeof row === 'object' && row !== null
      )
      .map(row => {
        if (typeof row.event_id === 'string') {
          return {
            event_id: row.event_id,
            created_at: SERVER_TIMESTAMP,
          }
        }
        if (typeof row.progress_id === 'string') {
          return {
            progress_id: row.progress_id,
            updated_at: SERVER_TIMESTAMP,
            deleted_at: row.deleted_at ?? null,
          }
        }
        if (typeof row.word_id === 'string') {
          return {
            word_id: row.word_id,
            updated_at: SERVER_TIMESTAMP,
            deleted_at: row.deleted_at ?? null,
          }
        }
        return {
          collection_id: row.collection_id,
          updated_at: SERVER_TIMESTAMP,
        }
      })
  }

  const createUpsertMock = (
    ...results: { data?: unknown[] | null; error?: unknown }[]
  ): jest.Mock => {
    let resultIndex = 0

    return jest.fn().mockImplementation((payload: unknown) => {
      const configuredResult = results[resultIndex++]
      const response = {
        data:
          configuredResult && 'data' in configuredResult
            ? configuredResult.data
            : createServerAcknowledgements(payload),
        error: configuredResult?.error ?? null,
      }

      return {
        select: jest.fn().mockResolvedValue(response),
      }
    })
  }

  const createUpdateMock = (idColumn: 'word_id' | 'progress_id'): jest.Mock =>
    jest.fn().mockImplementation((updates: Record<string, unknown>) => {
      let ids: string[] = []
      const query = {
        eq: jest.fn(),
        in: jest.fn(),
        select: jest.fn().mockImplementation(async () => ({
          data: ids.map(id => ({
            [idColumn]: id,
            updated_at: SERVER_TIMESTAMP,
            deleted_at: updates.deleted_at ?? null,
          })),
          error: null,
        })),
      }
      query.eq.mockReturnValue(query)
      query.in.mockImplementation((_column: string, values: string[]) => {
        ids = values
        return query
      })
      return query
    })

  const createProgressTable = (
    query = createProgressPullQuery(),
    update = createUpdateMock('progress_id'),
    upsert = createUpsertMock()
  ) => ({
    select: jest.fn().mockReturnValue(query),
    upsert,
    update,
  })

  const createReviewEventTable = (
    query = createWordsPullQuery(),
    upsert = createUpsertMock()
  ) => ({
    select: jest.fn().mockReturnValue(query),
    upsert,
  })

  const mockSupabaseFrom = (
    implementation: (tableName: string) => unknown,
    reviewEventTable = createReviewEventTable()
  ): void => {
    ;(supabase.from as jest.Mock).mockImplementation((tableName: string) =>
      tableName === 'review_events'
        ? reviewEventTable
        : implementation(tableName)
    )
  }

  let syncManager: SyncManager
  const userId = generateId('user')

  beforeEach(() => {
    jest.clearAllMocks()
    syncManager = new SyncManager()
    jest.mocked(wordRepository.getPendingSyncWords).mockResolvedValue([])
    jest
      .mocked(wordRepository.getAcknowledgedLearningWordIds)
      .mockResolvedValue([])
    jest.mocked(supabase.rpc).mockResolvedValue({
      data: 2,
      error: null,
      count: null,
      status: 200,
      statusText: 'OK',
    })
    jest.mocked(learningResetRepository.getNext).mockResolvedValue(null)
    jest.mocked(reviewCorrectionRepository.getNext).mockResolvedValue(null)
    jest.mocked(reviewCorrectionSync.isAvailable).mockResolvedValue(false)
    jest.mocked(reviewCorrectionSync.pull).mockResolvedValue(0)
    jest.mocked(reviewCorrectionSync.push).mockResolvedValue(undefined)
    jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(false)
    jest.mocked(dictionaryContentSync.pull).mockResolvedValue(0)
    jest
      .mocked(dictionaryImportRepository.getAcknowledgedWordIds)
      .mockResolvedValue([])
    jest.mocked(dictionaryContentSync.pullRequired).mockResolvedValue(0)
    jest.mocked(dictionaryContentSync.push).mockResolvedValue(0)
    jest.mocked(dictionaryContentSync.refreshChanges).mockResolvedValue(0)
    jest
      .mocked(learningResetRepository.acknowledge)
      .mockReset()
      .mockResolvedValue(undefined)
    jest.mocked(dictionaryImportDeliveryRepository.getAll).mockResolvedValue([])
    ;(supabase as any).auth = {
      getUser: jest
        .fn()
        .mockResolvedValue({ data: { user: { id: userId } }, error: null }),
      onAuthStateChange: jest.fn(() => ({
        data: { subscription: { unsubscribe: jest.fn() } },
      })),
      getSession: jest.fn().mockResolvedValue({
        data: { session: createSession(60 * 60) },
        error: null,
      }),
      refreshSession: jest.fn().mockResolvedValue({
        data: { session: createSession(60 * 60) },
        error: null,
      }),
    }
    mockSupabaseFrom((tableName: string) => {
      const resolved = { data: [], error: null, count: 0 }

      if (tableName === 'words') {
        return {
          select: jest.fn().mockReturnValue(createWordsPullQuery()),
          upsert: createUpsertMock(),
          update: createUpdateMock('word_id'),
        }
      }

      if (tableName === 'user_progress') {
        return createProgressTable()
      }

      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue(resolved),
        }),
        upsert: createUpsertMock(),
        update: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            in: jest.fn().mockResolvedValue(resolved),
          }),
        }),
        delete: jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue(resolved),
        }),
      }
    })
    ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)
    ;(networkUtils.getSyncCursor as jest.Mock).mockResolvedValue(null)
    ;(networkUtils.setSyncCursor as jest.Mock).mockResolvedValue(void 0)
    jest
      .mocked(networkUtils.setLastSyncTimestamp)
      .mockReset()
      .mockResolvedValue(undefined)
    ;(wordService.checkWordExists as jest.Mock).mockResolvedValue(null)
    ;(
      collectionRepository.getCollectionsByUserId as jest.Mock
    ).mockResolvedValue([])
    ;(wordRepository.getDeletedWords as jest.Mock).mockResolvedValue([])
    ;(progressRepository.getDeletedProgress as jest.Mock).mockResolvedValue([])
    ;(progressRepository.getPendingSyncProgress as jest.Mock).mockResolvedValue(
      []
    )
    ;(
      reviewEventRepository.getPendingSyncEvents as jest.Mock
    ).mockResolvedValue([])
  })

  describe('production failure grouping', () => {
    const runtimeGlobal = globalThis as typeof globalThis & { __DEV__: boolean }
    let previousDev: boolean
    let previousDictionaryGate: string | undefined

    beforeEach(() => {
      previousDev = runtimeGlobal.__DEV__
      previousDictionaryGate =
        process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
      runtimeGlobal.__DEV__ = false
      process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'false'
    })

    afterEach(() => {
      runtimeGlobal.__DEV__ = previousDev
      if (previousDictionaryGate === undefined)
        delete process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
      else
        process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED =
          previousDictionaryGate
    })

    const failCollectionWrite = (error: Error) => {
      jest.mocked(supabase.from).mockReturnValueOnce({
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockResolvedValue({
            data: [createMockCollection({ user_id: userId })],
            error: null,
            count: 1,
          }),
        }),
      } as unknown as ReturnType<typeof supabase.from>)
      jest
        .mocked(collectionRepository.saveCollections)
        .mockRejectedValueOnce(error)
    }

    it.each([
      "Call to function 'NativeStatement.finalizeAsync' has been rejected. → Caused by: Error code \u0005: database is locked",
      "FunctionCallException: Calling 'finalizeAsync' failed → SQLiteErrorException: Error code 5: database is locked",
      'database table is locked',
    ])(
      'separates exhausted native locks from other sync failures: %s',
      async message => {
        const error = new Error(message)
        failCollectionWrite(error)

        const result = await syncManager.performSync(userId)

        expect(collectionRepository.saveCollections).toHaveBeenCalledTimes(1)
        expect(result).toMatchObject({ success: false, error: message })
        expect(Sentry.captureException).toHaveBeenCalledTimes(1)
        expect(Sentry.captureException).toHaveBeenCalledWith(
          error,
          expect.objectContaining({
            tags: expect.objectContaining({
              sync_error_type: 'database_locked',
            }),
            fingerprint: [SYNC_ERROR_FINGERPRINT, 'database_locked'],
          })
        )
        expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
        expect(supabase.auth.refreshSession).not.toHaveBeenCalled()
      }
    )

    it('separates unavailable dictionary capability without acknowledging delivery', async () => {
      process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
      jest
        .mocked(dictionaryContentSync.isAvailable)
        .mockResolvedValueOnce(false)

      const result = await syncManager.performSync(userId)

      expect(result).toMatchObject({
        success: false,
        error: DICTIONARY_PROTOCOL_UNAVAILABLE,
      })
      expect(Sentry.captureException).toHaveBeenCalledTimes(1)
      expect(Sentry.captureException).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({
            sync_error_type: 'dictionary_protocol',
          }),
          fingerprint: [SYNC_ERROR_FINGERPRINT, 'dictionary_protocol'],
        })
      )
      expect(dictionaryContentSync.push).not.toHaveBeenCalled()
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
      expect(supabase.auth.refreshSession).not.toHaveBeenCalled()
    })

    it('reports a lock after session recovery once without another refresh', async () => {
      const lock = new Error('database is locked')
      jest
        .mocked(collectionRepository.getPendingSyncCollections)
        .mockRejectedValueOnce(new Error(JWT_EXPIRED))
        .mockRejectedValueOnce(lock)

      const result = await syncManager.performSync(userId)

      expect(result).toMatchObject({ success: false, error: lock.message })
      expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(1)
      expect(Sentry.captureException).toHaveBeenCalledTimes(1)
      expect(Sentry.captureException).toHaveBeenCalledWith(
        lock,
        expect.objectContaining({
          fingerprint: [SYNC_ERROR_FINGERPRINT, 'database_locked'],
        })
      )
    })

    it('keeps schema failures in the fallback group without refreshing auth', async () => {
      const error = new Error('no such table: collections')
      failCollectionWrite(error)
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(false)
      expect(Sentry.captureException).toHaveBeenCalledWith(
        error,
        expect.objectContaining({
          fingerprint: [SYNC_ERROR_FINGERPRINT, 'other'],
        })
      )
      expect(supabase.auth.refreshSession).not.toHaveBeenCalled()
    })

    it.each([
      [
        Object.assign(new Error('database is locked'), { code: '42501' }),
        'rls',
      ],
      [new Error('JWT expired; database is locked'), 'auth_expired'],
    ])('keeps session recovery precedence for %s', async (error, category) => {
      jest
        .mocked(collectionRepository.getPendingSyncCollections)
        .mockRejectedValueOnce(error)
        .mockRejectedValueOnce(error)
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(false)
      expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(1)
      expect(Sentry.captureException).toHaveBeenCalledTimes(1)
      expect(Sentry.captureException).toHaveBeenCalledWith(
        error,
        expect.objectContaining({
          tags: expect.objectContaining({ sync_error_type: category }),
          fingerprint: ['sync-retry-failed', 'pull_collections', category],
        })
      )
    })
  })

  describe('sync status subscriptions', () => {
    it('stops before collection deletion if cancellation delivery fails', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      jest
        .mocked(dictionaryImportRecoverySync.push)
        .mockRejectedValueOnce(new Error('Cancellation reply lost'))
      jest.mocked(collectionRepository.getDeletedCollections).mockClear()
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(false)
      expect(dictionaryImportRecoverySync.push).toHaveBeenCalledWith(
        userId,
        true
      )
      expect(collectionService.deleteCollection).not.toHaveBeenCalled()
      expect(dictionaryImportSync.push).not.toHaveBeenCalled()
      expect(dictionaryContentSync.push).not.toHaveBeenCalled()
    })

    it('does not echo the historical target through metadata while learning is pending', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      const word = {
        ...createMockWord({
          user_id: userId,
          collection_id: MAIN_COLLECTION_ID,
        }),
        sync_status: 'pending' as const,
        deleted_at: null,
        last_sync_attempt_at: null,
        synced_at: null,
      }
      jest.mocked(wordRepository.getPendingSyncWords).mockResolvedValue([word])
      jest.mocked(dictionaryImportDeliveryRepository.getAll).mockResolvedValue([
        {
          word_id: word.word_id,
          user_id: userId,
          original_intent_json: '{}',
          local_placement_revision: 1,
          acknowledged_placement_revision: 1,
          recovery_version: 1,
          cancelled: 0,
        },
      ])
      jest.mocked(collectionRepository.getCollectionsByIds).mockResolvedValue([
        {
          ...createMockCollection({
            collection_id: MAIN_COLLECTION_ID,
            user_id: userId,
          }),
          sync_status: 'synced',
          last_sync_attempt_at: null,
          synced_at: DEFAULT_TIMESTAMP,
        },
      ])
      const upsert = createUpsertMock()
      const update = createUpdateMock('word_id')
      mockSupabaseFrom(table => {
        if (table === 'words')
          return {
            select: jest.fn((columns: string) =>
              columns === 'word_id,collection_id,updated_at,deleted_at'
                ? createWordsPullQuery(
                    jest.fn().mockResolvedValue({
                      data: [
                        {
                          word_id: word.word_id,
                          collection_id: 'current-server-target',
                          updated_at: DEFAULT_TIMESTAMP,
                          deleted_at: null,
                        },
                      ],
                      error: null,
                    })
                  )
                : createWordsPullQuery()
            ),
            upsert,
            update,
          }
        if (table === 'user_progress') return createProgressTable()
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
        }
      })
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(true)
      expect(upsert).not.toHaveBeenCalled()
      expect(update).not.toHaveBeenCalled()
      expect(
        dictionaryImportDeliveryRepository.hydrateDeliveredPlacement
      ).toHaveBeenCalledWith(
        userId,
        word.word_id,
        1,
        'current-server-target',
        expect.any(Function)
      )
      expect(dictionaryContentSync.push).toHaveBeenCalled()
      expect(reviewEventRepository.getPendingSyncEvents).toHaveBeenCalled()
    })

    it('delivers import identities before dictionary and learning commands', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      await syncManager.performSync(userId)
      expect(dictionaryImportSync.push).toHaveBeenCalledWith(userId)
      expect(
        jest.mocked(dictionaryImportSync.push).mock.invocationCallOrder[0]
      ).toBeLessThan(
        jest.mocked(dictionaryContentSync.push).mock.invocationCallOrder[0]
      )
      expect(
        jest.mocked(dictionaryContentSync.push).mock.invocationCallOrder[0]
      ).toBeLessThan(
        jest.mocked(reviewEventRepository.getPendingSyncEvents).mock
          .invocationCallOrder[0]
      )
    })

    it('refreshes deferred personal SRS by ID even after the ordinary word cursor advanced', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      jest
        .mocked(dictionaryPersonalRefreshRepository.getWordIds)
        .mockResolvedValueOnce([REMOTE_WORD_ID])
      jest.mocked(networkUtils.getSyncCursor).mockResolvedValue({
        updatedAt: '2026-12-01T00:00:00Z',
        id: 'later-word',
      })
      const remote = createPendingWord({
        word_id: REMOTE_WORD_ID,
        updated_at: SERVER_TIMESTAMP,
        repetition_count: 12,
      })
      const query = createWordsPullQuery()
      let targeted = false
      query.in.mockImplementation(() => {
        targeted = true
        return query
      })
      query.range.mockImplementation(async () => ({
        data: targeted ? [remote] : [],
        error: null,
      }))
      mockSupabaseFrom(table => {
        if (table === 'words')
          return {
            select: jest.fn().mockReturnValue(query),
            upsert: createUpsertMock(),
          }
        if (table === 'user_progress') return createProgressTable()
        return {
          select: jest.fn().mockReturnValue(createWordsPullQuery()),
          upsert: createUpsertMock(),
        }
      })
      jest.mocked(dictionaryContentSync.pull).mockResolvedValueOnce(1)
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(true)
      expect(query.in).toHaveBeenCalledWith('word_id', [REMOTE_WORD_ID])
      expect(wordRepository.saveWords).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            word_id: REMOTE_WORD_ID,
            repetition_count: 12,
          }),
        ],
        { preserveUnsynced: true, completePersonalRead: true }
      )
      expect(dictionaryContentSync.pull).toHaveBeenCalledWith(userId, [
        REMOTE_WORD_ID,
      ])
      expect(
        jest.mocked(dictionaryContentSync.pull).mock.invocationCallOrder[0]
      ).toBeLessThan(
        jest.mocked(dictionaryPersonalRefreshRepository.acknowledge).mock
          .invocationCallOrder[0]
      )
      expect(
        dictionaryPersonalRefreshRepository.acknowledge
      ).toHaveBeenCalledWith(userId, [REMOTE_WORD_ID])
      expect(networkUtils.setSyncCursor).not.toHaveBeenCalledWith(
        userId,
        'words',
        expect.anything()
      )
    })

    it('retains deferred personal hydration when the targeted row is missing', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      jest
        .mocked(dictionaryPersonalRefreshRepository.getWordIds)
        .mockResolvedValueOnce([REMOTE_WORD_ID])
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(false)
      expect(
        dictionaryPersonalRefreshRepository.acknowledge
      ).not.toHaveBeenCalled()
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
    })

    it.each(['unavailable', 'network failure'])(
      'delivers learning while dictionary capability has %s without private snapshot writes',
      async failure => {
        const previous = process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
        process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
        if (failure === 'network failure')
          jest
            .mocked(dictionaryContentSync.isAvailable)
            .mockRejectedValueOnce(new Error('Dictionary network failure'))
        else
          jest
            .mocked(dictionaryContentSync.isAvailable)
            .mockResolvedValueOnce(false)
        jest.mocked(wordRepository.getPendingSyncWords).mockResolvedValue([
          {
            ...createMockWord({ word_id: 'deferred-word', user_id: userId }),
            deleted_at: null,
            last_sync_attempt_at: null,
            synced_at: null,
            register: null,
            sync_status: 'pending' as const,
          },
        ])
        try {
          const result = await syncManager.performSync(userId)
          expect(result.success).toBe(false)
          expect(result.error).toContain('Dictionary')
          expect(dictionaryContentSync.isAvailable).toHaveBeenCalledWith(userId)
          expect(
            reviewEventRepository.getPendingSyncEvents
          ).toHaveBeenCalledWith(userId, 500)
          expect(
            progressRepository.getPendingSyncProgress
          ).toHaveBeenCalledWith(userId)
          expect(wordRepository.getPendingSyncWords).not.toHaveBeenCalled()
          expect(dictionaryContentSync.push).not.toHaveBeenCalled()
          expect(wordRepository.markWordsSynced).not.toHaveBeenCalled()
          expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
        } finally {
          if (previous === undefined)
            delete process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
          else process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = previous
        }
      }
    )

    it('keeps learning queues flowing but reports a retained content conflict', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      jest
        .mocked(dictionaryContentSync.push)
        .mockRejectedValue(
          new DictionaryContentConflictError('Resolve the content conflict')
        )
      const result = await syncManager.performSync(userId)
      expect(reviewEventRepository.getPendingSyncEvents).toHaveBeenCalledWith(
        userId,
        500
      )
      expect(result).toMatchObject({ success: false, dictionaryConflict: true })
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
    })

    it('reports a mode return as an actionable content conflict while learning continues', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      jest
        .mocked(dictionaryContentSync.pullRequired)
        .mockRejectedValue(
          new DictionaryModeReconciliationRequiredError('word')
        )
      const result = await syncManager.performSync(userId)
      expect(reviewEventRepository.getPendingSyncEvents).toHaveBeenCalledWith(
        userId,
        500
      )
      expect(result).toMatchObject({ success: false, dictionaryConflict: true })
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
    })

    it.each([
      ['synced', 0],
      [null, 0],
      ['pending', 1],
    ])(
      'handles collection status %s with %i writes during legacy word sync',
      async (syncStatus, expectedWrites) => {
        const word = createPendingWord()
        jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(false)
        ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
          word,
        ])
        ;(
          collectionRepository.getCollectionsByIds as jest.Mock
        ).mockResolvedValue([
          {
            ...createMockCollection({
              collection_id: MAIN_COLLECTION_ID,
              user_id: userId,
            }),
            sync_status: syncStatus,
          },
        ])
        const collectionUpsert = createUpsertMock()
        if (expectedWrites === 0) {
          collectionUpsert.mockReturnValue({
            select: jest.fn().mockResolvedValue({
              data: null,
              error: {
                code: '42501',
                message:
                  'new row violates row-level security policy for table "collections"',
              },
            }),
          })
        }
        const wordsUpsert = createUpsertMock()
        mockSupabaseFrom(table => {
          if (table === 'collections') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
              upsert: collectionUpsert,
            }
          }
          if (table === 'words') {
            return {
              select: jest.fn().mockReturnValue(createWordsPullQuery()),
              upsert: wordsUpsert,
            }
          }
          return createProgressTable()
        })

        const result = await syncManager.performSync(userId)

        expect(result).toMatchObject({ success: true, wordsSynced: 1 })
        expect(collectionUpsert).toHaveBeenCalledTimes(expectedWrites)
        expect(wordsUpsert).toHaveBeenCalledTimes(1)
      }
    )

    it.each([false, true])(
      'avoids collection INSERT for a delivered target while writing word metadata (word exists: %s)',
      async delivered => {
        jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
        const word = createPendingWord({
          word_id: 'existing-linked-word',
          synced_at: delivered ? SERVER_TIMESTAMP : null,
        })
        ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
          word,
        ])
        ;(
          collectionRepository.getCollectionsByIds as jest.Mock
        ).mockResolvedValue([
          {
            collection_id: MAIN_COLLECTION_ID,
            user_id: userId,
            name: 'Main',
            is_shared: false,
            created_at: DEFAULT_TIMESTAMP,
            sync_status: 'synced',
          },
        ])
        const collectionUpsert = createUpsertMock({
          error: {
            code: '42501',
            message: 'read-only collection INSERT denied',
          },
        })
        const upsert = createUpsertMock({ data: [] })
        const query = {
          eq: jest.fn(),
          in: jest.fn(),
          is: jest.fn(),
          select: jest.fn().mockResolvedValue({
            data: createServerAcknowledgements([word]),
            error: null,
          }),
        }
        query.eq.mockReturnValue(query)
        query.in.mockReturnValue(query)
        query.is.mockReturnValue(query)
        const update = jest.fn().mockReturnValue(query)
        mockSupabaseFrom(table => {
          if (table === 'words')
            return {
              select: jest.fn().mockImplementation(columns =>
                columns === 'word_id'
                  ? createWordsPullQuery(
                      jest.fn().mockResolvedValue({
                        data: delivered ? [{ word_id: word.word_id }] : [],
                        error: null,
                      })
                    )
                  : createWordsPullQuery()
              ),
              upsert,
              update,
            }
          if (table === 'user_progress') return createProgressTable()
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
            upsert: collectionUpsert,
          }
        })
        const result = await syncManager.performSync(userId)
        expect(result.success).toBe(true)
        expect(collectionUpsert).not.toHaveBeenCalled()
        if (delivered) expect(upsert).not.toHaveBeenCalled()
        else
          expect(upsert).toHaveBeenCalledWith(expect.any(Array), {
            onConflict: 'word_id',
            ignoreDuplicates: true,
          })
        expect(update).toHaveBeenCalledWith({
          collection_id: MAIN_COLLECTION_ID,
        })
        expect(query.eq).toHaveBeenCalledWith('user_id', userId)
        expect(query.is).toHaveBeenCalledWith('deleted_at', null)
        expect(dictionaryContentSync.push).toHaveBeenCalledWith(userId)
      }
    )

    it('never bootstraps an acknowledged imported identity after its remote row disappears', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      const word = {
        ...createMockWord({
          word_id: 'deleted-import',
          user_id: userId,
          collection_id: MAIN_COLLECTION_ID,
        }),
        sync_status: 'pending' as const,
        deleted_at: null,
        synced_at: null,
        last_sync_attempt_at: null,
      }
      jest.mocked(wordRepository.getPendingSyncWords).mockResolvedValue([word])
      jest
        .mocked(dictionaryImportRepository.getAcknowledgedWordIds)
        .mockResolvedValue([word.word_id])
      jest.mocked(collectionRepository.getCollectionsByIds).mockResolvedValue([
        {
          ...createMockCollection({
            collection_id: MAIN_COLLECTION_ID,
            user_id: userId,
          }),
          sync_status: 'synced',
          synced_at: DEFAULT_TIMESTAMP,
          last_sync_attempt_at: null,
        },
      ])
      const upsert = createUpsertMock()
      mockSupabaseFrom(table => {
        if (table === 'words')
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert,
            update: createUpdateMock('word_id'),
          }
        if (table === 'user_progress') return createProgressTable()
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
        }
      })
      const result = await syncManager.performSync(userId)
      expect(upsert).not.toHaveBeenCalled()
      expect(result).toMatchObject({
        success: false,
        error: expect.stringContaining(
          'Imported personal identity is unavailable'
        ),
      })
      expect(wordRepository.reconcilePushedWords).not.toHaveBeenCalled()
      expect(dictionaryContentSync.push).not.toHaveBeenCalled()
    })

    it('hydrates dictionary content before draining dictionary commands', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(dictionaryContentSync.pullRequired).toHaveBeenCalledWith(
        userId,
        []
      )
      expect(dictionaryContentSync.refreshChanges).toHaveBeenCalledWith(userId)
      expect(dictionaryContentSync.push).toHaveBeenCalledWith(userId)
      expect(
        jest.mocked(dictionaryContentSync.pullRequired).mock
          .invocationCallOrder[0]
      ).toBeLessThan(
        jest.mocked(dictionaryContentSync.push).mock.invocationCallOrder[0]
      )
    })

    it('keeps local changes when the backend does not support command sync', async () => {
      jest.mocked(supabase.rpc).mockResolvedValueOnce({
        data: 1,
        error: null,
        count: null,
        status: 200,
        statusText: 'OK',
      })
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(false)
      expect(result.error).toContain('backend protocol 2')
      expect(supabase.from).not.toHaveBeenCalled()
      expect(wordRepository.reconcilePushedWords).not.toHaveBeenCalled()
      expect(reviewEventRepository.reconcilePushedEvents).not.toHaveBeenCalled()
      expect(learningResetRepository.acknowledge).not.toHaveBeenCalled()
      expect(getLearningQueueHealth).toHaveBeenCalledWith(userId)
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        'Learning synchronization health',
        expect.objectContaining({ fingerprint: ['sync-health', 'protocol'] })
      )
    })

    it('should subscribe to sync status updates', () => {
      const callback = jest.fn()
      const unsubscribe = syncManager.subscribeSyncStatus(callback)

      expect(typeof unsubscribe).toBe('function')
    })

    it('should unsubscribe from sync updates', () => {
      const callback = jest.fn()
      const unsubscribe = syncManager.subscribeSyncStatus(callback)

      unsubscribe()

      // After unsubscribe, callback should not be called (tested in actual sync)
      expect(callback).not.toHaveBeenCalled()
    })

    it('should handle multiple subscribers', () => {
      const callback1 = jest.fn()
      const callback2 = jest.fn()

      syncManager.subscribeSyncStatus(callback1)
      syncManager.subscribeSyncStatus(callback2)

      expect(callback1).not.toHaveBeenCalled()
      expect(callback2).not.toHaveBeenCalled()
    })
  })

  describe('network detection', () => {
    it('should skip auth and sync when internet is not reachable', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(false)

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toBe('No network connection')
      expect(result.wordsSynced).toBe(0)
      expect(supabase.auth.getSession).not.toHaveBeenCalled()
    })

    it('should use reachability-aware preflight before proceeding', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      await syncManager.performSync(userId)

      expect(networkUtils.isNetworkAvailable).toHaveBeenCalled()
    })
  })

  describe('auth preflight', () => {
    it.each([
      [-1, true],
      [0, true],
      [30, true],
      [31, false],
    ])(
      'refreshes at the expiry safety boundary of %i seconds (refresh=%s)',
      async (seconds, shouldRefresh) => {
        jest
          .spyOn(Date, 'now')
          .mockReturnValue(Date.parse('2026-09-05T12:00:00Z'))
        try {
          jest.mocked(supabase.auth.getSession).mockResolvedValue({
            data: { session: createSession(seconds) },
            error: null,
          } as Awaited<ReturnType<typeof supabase.auth.getSession>>)
          expect((await syncManager.performSync(userId)).success).toBe(true)
          expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(
            shouldRefresh ? 1 : 0
          )
        } finally {
          jest.restoreAllMocks()
        }
      }
    )

    it('recovers offline → expired session → failed refresh → online retry without discarding pending data', async () => {
      jest.mocked(networkUtils.isNetworkAvailable).mockResolvedValueOnce(false)
      jest
        .mocked(supabase.auth.getSession)
        .mockResolvedValue({ data: { session: null }, error: null })
      jest
        .mocked(supabase.auth.refreshSession)
        .mockRejectedValueOnce(new Error('Network interrupted'))

      expect((await syncManager.performSync(userId)).error).toBe(
        'No network connection'
      )
      expect(supabase.auth.getSession).not.toHaveBeenCalled()
      expect((await syncManager.performSync(userId)).error).toBe(
        SYNC_AUTH_PRECHECK_ERROR
      )
      expect(supabase.from).not.toHaveBeenCalled()
      expect(wordRepository.getPendingSyncWords).not.toHaveBeenCalled()
      expect(wordRepository.markWordsSynced).not.toHaveBeenCalled()
      expect((await syncManager.performSync(userId)).success).toBe(true)
      expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(2)
      expect(wordRepository.getPendingSyncWords).toHaveBeenCalledWith(userId)
    })

    it('blocks database writes if refresh returns an already-expired session', async () => {
      jest
        .mocked(supabase.auth.getSession)
        .mockResolvedValue({ data: { session: null }, error: null })
      jest.mocked(supabase.auth.refreshSession).mockResolvedValue({
        data: { session: createSession(-1) },
        error: null,
      } as Awaited<ReturnType<typeof supabase.auth.refreshSession>>)
      expect((await syncManager.performSync(userId)).error).toBe(
        SYNC_AUTH_PRECHECK_ERROR
      )
      expect(supabase.from).not.toHaveBeenCalled()
    })

    it('should refresh expired session before sync stages', async () => {
      ;(supabase.auth.getSession as jest.Mock).mockResolvedValue({
        data: { session: createSession(-60) },
        error: null,
      })
      ;(supabase.auth.refreshSession as jest.Mock).mockResolvedValue({
        data: { session: createSession(60 * 60) },
        error: null,
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(1)
    })

    it('should return controlled error and skip sync stages when refresh fails', async () => {
      ;(supabase.auth.getSession as jest.Mock).mockResolvedValue({
        data: { session: null },
        error: null,
      })
      ;(supabase.auth.refreshSession as jest.Mock).mockResolvedValue({
        data: { session: null },
        error: { message: 'Refresh token invalid' },
      })
      ;(supabase.from as jest.Mock).mockClear()

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toBe(SYNC_AUTH_PRECHECK_ERROR)
      expect(supabase.from).not.toHaveBeenCalled()
    })
  })

  describe('auth/rls retry hardening', () => {
    it('should retry pull words once after JWT expiry by refreshing session', async () => {
      const wordsRange = jest
        .fn()
        .mockResolvedValueOnce({
          data: null,
          error: { message: JWT_EXPIRED },
        })
        .mockResolvedValueOnce({
          data: [],
          error: null,
        })

      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery(wordsRange)),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
          delete: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(wordsRange).toHaveBeenCalledTimes(2)
      expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(1)
      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'sync.retry',
          level: 'warning',
          data: expect.objectContaining({
            stage: 'pull_words',
            syncErrorType: 'auth_expired',
          }),
        })
      )
    })

    it('should return controlled sync error when retry refresh fails', async () => {
      const wordsRange = jest.fn().mockResolvedValueOnce({
        data: null,
        error: { message: JWT_EXPIRED },
      })

      ;(supabase.auth.refreshSession as jest.Mock).mockResolvedValue({
        data: { session: null },
        error: { message: 'Refresh token invalid' },
      })
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery(wordsRange)),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
          delete: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toBe(SYNC_AUTH_PRECHECK_ERROR)
      expect(Sentry.captureException).not.toHaveBeenCalled()
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        'Sync retry aborted because session refresh failed',
        expect.objectContaining({
          tags: expect.objectContaining({
            operation: 'pull_words',
            sync_retry: 'refresh_failed',
          }),
        })
      )
    })

    it.each(['recover', 'changed', 'read_only', 'persistent'])(
      'keeps denied words pending until acknowledged (%s)',
      async scenario => {
        const pendingWord = createPendingWord({
          word_id: 'word-rls',
        })
        const rlsError = {
          code: '42501',
          message:
            'new row violates row-level security policy for table "words"',
          details: 'RLS check failed',
        }

        ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
          pendingWord,
        ])
        ;(
          collectionRepository.getCollectionsByIds as jest.Mock
        ).mockResolvedValue([
          {
            collection_id: MAIN_COLLECTION_ID,
            user_id: userId,
            name: 'Main',
            is_shared: false,
            created_at: DEFAULT_TIMESTAMP,
          },
        ])
        ;(wordService.checkWordExists as jest.Mock).mockResolvedValue(null)

        if (scenario === 'changed')
          (supabase.auth.refreshSession as jest.Mock).mockResolvedValueOnce({
            data: {
              session: { ...createSession(3600), user: { id: 'another' } },
            },
            error: null,
          })
        if (scenario === 'read_only')
          (supabase.rpc as jest.Mock)
            .mockResolvedValueOnce({ data: 2, error: null })
            .mockResolvedValueOnce({ data: 'read_only', error: null })
        const wordsUpsert = createUpsertMock(
          { error: { ...rlsError, message: 'Permission denied' } },
          scenario === 'persistent' ? { error: rlsError } : {}
        )

        mockSupabaseFrom((tableName: string) => {
          if (tableName === 'collections') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
              upsert: createUpsertMock(),
              delete: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
            }
          }

          if (tableName === 'words') {
            return {
              select: jest.fn().mockReturnValue(createWordsPullQuery()),
              upsert: wordsUpsert,
            }
          }

          if (tableName === 'user_progress') {
            return createProgressTable()
          }

          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
            upsert: createUpsertMock(),
          }
        })

        const result = await syncManager.performSync(userId)

        if (scenario !== 'recover') {
          expect(result.success).toBe(false)
          expect(wordsUpsert).toHaveBeenCalledTimes(
            scenario === 'persistent' ? 2 : 1
          )
          expect(wordRepository.reconcilePushedWords).not.toHaveBeenCalled()
          expect(wordRepository.markWordsSynced).not.toHaveBeenCalled()
          if (scenario === 'read_only') {
            expect(result.error).toContain('read-only access')
            expect(supabase.auth.refreshSession).not.toHaveBeenCalled()
          }
          return
        }
        expect(result.success).toBe(true)
        expect(wordRepository.reconcilePushedWords).toHaveBeenCalledTimes(1)
        expect(wordsUpsert).toHaveBeenCalledTimes(2)
        expect(supabase.auth.refreshSession).toHaveBeenCalledTimes(1)
        expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
          expect.objectContaining({
            category: 'sync.retry',
            level: 'warning',
            data: expect.objectContaining({
              stage: 'push_words',
              syncErrorType: 'rls',
            }),
          })
        )
      }
    )

    it('refuses to reassign another owner’s pending word to the signed-in user', async () => {
      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
        createPendingWord({ user_id: 'stale-user-id' }),
      ])
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(false)
      expect(result.error).toContain('owner mismatch')
      expect(wordRepository.reconcilePushedWords).not.toHaveBeenCalled()
      expect(wordRepository.markWordsSynced).not.toHaveBeenCalled()
    })

    it('should always push words with authenticated user_id', async () => {
      const pendingWord = createPendingWord({
        word_id: 'word-user-normalized',
        user_id: userId,
        usage_notes: {
          summary: 'Use huis in everyday conversation.',
          contrasts: [],
        },
      })

      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
        pendingWord,
      ])
      ;(
        collectionRepository.getCollectionsByIds as jest.Mock
      ).mockResolvedValue([
        {
          collection_id: MAIN_COLLECTION_ID,
          user_id: userId,
          name: 'Main',
          is_shared: false,
          created_at: DEFAULT_TIMESTAMP,
        },
      ])
      ;(wordService.checkWordExists as jest.Mock).mockResolvedValue(null)

      const wordsUpsert = createUpsertMock()
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
            upsert: createUpsertMock(),
            delete: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }
        }

        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: wordsUpsert,
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)
      const syncedWordsPayload = wordsUpsert.mock.calls[0][0]

      expect(result.success).toBe(true)
      expect(Array.isArray(syncedWordsPayload)).toBe(true)
      expect(syncedWordsPayload[0].user_id).toBe(userId)
      expect(syncedWordsPayload[0].tts_url).toBe('')
      expect(syncedWordsPayload[0].usage_notes).toEqual({
        summary: 'Use huis in everyday conversation.',
        contrasts: [],
      })
    })
  })

  describe('sync state management', () => {
    const SYNC_IN_PROGRESS_ERROR = 'Sync already in progress'

    it('does not pull or push for an account changed while waiting', async () => {
      let release!: () => void
      const gate = new Promise<void>(resolve => {
        release = resolve
      })
      const correction = learningOperationQueue.run(() => gate)
      const sync = syncManager.performSync(userId)
      jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({
        data: {
          session: { ...createSession(3600), user: { id: 'another-user' } },
        },
        error: null,
      } as never)
      release()
      await correction
      expect((await sync).success).toBe(false)
      expect(supabase.from).not.toHaveBeenCalled()
      expect(supabase.rpc).not.toHaveBeenCalled()
    })

    it('holds later operations until sync finishes, including an offline result', async () => {
      let entered!: () => void
      let release!: (online: boolean) => void
      const started = new Promise<void>(resolve => {
        entered = resolve
      })
      const network = new Promise<boolean>(resolve => {
        release = resolve
      })
      jest
        .mocked(networkUtils.isNetworkAvailable)
        .mockImplementationOnce(() => {
          entered()
          return network
        })
      const sync = syncManager.performSync(userId)
      await started
      const operation = jest.fn(async () => 'saved')
      const next = learningOperationQueue.run(operation)
      await Promise.resolve()
      const callsBeforeRelease = operation.mock.calls.length
      release(false)
      expect((await sync).success).toBe(false)
      await expect(next).resolves.toBe('saved')
      expect(callsBeforeRelease).toBe(0)
    })

    it('waits for learning operations before starting network work', async () => {
      let release!: () => void
      const gate = new Promise<void>(resolve => {
        release = resolve
      })
      const correction = learningOperationQueue.run(() => gate)
      const sync = syncManager.performSync(userId)
      await Promise.resolve()
      const callsBeforeRelease = jest.mocked(networkUtils.isNetworkAvailable)
        .mock.calls.length
      const duplicate = await syncManager.performSync(userId)
      release()
      await Promise.all([correction, sync])
      expect(callsBeforeRelease).toBe(0)
      expect(duplicate.error).toBe(SYNC_IN_PROGRESS_ERROR)
      expect(networkUtils.isNetworkAvailable).toHaveBeenCalledTimes(1)
    })

    it('should prevent concurrent syncs', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      // Start first sync
      const sync1 = syncManager.performSync(userId)

      // Attempt second sync immediately
      const sync2 = syncManager.performSync(userId)

      const [result1, result2] = await Promise.all([sync1, sync2])

      // One of the two results should have the 'Sync already in progress' error
      // This tests that concurrent syncs are prevented
      const hasConcurrentError =
        result1.error === SYNC_IN_PROGRESS_ERROR ||
        result2.error === SYNC_IN_PROGRESS_ERROR

      expect(hasConcurrentError).toBe(true)
      // Both results should have the required properties
      expect(result1).toHaveProperty('success')
      expect(result2).toHaveProperty('success')
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledTimes(1)
    })

    it('should reset sync state after completion', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      await syncManager.performSync(userId)

      // Second sync should be allowed
      const result = await syncManager.performSync(userId)
      expect(result.error).not.toBe(SYNC_IN_PROGRESS_ERROR)
    })
  })

  describe('sync result', () => {
    it('should return sync result with timestamp', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      const result = await syncManager.performSync(userId)

      expect(result).toHaveProperty('timestamp')
      expect(result.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    })

    it('should include word and progress sync counts', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      const result = await syncManager.performSync(userId)

      expect(result).toHaveProperty('wordsSynced')
      expect(result).toHaveProperty('progressSynced')
      expect(typeof result.wordsSynced).toBe('number')
      expect(typeof result.progressSynced).toBe('number')
    })
  })

  describe('error handling', () => {
    it('should handle network check errors gracefully', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockRejectedValue(
        new Error('Network check failed')
      )

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toBeDefined()
    })

    it('should catch subscription callback errors', async () => {
      const errorCallback = jest.fn().mockImplementation(() => {
        throw new Error('Callback error')
      })
      const normalCallback = jest.fn()

      syncManager.subscribeSyncStatus(errorCallback)
      syncManager.subscribeSyncStatus(normalCallback)
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      // Should not throw even if callback errors - the key is that performSync completes
      const result = await syncManager.performSync(userId)

      // The test passes if performSync returns a result (doesn't throw)
      expect(result).toHaveProperty('success')
      expect(result).toHaveProperty('timestamp')
    })
  })

  describe('sync timing', () => {
    it('waits for timestamp persistence before publishing success', async () => {
      let completeWrite: () => void = () => undefined
      let signalWriteStarted: () => void = () => undefined
      const writePending = new Promise<void>(resolve => {
        completeWrite = resolve
      })
      const writeStarted = new Promise<void>(resolve => {
        signalWriteStarted = resolve
      })
      jest
        .mocked(networkUtils.setLastSyncTimestamp)
        .mockImplementationOnce(() => {
          signalWriteStarted()
          return writePending
        })
      const listener = jest.fn()
      syncManager.subscribeSyncStatus(listener)
      const sync = syncManager.performSync(userId)
      await writeStarted
      try {
        expect(listener).not.toHaveBeenCalled()
      } finally {
        completeWrite()
      }
      const result = await sync
      expect(result.success).toBe(true)
      expect(listener).toHaveBeenCalledWith(result)
    })

    it('persists completion time for the syncing account before notifying subscribers', async () => {
      const startedAt = Date.now()
      const completedAt = startedAt + 60_000
      jest.useFakeTimers({ now: startedAt })
      try {
        jest
          .mocked(reviewEventRepository.getPendingSyncEvents)
          .mockImplementationOnce(async () => {
            expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
            jest.setSystemTime(completedAt)
            return []
          })
        const listener = jest.fn(
          () => jest.mocked(networkUtils.setLastSyncTimestamp).mock.calls.length
        )
        syncManager.subscribeSyncStatus(listener)
        const result = await syncManager.performSync(userId)
        expect(result.success).toBe(true)
        expect(result.timestamp).toBe(new Date(completedAt).toISOString())
        expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledTimes(1)
        expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledWith(
          userId,
          result.timestamp
        )
        expect(listener).toHaveBeenCalledWith(result)
        expect(listener).toHaveReturnedWith(1)
      } finally {
        jest.useRealTimers()
      }
    })

    it('keeps the previous success time on offline, auth, protocol and late-stage failures', async () => {
      const first = await syncManager.performSync(userId)
      expect(first.success).toBe(true)
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledTimes(1)

      jest.mocked(networkUtils.isNetworkAvailable).mockResolvedValueOnce(false)
      expect((await syncManager.performSync(userId)).success).toBe(false)
      jest
        .mocked(supabase.auth.getSession)
        .mockResolvedValueOnce({ data: { session: null }, error: null })
      jest
        .mocked(supabase.auth.refreshSession)
        .mockRejectedValueOnce(new Error('Session expired'))
      expect((await syncManager.performSync(userId)).success).toBe(false)
      jest.mocked(supabase.rpc).mockResolvedValueOnce({
        data: 1,
        error: null,
        count: null,
        status: 200,
        statusText: 'OK',
      })
      expect((await syncManager.performSync(userId)).success).toBe(false)
      jest
        .mocked(reviewEventRepository.getPendingSyncEvents)
        .mockRejectedValueOnce(new Error('Late sync failure'))
      expect((await syncManager.performSync(userId)).success).toBe(false)
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledTimes(1)
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledWith(
        userId,
        first.timestamp
      )
    })

    it('does not turn an acknowledged sync into failure when timestamp storage rejects', async () => {
      jest
        .mocked(networkUtils.setLastSyncTimestamp)
        .mockRejectedValueOnce(new Error('Storage unavailable'))
      const listener = jest.fn()
      syncManager.subscribeSyncStatus(listener)
      const result = await syncManager.performSync(userId)
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledTimes(1)
      expect(result.success).toBe(true)
      expect(listener).toHaveBeenCalledWith(result)
      jest.mocked(supabase.auth.getSession).mockResolvedValueOnce({
        data: { session: { ...createSession(3600), user: { id: 'user-2' } } },
        error: null,
      } as never)
      jest.mocked(supabase.auth.getUser).mockResolvedValue({
        data: { user: { id: 'user-2' } },
        error: null,
      } as Awaited<ReturnType<typeof supabase.auth.getUser>>)
      expect((await syncManager.performSync('user-2')).success).toBe(true)
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenLastCalledWith(
        'user-2',
        expect.any(String)
      )
    })

    it('should include timestamp in sync result', async () => {
      const mockTimestamp = '2025-10-20T00:00:00Z'
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)
      ;(networkUtils.getLastSyncTimestamp as jest.Mock).mockResolvedValue(
        mockTimestamp
      )

      const result = await syncManager.performSync(userId)

      // Verify that every sync result includes a timestamp
      expect(result).toHaveProperty('timestamp')
      expect(result.timestamp).toMatch(/^(\d{4})-(\d{2})-(\d{2})T/) // ISO date format
    })

    it('should return result with timestamp property', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      const result = await syncManager.performSync(userId)

      // Key test: sync result should have timestamp and success properties
      expect(result).toHaveProperty('timestamp')
      expect(result).toHaveProperty('success')
      expect(result.error).toBeUndefined()
    })
  })

  describe('offline-first behavior', () => {
    it('should return success false when no network', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(false)

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
    })

    it('should maintain sync state independently', async () => {
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)

      const manager1 = new SyncManager()
      const manager2 = new SyncManager()

      await manager1.performSync(userId)
      const result2 = await manager2.performSync(userId)

      // Different instances should have independent sync state
      expect(result2.error).not.toBe('Sync already in progress')
    })

    it('should skip pending collections during pull', async () => {
      const pendingCollection = {
        collection_id: 'col-pending',
        user_id: userId,
        name: 'Local Rename',
        description: null,
        is_shared: false,
        shared_with: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        sync_status: 'pending' as const,
      }

      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValue(true)
      ;(
        collectionRepository.getPendingSyncCollections as jest.Mock
      ).mockResolvedValue([pendingCollection])
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({
                data: [
                  {
                    collection_id: 'col-pending',
                    user_id: userId,
                    name: 'Remote Old Name',
                    description: null,
                    is_shared: false,
                    shared_with: null,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                  {
                    collection_id: 'col-remote',
                    user_id: userId,
                    name: 'Remote New',
                    description: null,
                    is_shared: false,
                    shared_with: null,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString(),
                  },
                ],
                error: null,
              }),
            }),
            upsert: createUpsertMock(),
            delete: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }
        }

        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
            delete: jest.fn().mockReturnValue({
              in: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
          delete: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }
      })

      await syncManager.performSync(userId)

      expect(collectionRepository.saveCollections).toHaveBeenCalledWith([
        expect.objectContaining({
          collection_id: 'col-remote',
          name: 'Remote New',
        }),
      ])
    })

    it('should remove a synced collection that was deleted remotely', async () => {
      const localCollection = {
        collection_id: 'col-deleted-remotely',
        user_id: userId,
        name: 'Deleted elsewhere',
        description: null,
        is_shared: false,
        shared_with: null,
        share_token: null,
        shared_at: null,
        created_at: DEFAULT_TIMESTAMP,
        updated_at: DEFAULT_TIMESTAMP,
        sync_status: 'synced',
      }
      ;(
        collectionRepository.getCollectionsByUserId as jest.Mock
      ).mockResolvedValue([localCollection])

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(reconcileMissingCollection).toHaveBeenCalledWith(
        userId,
        localCollection.collection_id,
        expect.any(Object),
        expect.any(Function)
      )
      expect(wordRepository.deleteWordsByCollection).not.toHaveBeenCalled()
    })
  })

  describe('collection snapshot authentication', () => {
    it.each(['signed-out', 'server-revoked', 'owner-aba'] as const)(
      'preserves local collections and words after %s during an empty remote read',
      async transition => {
        const local = {
          ...createMockCollection({ user_id: userId }),
          sync_status: 'synced' as const,
          last_sync_attempt_at: null,
          synced_at: null,
        }
        jest
          .mocked(collectionRepository.getCollectionsByUserId)
          .mockResolvedValue([local])
        const listeners: Parameters<
          typeof supabase.auth.onAuthStateChange
        >[0][] = []
        jest
          .mocked(supabase.auth.onAuthStateChange)
          .mockImplementation(callback => {
            listeners.push(callback)
            return {
              data: {
                subscription: {
                  id: 'collection-owner-test',
                  callback,
                  unsubscribe: jest.fn(),
                },
              },
            }
          })
        const query = {
          eq: jest.fn(async () => {
            if (transition === 'server-revoked') {
              jest.mocked(supabase.auth.getUser).mockResolvedValue({
                data: { user: null },
                error: new Error('Session not found'),
              } as Awaited<ReturnType<typeof supabase.auth.getUser>>)
            } else {
              listeners.forEach(listener => listener('SIGNED_OUT', null))
              if (transition === 'owner-aba')
                listeners.forEach(listener =>
                  listener('SIGNED_IN', {
                    ...createSession(3600),
                    expires_in: 3600,
                    token_type: 'bearer',
                    user: {
                      id: userId,
                      app_metadata: {},
                      user_metadata: {},
                      aud: 'authenticated',
                      created_at: DEFAULT_TIMESTAMP,
                    },
                  })
                )
            }
            return { data: [], error: null, count: 0 }
          }),
        }
        mockSupabaseFrom(table => {
          if (table === 'collections')
            return {
              select: jest.fn().mockReturnValue(query),
              upsert: createUpsertMock(),
            }
          if (table === 'words')
            return {
              select: jest.fn().mockReturnValue(createWordsPullQuery()),
              upsert: createUpsertMock(),
            }
          if (table === 'user_progress') return createProgressTable()
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
          }
        })

        const result = await syncManager.performSync(userId)

        expect(result.success).toBe(false)
        expect(wordRepository.deleteWordsByCollection).not.toHaveBeenCalled()
        expect(collectionRepository.deleteCollection).not.toHaveBeenCalled()
        expect(wordRepository.deleteOrphanWords).not.toHaveBeenCalled()
        expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
      }
    )

    it('still reconciles an authoritative empty snapshot for the unchanged authenticated owner', async () => {
      const local = {
        ...createMockCollection({ user_id: userId }),
        sync_status: 'synced' as const,
        last_sync_attempt_at: null,
        synced_at: null,
      }
      jest
        .mocked(collectionRepository.getCollectionsByUserId)
        .mockResolvedValue([local])
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(true)
      expect(reconcileMissingCollection).toHaveBeenCalledWith(
        userId,
        local.collection_id,
        expect.any(Object),
        expect.any(Function)
      )
      expect(wordRepository.deleteWordsByCollection).not.toHaveBeenCalled()
    })
  })

  describe('word delta cursor', () => {
    const cursorUpdatedAt = '2026-07-25T10:00:00.000Z'
    const nextUpdatedAt = '2026-07-25T11:00:00.000Z'

    const mockWordPullPages = (
      pages: ReturnType<typeof createPendingWord>[][]
    ) => {
      const range = jest.fn().mockResolvedValue({ data: [], error: null })
      pages.forEach(page => {
        range.mockResolvedValueOnce({ data: page, error: null })
      })
      const query = createWordsPullQuery(range)

      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(query),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
          delete: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }
      })

      return query
    }

    const mockWordPull = (words: ReturnType<typeof createPendingWord>[]) =>
      mockWordPullPages([words])

    it('should pull a word created before the cursor but updated after it', async () => {
      const updatedWordId = 'word-updated'
      const cursor = {
        updatedAt: cursorUpdatedAt,
        id: 'word-cursor',
      }
      const remoteWord = createPendingWord({
        word_id: updatedWordId,
        created_at: '2026-07-24T10:00:00.000Z',
        updated_at: nextUpdatedAt,
        sync_status: 'synced',
        usage_notes: JSON.stringify({
          summary: 'Use woning in formal housing contexts.',
          contrasts: [],
        }),
      })
      const query = mockWordPull([remoteWord])

      ;(networkUtils.getSyncCursor as jest.Mock).mockResolvedValue(cursor)

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(query.gte).toHaveBeenCalledWith('updated_at', cursor.updatedAt)
      expect(wordRepository.saveWords).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            word_id: updatedWordId,
            created_at: '2026-07-24T10:00:00.000Z',
            updated_at: nextUpdatedAt,
            usage_notes: {
              summary: 'Use woning in formal housing contexts.',
              contrasts: [],
            },
          }),
        ],
        { preserveUnsynced: true, completePersonalRead: true }
      )
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(userId, 'words', {
        updatedAt: nextUpdatedAt,
        id: updatedWordId,
      })
    })

    it('should use word id as the tiebreaker for equal timestamps', async () => {
      const updatedAt = cursorUpdatedAt
      const cursor = {
        updatedAt,
        id: 'word-b',
      }
      mockWordPull([
        createPendingWord({
          word_id: 'word-c',
          updated_at: updatedAt,
          sync_status: 'synced',
        }),
        createPendingWord({
          word_id: 'word-a',
          updated_at: updatedAt,
          sync_status: 'synced',
        }),
        createPendingWord({
          word_id: 'word-b',
          updated_at: updatedAt,
          sync_status: 'synced',
        }),
      ])
      ;(networkUtils.getSyncCursor as jest.Mock).mockResolvedValue(cursor)

      await syncManager.performSync(userId)

      expect(wordRepository.saveWords).toHaveBeenCalledWith(
        [expect.objectContaining({ word_id: 'word-c' })],
        { preserveUnsynced: true, completePersonalRead: true }
      )
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(userId, 'words', {
        updatedAt,
        id: 'word-c',
      })
    })

    it('should not advance the cursor when local apply fails', async () => {
      const cursor = {
        updatedAt: cursorUpdatedAt,
        id: 'word-cursor',
      }

      mockWordPull([
        createPendingWord({
          word_id: 'word-apply-failure',
          updated_at: nextUpdatedAt,
          sync_status: 'synced',
        }),
      ])
      ;(networkUtils.getSyncCursor as jest.Mock).mockResolvedValue(cursor)
      ;(wordRepository.saveWords as jest.Mock).mockRejectedValueOnce(
        new Error('SQLite apply failed')
      )

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toBe('SQLite apply failed')
      expect(networkUtils.setSyncCursor).not.toHaveBeenCalled()
    })

    it('should pull every ordered page before advancing the cursor', async () => {
      const words = Array.from({ length: 501 }, (_, index) =>
        createPendingWord({
          word_id: `word-${index.toString().padStart(3, '0')}`,
          updated_at: nextUpdatedAt,
          sync_status: 'synced',
        })
      )
      const query = mockWordPullPages([words.slice(0, 500), words.slice(500)])

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(query.order).toHaveBeenCalledWith('updated_at', {
        ascending: true,
      })
      expect(query.order).toHaveBeenCalledWith('word_id', { ascending: true })
      expect(query.range).toHaveBeenNthCalledWith(1, 0, 499)
      expect(query.range).toHaveBeenNthCalledWith(2, 500, 999)
      expect(wordRepository.saveWords).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ word_id: 'word-000' }),
          expect.objectContaining({ word_id: 'word-500' }),
        ]),
        { preserveUnsynced: true, completePersonalRead: true }
      )
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(userId, 'words', {
        updatedAt: nextUpdatedAt,
        id: 'word-500',
      })
    })

    it('hydrates only active cards when a fresh dictionary pull includes tombstones', async () => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      const active = createPendingWord({
        word_id: 'active-dictionary-card',
        updated_at: nextUpdatedAt,
        deleted_at: null,
        sync_status: 'synced',
      })
      const tombstone = createPendingWord({
        word_id: 'deleted-dictionary-card',
        updated_at: nextUpdatedAt,
        deleted_at: nextUpdatedAt,
        sync_status: 'synced',
      })
      mockWordPull([active, tombstone])
      jest
        .mocked(dictionaryContentSync.pullRequired)
        .mockImplementation(async (_owner, ids = []) => {
          if (ids.includes(tombstone.word_id))
            throw new Error('dictionary refresh owner mismatch')
          return ids.length
        })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(dictionaryContentSync.pullRequired).toHaveBeenCalledWith(userId, [
        active.word_id,
      ])
      expect(wordRepository.saveRemoteWordTombstones).toHaveBeenCalledWith([
        expect.objectContaining({
          word_id: tombstone.word_id,
          deleted_at: nextUpdatedAt,
        }),
      ])
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(userId, 'words', {
        updatedAt: nextUpdatedAt,
        id: tombstone.word_id,
      })
    })

    it('should apply a remote tombstone before advancing the cursor', async () => {
      const deletedAt = '2026-07-25T11:30:00.000Z'
      const remoteTombstone = createPendingWord({
        word_id: 'word-deleted-remotely',
        updated_at: deletedAt,
        deleted_at: deletedAt,
        sync_status: 'synced',
      })
      mockWordPull([remoteTombstone])

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(wordRepository.saveRemoteWordTombstones).toHaveBeenCalledWith([
        expect.objectContaining({
          word_id: remoteTombstone.word_id,
          deleted_at: deletedAt,
        }),
      ])
      expect(wordRepository.saveWords).toHaveBeenCalledWith([], {
        preserveUnsynced: true,
        completePersonalRead: true,
      })
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(userId, 'words', {
        updatedAt: deletedAt,
        id: remoteTombstone.word_id,
      })
    })
  })

  describe('progress delta cursor', () => {
    const cursorUpdatedAt = '2026-07-25T13:00:00.000Z'
    const nextUpdatedAt = '2026-07-25T14:00:00.000Z'
    const cursorProgressId = 'progress-b'
    const progressAfterCursorId = 'progress-c'

    const createRemoteProgress = (overrides: Record<string, unknown> = {}) => ({
      progress_id: 'progress-remote',
      user_id: userId,
      word_id: REMOTE_WORD_ID,
      status: 'learning',
      reviewed_count: 2,
      last_reviewed_at: nextUpdatedAt,
      created_at: DEFAULT_TIMESTAMP,
      updated_at: nextUpdatedAt,
      deleted_at: null,
      ...overrides,
    })

    const mockProgressPullPages = (
      pages: ReturnType<typeof createRemoteProgress>[][]
    ) => {
      const range = jest.fn().mockResolvedValue({ data: [], error: null })
      pages.forEach(page => {
        range.mockResolvedValueOnce({ data: page, error: null })
      })
      const query = createProgressPullQuery(range)

      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable(query)
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({
              data: [],
              error: null,
              count: 0,
            }),
          }),
          upsert: createUpsertMock(),
          delete: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }
      })

      return query
    }

    it('should pull progress updated after its per-user cursor', async () => {
      const cursor = {
        updatedAt: cursorUpdatedAt,
        id: 'progress-cursor',
      }
      const remoteProgress = createRemoteProgress()
      const query = mockProgressPullPages([[remoteProgress]])
      ;(networkUtils.getSyncCursor as jest.Mock).mockImplementation(
        (_requestedUserId: string, table: string) =>
          table === 'user_progress' ? cursor : null
      )

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(result.progressSynced).toBe(1)
      expect(query.gte).toHaveBeenCalledWith('updated_at', cursor.updatedAt)
      expect(progressRepository.saveProgress).toHaveBeenCalledWith(
        [
          expect.objectContaining({
            progress_id: remoteProgress.progress_id,
            reviewed_count: remoteProgress.reviewed_count,
            updated_at: nextUpdatedAt,
          }),
        ],
        { preserveUnsynced: true }
      )
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(
        userId,
        'user_progress',
        {
          updatedAt: nextUpdatedAt,
          id: remoteProgress.progress_id,
        }
      )
    })

    it('should use progress id as the equal-timestamp tiebreaker', async () => {
      const cursor = {
        updatedAt: cursorUpdatedAt,
        id: cursorProgressId,
      }
      mockProgressPullPages([
        [
          createRemoteProgress({
            progress_id: progressAfterCursorId,
            updated_at: cursorUpdatedAt,
          }),
          createRemoteProgress({
            progress_id: 'progress-a',
            updated_at: cursorUpdatedAt,
          }),
          createRemoteProgress({
            progress_id: cursorProgressId,
            updated_at: cursorUpdatedAt,
          }),
        ],
      ])
      ;(networkUtils.getSyncCursor as jest.Mock).mockImplementation(
        (_requestedUserId: string, table: string) =>
          table === 'user_progress' ? cursor : null
      )

      await syncManager.performSync(userId)

      expect(progressRepository.saveProgress).toHaveBeenCalledWith(
        [expect.objectContaining({ progress_id: progressAfterCursorId })],
        { preserveUnsynced: true }
      )
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(
        userId,
        'user_progress',
        {
          updatedAt: cursorUpdatedAt,
          id: progressAfterCursorId,
        }
      )
    })

    it('should pull every ordered progress page before advancing', async () => {
      const progressRecords = Array.from({ length: 501 }, (_, index) =>
        createRemoteProgress({
          progress_id: `progress-${index.toString().padStart(3, '0')}`,
        })
      )
      const query = mockProgressPullPages([
        progressRecords.slice(0, 500),
        progressRecords.slice(500),
      ])

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(result.progressSynced).toBe(501)
      expect(query.order).toHaveBeenCalledWith('updated_at', {
        ascending: true,
      })
      expect(query.order).toHaveBeenCalledWith('progress_id', {
        ascending: true,
      })
      expect(query.range).toHaveBeenNthCalledWith(1, 0, 499)
      expect(query.range).toHaveBeenNthCalledWith(2, 500, 999)
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(
        userId,
        'user_progress',
        {
          updatedAt: nextUpdatedAt,
          id: 'progress-500',
        }
      )
    })

    it('should apply a remote progress tombstone before advancing', async () => {
      const deletedAt = '2026-07-25T15:00:00.000Z'
      const remoteTombstone = createRemoteProgress({
        progress_id: 'progress-deleted-remotely',
        updated_at: deletedAt,
        deleted_at: deletedAt,
      })
      mockProgressPullPages([[remoteTombstone]])

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(
        progressRepository.saveRemoteProgressTombstones
      ).toHaveBeenCalledWith([
        expect.objectContaining({
          progress_id: remoteTombstone.progress_id,
          deleted_at: deletedAt,
        }),
      ])
      expect(progressRepository.saveProgress).toHaveBeenCalledWith([], {
        preserveUnsynced: true,
      })
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(
        userId,
        'user_progress',
        {
          updatedAt: deletedAt,
          id: remoteTombstone.progress_id,
        }
      )
    })

    it('should not advance the progress cursor when local apply fails', async () => {
      mockProgressPullPages([[createRemoteProgress()]])
      ;(progressRepository.saveProgress as jest.Mock).mockRejectedValueOnce(
        new Error('SQLite progress apply failed')
      )

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toBe('SQLite progress apply failed')
      expect(networkUtils.setSyncCursor).not.toHaveBeenCalled()
    })
  })

  describe('review event synchronization', () => {
    const createdAt = '2026-08-29T10:00:00.000Z'
    const reviewDate = '2026-08-29'

    const createRemoteReviewEvent = (
      overrides: Record<string, unknown> = {}
    ) => ({
      event_id: 'event-remote',
      user_id: userId,
      word_id: REMOTE_WORD_ID,
      assessment: 'good',
      review_mode: 'recognition',
      answered_correctly: true,
      response_time_ms: 1200,
      previous_interval_days: 1,
      next_interval_days: 3,
      previous_easiness_factor: 2.5,
      next_easiness_factor: 2.6,
      reviewed_at: createdAt,
      created_at: createdAt,
      ...overrides,
    })

    const installReviewEventTable = (
      reviewEventTable: ReturnType<typeof createReviewEventTable>,
      wordsQuery = createWordsPullQuery()
    ) => {
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(wordsQuery),
            upsert: createUpsertMock(),
          }
        }
        if (tableName === 'user_progress') {
          return createProgressTable()
        }
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({
              data: [],
              error: null,
              count: 0,
            }),
          }),
          upsert: createUpsertMock(),
          delete: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
        }
      }, reviewEventTable)
    }

    it('uses event id as the equal-timestamp cursor tiebreaker', async () => {
      const range = jest.fn().mockResolvedValue({
        data: [
          createRemoteReviewEvent({ event_id: 'event-a' }),
          createRemoteReviewEvent({ event_id: 'event-b' }),
          createRemoteReviewEvent({ event_id: 'event-c' }),
        ],
        error: null,
      })
      const query = createWordsPullQuery(range)
      installReviewEventTable(createReviewEventTable(query))
      ;(networkUtils.getSyncCursor as jest.Mock).mockImplementation(
        (_requestedUserId: string, table: string) =>
          table === 'review_events'
            ? { updatedAt: createdAt, id: 'event-b' }
            : null
      )

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(query.gte).toHaveBeenCalledWith('created_at', createdAt)
      expect(reviewEventRepository.saveRemoteEvents).toHaveBeenCalledWith([
        expect.objectContaining({ event_id: 'event-c' }),
      ])
      expect(networkUtils.setSyncCursor).toHaveBeenCalledWith(
        userId,
        'review_events',
        { updatedAt: createdAt, id: 'event-c' }
      )
    })

    it('pulls every ordered event page before advancing the cursor', async () => {
      const events = Array.from({ length: 501 }, (_, index) =>
        createRemoteReviewEvent({
          event_id: `event-${index.toString().padStart(3, '0')}`,
        })
      )
      const range = jest
        .fn()
        .mockResolvedValueOnce({ data: events.slice(0, 500), error: null })
        .mockResolvedValueOnce({ data: events.slice(500), error: null })
        .mockResolvedValue({ data: [], error: null })
      const query = createWordsPullQuery(range)
      installReviewEventTable(createReviewEventTable(query))

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(query.order).toHaveBeenCalledWith('created_at', {
        ascending: true,
      })
      expect(query.order).toHaveBeenCalledWith('event_id', { ascending: true })
      expect(query.range).toHaveBeenNthCalledWith(1, 0, 499)
      expect(query.range).toHaveBeenNthCalledWith(2, 500, 999)
      expect(reviewEventRepository.saveRemoteEvents).toHaveBeenCalledWith(
        expect.arrayContaining([
          expect.objectContaining({ event_id: 'event-000' }),
          expect.objectContaining({ event_id: 'event-500' }),
        ])
      )
    })

    it('does not advance the event cursor when local apply fails', async () => {
      const query = createWordsPullQuery(
        jest.fn().mockResolvedValue({
          data: [createRemoteReviewEvent()],
          error: null,
        })
      )
      installReviewEventTable(createReviewEventTable(query))
      ;(
        reviewEventRepository.saveRemoteEvents as jest.Mock
      ).mockRejectedValueOnce(new Error('SQLite event apply failed'))

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toBe('SQLite event apply failed')
      expect(networkUtils.setSyncCursor).not.toHaveBeenCalled()
    })

    it('acknowledges a queued review while dictionary capability is unavailable', async () => {
      const previous = process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
      process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
      jest
        .mocked(dictionaryContentSync.isAvailable)
        .mockResolvedValueOnce(false)
      const eventId = 'event-without-dictionary'
      const event = {
        ...createRemoteReviewEvent({ event_id: eventId }),
        assessment: 'good' as const,
        review_mode: 'recognition' as const,
        local_sequence: 1,
        created_at: null,
        sync_status: 'pending' as const,
        last_sync_attempt_at: null,
        synced_at: null,
      }
      const upsert = createUpsertMock()
      installReviewEventTable(
        createReviewEventTable(createWordsPullQuery(), upsert)
      )
      jest
        .mocked(reviewEventRepository.getPendingSyncEvents)
        .mockResolvedValueOnce([event])
      try {
        const result = await syncManager.performSync(userId)
        expect(result).toMatchObject({
          success: false,
          error: DICTIONARY_PROTOCOL_UNAVAILABLE,
        })
        expect(upsert).toHaveBeenCalledWith(
          [expect.objectContaining({ event_id: eventId })],
          { onConflict: 'event_id' }
        )
        expect(
          reviewEventRepository.reconcilePushedEvents
        ).toHaveBeenCalledWith(userId, [
          { event_id: eventId, created_at: SERVER_TIMESTAMP },
        ])
        expect(dictionaryContentSync.push).not.toHaveBeenCalled()
        expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
      } finally {
        if (previous === undefined)
          delete process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
        else process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = previous
      }
    })

    it('refreshes acknowledged pending words behind the cursor with dictionary gates unavailable', async () => {
      const previous = process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
      process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
      const incoming = createPendingWord({ word_id: REMOTE_WORD_ID })
      const range = jest
        .fn()
        .mockResolvedValue({ data: [incoming], error: null })
      const query = createWordsPullQuery(range)
      installReviewEventTable(createReviewEventTable(), query)
      jest.mocked(networkUtils.getSyncCursor).mockResolvedValue({
        updatedAt: SERVER_TIMESTAMP,
        id: 'already-past-word',
      })
      jest
        .mocked(wordRepository.getAcknowledgedLearningWordIds)
        .mockResolvedValueOnce([REMOTE_WORD_ID])
      try {
        const result = await syncManager.performSync(userId)
        expect(result).toMatchObject({
          success: false,
          error: DICTIONARY_PROTOCOL_UNAVAILABLE,
        })
        expect(query.gte).toHaveBeenCalledTimes(1)
        expect(query.in).toHaveBeenCalledWith('word_id', [REMOTE_WORD_ID])
        expect(
          wordRepository.reconcileAcknowledgedLearning
        ).toHaveBeenCalledWith(userId, [
          expect.objectContaining({ word_id: REMOTE_WORD_ID }),
        ])
        expect(wordRepository.saveWords).toHaveBeenCalledWith(
          [expect.objectContaining({ word_id: REMOTE_WORD_ID })],
          { preserveUnsynced: true, completePersonalRead: true }
        )
        expect(networkUtils.setSyncCursor).not.toHaveBeenCalledWith(
          userId,
          'words',
          expect.anything()
        )
        expect(
          reviewEventRepository.reconcilePushedEvents
        ).not.toHaveBeenCalled()
        expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
      } finally {
        if (previous === undefined)
          delete process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
        else process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = previous
      }
    })

    it('reconciles an exact Teacher collision and retries the rest of the rolled back batch', async () => {
      const canonical = {
        interval_days: 4,
        repetition_count: 2,
        easiness_factor: 2.5,
        next_review_date: '2026-09-11',
        last_reviewed_at: createdAt,
      }
      const pending = ['stale', 'valid'].map((event_id, i) => ({
        ...createRemoteReviewEvent({ event_id, local_sequence: i + 1 }),
        created_at: null,
        sync_status: 'pending',
        last_sync_attempt_at: null,
        synced_at: null,
      }))
      const upsert = createUpsertMock({
        data: null,
        error: {
          code: 'PT409',
          message: 'Review already credited by Teacher',
          details: 'stale',
        },
      })
      const query = Object.assign(createWordsPullQuery(), {
        single: jest.fn().mockResolvedValue({ data: canonical, error: null }),
      })
      installReviewEventTable(
        createReviewEventTable(createWordsPullQuery(), upsert),
        query
      )
      ;(reviewEventRepository.getPendingSyncEvents as jest.Mock)
        .mockResolvedValueOnce(pending)
        .mockResolvedValueOnce(pending.slice(1))
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(true)
      expect(
        reviewEventRepository.reconcileTeacherConflict
      ).toHaveBeenCalledWith(pending[0], canonical)
      expect(upsert).toHaveBeenNthCalledWith(
        2,
        [expect.objectContaining({ event_id: 'valid' })],
        { onConflict: 'event_id' }
      )
    })

    it('retries an offline event with an idempotent upsert', async () => {
      const offlineEventId = 'event-offline'
      const pendingEvent = {
        ...createRemoteReviewEvent({ event_id: offlineEventId }),
        created_at: null,
        sync_status: 'pending',
        last_sync_attempt_at: null,
        synced_at: null,
      }
      const upsert = createUpsertMock()
      installReviewEventTable(
        createReviewEventTable(createWordsPullQuery(), upsert)
      )
      ;(
        reviewEventRepository.getPendingSyncEvents as jest.Mock
      ).mockResolvedValue([pendingEvent])
      ;(networkUtils.isNetworkAvailable as jest.Mock).mockResolvedValueOnce(
        false
      )

      const offlineResult = await syncManager.performSync(userId)
      const onlineResult = await syncManager.performSync(userId)
      const retryResult = await syncManager.performSync(userId)

      expect(offlineResult.success).toBe(false)
      expect(onlineResult.success).toBe(true)
      expect(retryResult.success).toBe(true)
      expect(upsert).toHaveBeenCalledTimes(2)
      expect(upsert).toHaveBeenNthCalledWith(
        1,
        [expect.objectContaining({ event_id: offlineEventId })],
        { onConflict: 'event_id' }
      )
      expect(reviewEventRepository.reconcilePushedEvents).toHaveBeenCalledWith(
        userId,
        [{ event_id: offlineEventId, created_at: SERVER_TIMESTAMP }]
      )
    })

    it('sends reviews and explicit resets in durable local order', async () => {
      const reset = {
        operation_id: 'reset-1',
        sequence: 2,
        word_id: REMOTE_WORD_ID,
        reset_at: createdAt,
        review_date: reviewDate,
      }
      const pending = [1, 3].map(sequence => ({
        ...createRemoteReviewEvent({
          event_id: `event-${sequence}`,
          local_sequence: sequence,
        }),
        created_at: null,
        sync_status: 'pending',
        last_sync_attempt_at: null,
        synced_at: null,
      }))
      const upsert = createUpsertMock()
      installReviewEventTable(
        createReviewEventTable(createWordsPullQuery(), upsert)
      )
      jest
        .mocked(learningResetRepository.getNext)
        .mockResolvedValueOnce(reset)
        .mockResolvedValueOnce(reset)
      ;(reviewEventRepository.getPendingSyncEvents as jest.Mock)
        .mockResolvedValueOnce(pending)
        .mockResolvedValueOnce([pending[1]])
        .mockResolvedValueOnce([pending[1]])
      jest
        .mocked(supabase.rpc)
        .mockResolvedValueOnce({
          data: 2,
          error: null,
          count: null,
          status: 200,
          statusText: 'OK',
        })
        .mockResolvedValueOnce({
          data: [{ word_id: reset.word_id }],
          error: null,
          count: null,
          status: 200,
          statusText: 'OK',
        })
      expect((await syncManager.performSync(userId)).success).toBe(true)
      expect(upsert.mock.calls.map(call => call[0][0].event_id)).toEqual([
        'event-1',
        'event-3',
      ])
      const rpcOrder = jest.mocked(supabase.rpc).mock.invocationCallOrder[1]
      expect(upsert.mock.invocationCallOrder[0]).toBeLessThan(rpcOrder)
      expect(upsert.mock.invocationCallOrder[1]).toBeGreaterThan(rpcOrder)
      expect(learningResetRepository.acknowledge).toHaveBeenCalledWith(
        userId,
        reset.operation_id
      )
    })

    it('orders review, correction, reset and next review without overtaking an edit', async () => {
      const correction = {
        correction_id: 'correction-2',
        event_id: 'event-1',
        word_id: REMOTE_WORD_ID,
        user_id: userId,
        expected_revision: 0,
        assessment: 'hard' as const,
        sequence: 2,
        status: 'pending' as const,
        error: null,
      }
      const reset = {
        operation_id: 'reset-3',
        sequence: 3,
        word_id: REMOTE_WORD_ID,
        reset_at: createdAt,
        review_date: reviewDate,
      }
      const pending = [1, 4].map(sequence => ({
        ...createRemoteReviewEvent({
          event_id: `event-${sequence}`,
          local_sequence: sequence,
        }),
        created_at: null,
        sync_status: 'pending',
        last_sync_attempt_at: null,
        synced_at: null,
      }))
      const upsert = createUpsertMock()
      const wordsRange = jest.fn().mockResolvedValue({ data: [], error: null })
      installReviewEventTable(
        createReviewEventTable(createWordsPullQuery(), upsert),
        createWordsPullQuery(wordsRange)
      )
      jest.mocked(reviewCorrectionSync.isAvailable).mockResolvedValue(true)
      jest
        .mocked(reviewCorrectionRepository.getNext)
        .mockResolvedValueOnce(correction)
        .mockResolvedValueOnce(correction)
      jest
        .mocked(learningResetRepository.getNext)
        .mockResolvedValueOnce(reset)
        .mockResolvedValueOnce(reset)
        .mockResolvedValueOnce(reset)
      ;(reviewEventRepository.getPendingSyncEvents as jest.Mock)
        .mockResolvedValueOnce(pending)
        .mockResolvedValueOnce([pending[1]])
        .mockResolvedValueOnce([pending[1]])
        .mockResolvedValueOnce([pending[1]])
      const ok = { error: null, count: null, status: 200, statusText: 'OK' }
      jest
        .mocked(supabase.rpc)
        .mockResolvedValueOnce({ ...ok, data: 2 })
        .mockResolvedValueOnce({ ...ok, data: [{ word_id: REMOTE_WORD_ID }] })
      expect((await syncManager.performSync(userId)).success).toBe(true)
      const editOrder = jest.mocked(reviewCorrectionSync.push).mock
        .invocationCallOrder[0]
      const resetOrder = jest.mocked(learningResetRepository.acknowledge).mock
        .invocationCallOrder[0]
      expect(upsert.mock.calls.map(call => call[0][0].event_id)).toEqual([
        'event-1',
        'event-4',
      ])
      expect(upsert.mock.invocationCallOrder[0]).toBeLessThan(editOrder)
      expect(editOrder).toBeLessThan(resetOrder)
      expect(resetOrder).toBeLessThan(upsert.mock.invocationCallOrder[1])
      expect(reviewCorrectionSync.push).toHaveBeenCalledWith(
        userId,
        correction,
        expect.any(Function)
      )
      expect(reviewCorrectionSync.pull).toHaveBeenCalledTimes(2)
      expect(wordsRange.mock.invocationCallOrder.at(-1)).toBeGreaterThan(
        jest.mocked(reviewCorrectionSync.pull).mock.invocationCallOrder[1]
      )
    })

    it.each([false, true])(
      'retains a blocked correction and does not send subsequent reviews (capability=%s)',
      async available => {
        const correction = {
          correction_id: 'blocked',
          event_id: 'original',
          word_id: REMOTE_WORD_ID,
          user_id: userId,
          expected_revision: 0,
          assessment: 'hard' as const,
          sequence: 1,
          status: 'pending' as const,
          error: null,
        }
        const upsert = createUpsertMock()
        installReviewEventTable(
          createReviewEventTable(createWordsPullQuery(), upsert)
        )
        jest
          .mocked(reviewCorrectionSync.isAvailable)
          .mockResolvedValue(available)
        jest
          .mocked(reviewCorrectionRepository.getNext)
          .mockResolvedValue(correction)
        jest
          .mocked(reviewCorrectionSync.push)
          .mockRejectedValueOnce(new Error('Correction conflict'))
        ;(
          reviewEventRepository.getPendingSyncEvents as jest.Mock
        ).mockResolvedValue([
          {
            ...createRemoteReviewEvent({
              event_id: 'later',
              local_sequence: 2,
            }),
            sync_status: 'pending',
          },
        ])
        expect((await syncManager.performSync(userId)).success).toBe(false)
        expect(upsert).not.toHaveBeenCalled()
        expect(
          reviewEventRepository.reconcilePushedEvents
        ).not.toHaveBeenCalled()
        expect(reviewCorrectionSync.push).toHaveBeenCalledTimes(
          available ? 1 : 0
        )
      }
    )

    it('retains a reset after a lost response and retries the same command', async () => {
      const reset = {
        operation_id: 'reset-retry',
        sequence: 1,
        word_id: REMOTE_WORD_ID,
        reset_at: createdAt,
        review_date: reviewDate,
      }
      installReviewEventTable(createReviewEventTable(createWordsPullQuery()))
      jest.mocked(learningResetRepository.getNext).mockResolvedValue(reset)
      jest
        .mocked(learningResetRepository.acknowledge)
        .mockImplementation(async () => {
          jest.mocked(learningResetRepository.getNext).mockResolvedValue(null)
        })
      const ok = { error: null, count: null, status: 200, statusText: 'OK' }
      jest
        .mocked(supabase.rpc)
        .mockResolvedValueOnce({ ...ok, data: 2 })
        .mockRejectedValueOnce(new Error('Connection lost'))
        .mockResolvedValueOnce({ ...ok, data: 2 })
        .mockResolvedValueOnce({ ...ok, data: [{ word_id: reset.word_id }] })
      expect((await syncManager.performSync(userId)).success).toBe(false)
      expect(learningResetRepository.acknowledge).not.toHaveBeenCalled()
      expect((await syncManager.performSync(userId)).success).toBe(true)
      const requests = jest
        .mocked(supabase.rpc)
        .mock.calls.filter(call => call[0] === 'reset_word_learning_progress')
      expect(requests).toHaveLength(2)
      expect(requests[0]).toEqual(requests[1])
      expect(learningResetRepository.acknowledge).toHaveBeenCalledTimes(1)
    })
  })

  describe('server timestamp reconciliation', () => {
    it('reconciles active progress with the server-issued timestamp', async () => {
      const pendingProgress = {
        progress_id: 'progress-pending',
        user_id: userId,
        word_id: 'word-1',
        status: 'learning',
        reviewed_count: 2,
        last_reviewed_at: null,
        created_at: DEFAULT_TIMESTAMP,
        updated_at: DEFAULT_TIMESTAMP,
        deleted_at: null,
        sync_status: 'pending',
        last_sync_attempt_at: null,
        synced_at: null,
      }
      const progressUpsert = createUpsertMock()

      ;(
        progressRepository.getPendingSyncProgress as jest.Mock
      ).mockResolvedValue([pendingProgress])
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
          }
        }
        if (tableName === 'user_progress') {
          return createProgressTable(
            createProgressPullQuery(),
            createUpdateMock('progress_id'),
            progressUpsert
          )
        }
        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({
              data: [],
              error: null,
              count: 0,
            }),
          }),
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)
      const pushedPayload = progressUpsert.mock.calls[0][0][0]

      expect(result.success).toBe(true)
      expect(pushedPayload).not.toHaveProperty('updated_at')
      expect(progressRepository.reconcilePushedProgress).toHaveBeenCalledWith(
        [
          {
            progress_id: pendingProgress.progress_id,
            updated_at: SERVER_TIMESTAMP,
            deleted_at: null,
          },
        ],
        new Map([[pendingProgress.progress_id, DEFAULT_TIMESTAMP]])
      )
      expect(progressRepository.markProgressSynced).not.toHaveBeenCalled()
    })

    it('reconciles pending collections with the server-issued timestamp', async () => {
      const pendingCollection = {
        collection_id: 'collection-pending',
        user_id: userId,
        name: 'Pending collection',
        description: null,
        is_shared: false,
        shared_with: null,
        share_token: null,
        shared_at: null,
        created_at: DEFAULT_TIMESTAMP,
        updated_at: DEFAULT_TIMESTAMP,
        sync_status: 'pending',
        last_sync_attempt_at: null,
        synced_at: null,
      }
      const collectionUpsert = createUpsertMock()

      ;(
        collectionRepository.getPendingSyncCollections as jest.Mock
      ).mockResolvedValue([pendingCollection])
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({
                data: [],
                error: null,
                count: 0,
              }),
            }),
            upsert: collectionUpsert,
          }
        }
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
          }
        }
        if (tableName === 'user_progress') {
          return createProgressTable()
        }
        return { upsert: createUpsertMock() }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(
        collectionRepository.reconcilePushedCollections
      ).toHaveBeenCalledWith(
        [
          {
            collection_id: pendingCollection.collection_id,
            updated_at: SERVER_TIMESTAMP,
          },
        ],
        new Map([[pendingCollection.collection_id, DEFAULT_TIMESTAMP]])
      )
      expect(collectionRepository.markCollectionsSynced).not.toHaveBeenCalled()
    })

    it('keeps a word pending when Supabase omits its acknowledgement', async () => {
      const pendingWord = createPendingWord({
        word_id: 'word-missing-acknowledgement',
      })
      const wordsUpsert = createUpsertMock({ data: [] })

      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
        pendingWord,
      ])
      ;(
        collectionRepository.getCollectionsByIds as jest.Mock
      ).mockResolvedValue([
        {
          collection_id: MAIN_COLLECTION_ID,
          user_id: userId,
          name: 'Main',
          is_shared: false,
          created_at: DEFAULT_TIMESTAMP,
        },
      ])
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({
                data: [],
                error: null,
                count: 0,
              }),
            }),
            upsert: createUpsertMock(),
          }
        }
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: wordsUpsert,
          }
        }
        if (tableName === 'user_progress') {
          return createProgressTable()
        }
        return { upsert: createUpsertMock() }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toContain(
        'Supabase returned an incomplete acknowledgement'
      )
      expect(wordRepository.reconcilePushedWords).not.toHaveBeenCalled()
      expect(wordRepository.markWordsSynced).not.toHaveBeenCalled()
      const payload = wordsUpsert.mock.calls[0][0][0]
      for (const key of [
        'interval_days',
        'repetition_count',
        'easiness_factor',
        'next_review_date',
        'last_reviewed_at',
      ]) {
        expect(payload).not.toHaveProperty(key)
      }
    })
  })

  describe('delete tombstone push', () => {
    const DELETED_AT = '2026-07-25T12:00:00.000Z'

    it('should push word tombstones before considering active words', async () => {
      const deletedWord = createPendingWord({
        word_id: 'word-deleted-locally',
        deleted_at: DELETED_AT,
        sync_status: 'deleted',
      })
      const wordTombstoneSelect = jest.fn().mockResolvedValue({
        data: [
          {
            word_id: deletedWord.word_id,
            updated_at: SERVER_TIMESTAMP,
            deleted_at: SERVER_TIMESTAMP,
          },
        ],
        error: null,
      })
      const wordTombstoneIn = jest.fn().mockReturnValue({
        select: wordTombstoneSelect,
      })
      const wordTombstoneEq = jest.fn().mockReturnValue({
        in: wordTombstoneIn,
      })
      const wordUpdate = jest.fn().mockReturnValue({
        setHeader: jest.fn().mockReturnThis(),
        eq: wordTombstoneEq,
      })

      ;(wordRepository.getDeletedWords as jest.Mock).mockResolvedValue([
        deletedWord,
      ])
      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([])
      ;(progressRepository.getDeletedProgress as jest.Mock).mockResolvedValue(
        []
      )
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            update: wordUpdate,
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(result.wordsSynced).toBe(1)
      expect(wordUpdate).toHaveBeenCalledWith({
        deleted_at: expect.any(String),
      })
      expect(wordTombstoneEq).toHaveBeenCalledWith('user_id', userId)
      expect(wordTombstoneIn).toHaveBeenCalledWith('word_id', [
        deletedWord.word_id,
      ])
      expect(wordRepository.reconcilePushedWords).toHaveBeenCalledWith(
        [
          {
            word_id: deletedWord.word_id,
            updated_at: SERVER_TIMESTAMP,
            deleted_at: SERVER_TIMESTAMP,
          },
        ],
        new Map([[deletedWord.word_id, DEFAULT_TIMESTAMP]])
      )
    })

    it('acknowledges a never-synced local tombstone when no remote row exists', async () => {
      const deletedWord = createPendingWord({
        word_id: 'word-deleted-before-first-sync',
        deleted_at: DELETED_AT,
        sync_status: 'deleted',
        synced_at: null,
      })
      const wordTombstoneSelect = jest.fn().mockResolvedValue({
        data: [],
        error: null,
      })
      const wordTombstoneIn = jest.fn().mockReturnValue({
        select: wordTombstoneSelect,
      })
      const wordTombstoneEq = jest.fn().mockReturnValue({
        in: wordTombstoneIn,
      })
      const wordUpdate = jest.fn().mockReturnValue({
        setHeader: jest.fn().mockReturnThis(),
        eq: wordTombstoneEq,
      })

      ;(wordRepository.getDeletedWords as jest.Mock).mockResolvedValue([
        deletedWord,
      ])
      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([])
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            update: wordUpdate,
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(result.wordsSynced).toBe(1)
      expect(wordRepository.reconcilePushedWords).toHaveBeenCalledWith(
        [],
        new Map([[deletedWord.word_id, DEFAULT_TIMESTAMP]])
      )
      expect(wordRepository.markWordTombstonesSynced).toHaveBeenCalledWith([
        deletedWord.word_id,
      ])
    })

    it('requires a remote acknowledgement for a previously synced tombstone', async () => {
      const deletedWord = createPendingWord({
        word_id: 'word-deleted-after-sync',
        deleted_at: DELETED_AT,
        sync_status: 'deleted',
        synced_at: DEFAULT_TIMESTAMP,
      })
      const wordTombstoneSelect = jest.fn().mockResolvedValue({
        data: [],
        error: null,
      })
      const wordTombstoneIn = jest.fn().mockReturnValue({
        select: wordTombstoneSelect,
      })
      const wordTombstoneEq = jest.fn().mockReturnValue({
        in: wordTombstoneIn,
      })
      const wordUpdate = jest.fn().mockReturnValue({
        setHeader: jest.fn().mockReturnThis(),
        eq: wordTombstoneEq,
      })

      ;(wordRepository.getDeletedWords as jest.Mock).mockResolvedValue([
        deletedWord,
      ])
      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([])
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            update: wordUpdate,
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(false)
      expect(result.error).toContain(
        'Supabase returned an incomplete acknowledgement'
      )
      expect(wordRepository.reconcilePushedWords).not.toHaveBeenCalled()
      expect(wordRepository.markWordTombstonesSynced).not.toHaveBeenCalled()
    })

    it('should push progress tombstones through the prepared remote contract', async () => {
      const progressTombstoneSelect = jest.fn().mockResolvedValue({
        data: [
          {
            progress_id: 'progress-deleted-locally',
            updated_at: SERVER_TIMESTAMP,
            deleted_at: SERVER_TIMESTAMP,
          },
        ],
        error: null,
      })
      const progressTombstoneIn = jest.fn().mockReturnValue({
        select: progressTombstoneSelect,
      })
      const progressTombstoneEq = jest.fn().mockReturnValue({
        in: progressTombstoneIn,
      })
      const progressUpdate = jest.fn().mockReturnValue({
        eq: progressTombstoneEq,
      })
      const deletedProgress = {
        progress_id: 'progress-deleted-locally',
        user_id: userId,
        word_id: 'word-1',
        status: 'learning',
        reviewed_count: 1,
        last_reviewed_at: null,
        created_at: DEFAULT_TIMESTAMP,
        updated_at: DEFAULT_TIMESTAMP,
        deleted_at: DEFAULT_TIMESTAMP,
        sync_status: 'deleted',
      }

      ;(wordRepository.getDeletedWords as jest.Mock).mockResolvedValue([])
      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([])
      ;(progressRepository.getDeletedProgress as jest.Mock).mockResolvedValue([
        deletedProgress,
      ])
      ;(
        progressRepository.getPendingSyncProgress as jest.Mock
      ).mockResolvedValue([])
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable(createProgressPullQuery(), progressUpdate)
        }

        return {
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockResolvedValue({ data: [], error: null }),
          }),
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(result.progressSynced).toBe(1)
      expect(progressUpdate).toHaveBeenCalledWith({
        deleted_at: expect.any(String),
      })
      expect(progressTombstoneEq).toHaveBeenCalledWith('user_id', userId)
      expect(progressTombstoneIn).toHaveBeenCalledWith('progress_id', [
        deletedProgress.progress_id,
      ])
      expect(progressRepository.reconcilePushedProgress).toHaveBeenCalledWith(
        [
          {
            progress_id: deletedProgress.progress_id,
            updated_at: SERVER_TIMESTAMP,
            deleted_at: SERVER_TIMESTAMP,
          },
        ],
        new Map([[deletedProgress.progress_id, DEFAULT_TIMESTAMP]])
      )
    })
  })

  describe('semantic duplicate handling', () => {
    it('should truncate local duplicate payload in Sentry warning', async () => {
      const pendingWords = Array.from({ length: 25 }, (_, index) =>
        createPendingWord({
          word_id: `local-dup-${index}`,
          dutch_lemma: 'huis',
        })
      )

      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue(
        pendingWords
      )
      ;(
        collectionRepository.getCollectionsByIds as jest.Mock
      ).mockResolvedValue([
        {
          collection_id: MAIN_COLLECTION_ID,
          user_id: userId,
          name: 'Main',
          is_shared: false,
          created_at: DEFAULT_TIMESTAMP,
        },
      ])
      ;(wordService.checkWordExists as jest.Mock).mockResolvedValue(null)

      const wordsUpsert = createUpsertMock()
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: wordsUpsert,
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        'Local semantic duplicates skipped before sync upsert',
        expect.objectContaining({
          extra: expect.objectContaining({
            duplicateCount: 24,
            duplicateSampleSize: 20,
            duplicateTruncatedCount: 4,
            words: expect.arrayContaining([
              expect.objectContaining({ word_id: 'local-dup-1' }),
            ]),
          }),
        })
      )
    })

    it('should log remote duplicates as breadcrumb without creating warning issue for normal batches', async () => {
      const duplicateWords = Array.from({ length: 25 }, (_, index) =>
        createPendingWord({
          word_id: `remote-dup-${index}`,
          dutch_lemma: `woord-${index}`,
        })
      )

      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue(
        duplicateWords
      )
      ;(
        collectionRepository.getCollectionsByIds as jest.Mock
      ).mockResolvedValue([
        {
          collection_id: MAIN_COLLECTION_ID,
          user_id: userId,
          name: 'Main',
          is_shared: false,
          created_at: DEFAULT_TIMESTAMP,
        },
      ])
      ;(wordService.checkWordExists as jest.Mock).mockResolvedValue({
        word_id: 'server-dup',
      })
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(Sentry.addBreadcrumb).toHaveBeenCalledWith(
        expect.objectContaining({
          category: 'sync.duplicates',
          message: 'Skipped 25 remote semantic duplicates during sync',
          data: expect.objectContaining({
            duplicateCount: 25,
            duplicateSampleSize: 20,
            duplicateTruncatedCount: 5,
            words: expect.arrayContaining([
              expect.objectContaining({ word_id: 'remote-dup-0' }),
            ]),
          }),
        })
      )
      expect(Sentry.captureMessage).not.toHaveBeenCalledWith(
        expect.stringContaining('Duplicate words prevented during sync'),
        expect.anything()
      )
    })

    it('should create warning issue when remote duplicate batch is unusually large', async () => {
      const duplicateWords = Array.from({ length: 101 }, (_, index) =>
        createPendingWord({
          word_id: `remote-large-dup-${index}`,
          dutch_lemma: `woord-large-${index}`,
        })
      )

      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue(
        duplicateWords
      )
      ;(
        collectionRepository.getCollectionsByIds as jest.Mock
      ).mockResolvedValue([
        {
          collection_id: MAIN_COLLECTION_ID,
          user_id: userId,
          name: 'Main',
          is_shared: false,
          created_at: DEFAULT_TIMESTAMP,
        },
      ])
      ;(wordService.checkWordExists as jest.Mock).mockResolvedValue({
        word_id: 'server-dup',
      })
      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(Sentry.captureMessage).toHaveBeenCalledWith(
        'Large batch of remote semantic duplicates skipped during sync',
        expect.objectContaining({
          tags: expect.objectContaining({
            sync_error_type: 'duplicate_conflict_remote_large_batch',
          }),
          extra: expect.objectContaining({
            duplicateCount: 101,
            duplicateSampleSize: 20,
            duplicateTruncatedCount: 81,
          }),
          fingerprint: ['sync-duplicate-conflict', 'remote-large-batch'],
        })
      )
    })

    it.each([false, true])(
      'handles remote duplicates without false acknowledgements (dictionary enabled: %s)',
      async dictionaryEnabled => {
        jest
          .mocked(dictionaryContentSync.isAvailable)
          .mockResolvedValue(dictionaryEnabled)
        const uniqueWordId = 'word-unique'
        const duplicateWord = createPendingWord({
          word_id: 'word-duplicate',
          dutch_lemma: 'huis',
        })
        const uniqueWord = createPendingWord({
          word_id: uniqueWordId,
          dutch_lemma: 'fiets',
        })

        ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
          duplicateWord,
          uniqueWord,
        ])
        ;(
          collectionRepository.getCollectionsByIds as jest.Mock
        ).mockResolvedValue([
          {
            collection_id: MAIN_COLLECTION_ID,
            user_id: userId,
            name: 'Main',
            is_shared: false,
            created_at: DEFAULT_TIMESTAMP,
          },
        ])
        ;(wordService.checkWordExists as jest.Mock)
          .mockResolvedValueOnce({ word_id: 'server-duplicate' })
          .mockResolvedValueOnce(null)

        const wordsUpsert = createUpsertMock()
        mockSupabaseFrom((tableName: string) => {
          if (tableName === 'collections') {
            return {
              select: jest.fn().mockReturnValue({
                eq: jest.fn().mockResolvedValue({ data: [], error: null }),
              }),
              upsert: createUpsertMock(),
            }
          }

          if (tableName === 'words') {
            return {
              select: jest.fn().mockReturnValue(createWordsPullQuery()),
              upsert: wordsUpsert,
            }
          }

          if (tableName === 'user_progress') {
            return createProgressTable()
          }

          return {
            upsert: createUpsertMock(),
          }
        })

        const result = await syncManager.performSync(userId)

        if (dictionaryEnabled) {
          expect(result.success).toBe(false)
          expect(result.error).toContain('Personal word identity conflict')
          expect(wordRepository.markWordsSynced).not.toHaveBeenCalled()
          expect(dictionaryContentSync.push).not.toHaveBeenCalled()
          expect(wordsUpsert).not.toHaveBeenCalled()
          return
        }
        expect(result.success).toBe(true)
        expect(result.wordsSynced).toBe(2)
        expect(wordsUpsert).toHaveBeenCalledTimes(1)
        expect(wordRepository.markWordsSynced).toHaveBeenCalledWith([
          {
            word_id: 'word-duplicate',
            updated_at: DEFAULT_TIMESTAMP,
          },
        ])
        expect(wordRepository.reconcilePushedWords).toHaveBeenCalledWith(
          [
            {
              word_id: uniqueWordId,
              updated_at: SERVER_TIMESTAMP,
              deleted_at: null,
            },
          ],
          new Map([[uniqueWordId, DEFAULT_TIMESTAMP]])
        )
      }
    )

    it('should reconcile 23505 semantic conflicts via per-word fallback', async () => {
      const firstWord = createPendingWord({
        word_id: 'word-1',
        dutch_lemma: 'huis',
      })
      const secondWord = createPendingWord({
        word_id: 'word-2',
        dutch_lemma: 'fiets',
      })
      const duplicateError = {
        code: '23505',
        message:
          'duplicate key value violates unique constraint "idx_words_semantic_unique"',
        details:
          "Key (user_id, dutch_lemma, coalesce(part_of_speech, 'unknown'::text), coalesce(article, ''::text)) already exists.",
      }

      ;(wordRepository.getPendingSyncWords as jest.Mock).mockResolvedValue([
        firstWord,
        secondWord,
      ])
      ;(
        collectionRepository.getCollectionsByIds as jest.Mock
      ).mockResolvedValue([
        {
          collection_id: MAIN_COLLECTION_ID,
          user_id: userId,
          name: 'Main',
          is_shared: false,
          created_at: DEFAULT_TIMESTAMP,
        },
      ])
      ;(wordService.checkWordExists as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ word_id: 'server-duplicate' })
        .mockResolvedValueOnce(null)

      const wordsUpsert = createUpsertMock({ error: duplicateError }, {})

      mockSupabaseFrom((tableName: string) => {
        if (tableName === 'collections') {
          return {
            select: jest.fn().mockReturnValue({
              eq: jest.fn().mockResolvedValue({ data: [], error: null }),
            }),
            upsert: createUpsertMock(),
          }
        }

        if (tableName === 'words') {
          return {
            select: jest.fn().mockReturnValue(createWordsPullQuery()),
            upsert: wordsUpsert,
          }
        }

        if (tableName === 'user_progress') {
          return createProgressTable()
        }

        return {
          upsert: createUpsertMock(),
        }
      })

      const result = await syncManager.performSync(userId)

      expect(result.success).toBe(true)
      expect(result.wordsSynced).toBe(2)
      expect(wordsUpsert).toHaveBeenCalledTimes(2)
      expect(wordRepository.markWordsSynced).toHaveBeenCalledWith([
        {
          word_id: 'word-1',
          updated_at: DEFAULT_TIMESTAMP,
        },
      ])
      expect(wordRepository.reconcilePushedWords).toHaveBeenCalledWith(
        [
          {
            word_id: 'word-2',
            updated_at: SERVER_TIMESTAMP,
            deleted_at: null,
          },
        ],
        new Map([
          ['word-1', DEFAULT_TIMESTAMP],
          ['word-2', DEFAULT_TIMESTAMP],
        ])
      )
    })
  })
  describe('dictionary hydration recovery after a v1 acknowledgement', () => {
    const pendingCommands = new PendingLegacyDictionaryCommandsError()

    beforeEach(() => {
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      jest.mocked(dictionaryContentSync.push).mockResolvedValue(1)
      jest
        .mocked(dictionaryContentSync.pullRequired)
        .mockRejectedValueOnce(pendingCommands)
    })

    it('completes the skipped read and change refresh before reporting success', async () => {
      expect((await syncManager.performSync(userId)).success).toBe(true)
      expect(dictionaryContentSync.push).toHaveBeenCalledTimes(1)
      expect(dictionaryContentSync.pullRequired).toHaveBeenCalledTimes(2)
      expect(dictionaryContentSync.refreshChanges).toHaveBeenCalledTimes(1)
      expect(
        jest.mocked(dictionaryContentSync.refreshChanges).mock
          .invocationCallOrder[0]
      ).toBeGreaterThan(
        jest.mocked(dictionaryContentSync.pullRequired).mock
          .invocationCallOrder[1]
      )
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledTimes(1)
    })

    it('retains the pending-command failure when no command was acknowledged', async () => {
      jest.mocked(dictionaryContentSync.push).mockResolvedValue(0)
      expect(await syncManager.performSync(userId)).toMatchObject({
        success: false,
        error: pendingCommands.message,
      })
      expect(dictionaryContentSync.pullRequired).toHaveBeenCalledTimes(1)
      expect(dictionaryContentSync.refreshChanges).not.toHaveBeenCalled()
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
    })

    it('keeps a genuine conflict actionable', async () => {
      const conflict = new DictionaryContentConflictError(
        'Pending command conflict'
      )
      jest.mocked(dictionaryContentSync.push).mockRejectedValue(conflict)
      expect(await syncManager.performSync(userId)).toMatchObject({
        success: false,
        dictionaryConflict: true,
        error: conflict.message,
      })
      expect(dictionaryContentSync.pullRequired).toHaveBeenCalledTimes(1)
      expect(dictionaryContentSync.refreshChanges).not.toHaveBeenCalled()
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
    })

    it('retains an unrelated initial read failure even after acknowledgement', async () => {
      const failure = new Error('Initial dictionary read failed')
      jest
        .mocked(dictionaryContentSync.pullRequired)
        .mockReset()
        .mockRejectedValueOnce(failure)
      expect(await syncManager.performSync(userId)).toMatchObject({
        success: false,
        error: failure.message,
      })
      expect(dictionaryContentSync.push).toHaveBeenCalledTimes(1)
      expect(dictionaryContentSync.pullRequired).toHaveBeenCalledTimes(1)
      expect(dictionaryContentSync.refreshChanges).not.toHaveBeenCalled()
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
    })

    it.each(['pullRequired', 'refreshChanges'] as const)(
      'retains a failed %s during recovery and continues learning sync',
      async stage => {
        const failure = new Error('Dictionary recovery read failed')
        jest.mocked(dictionaryContentSync[stage]).mockRejectedValue(failure)
        expect(await syncManager.performSync(userId)).toMatchObject({
          success: false,
          error: failure.message,
        })
        expect(dictionaryContentSync.push).toHaveBeenCalledTimes(1)
        expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
        expect(reviewEventRepository.getPendingSyncEvents).toHaveBeenCalledWith(
          userId,
          500
        )
      }
    )
  })

  describe('dictionary hydration recovery after word upload', () => {
    const STILL_MISSING = 'still missing'
    const REFRESH_FAILURE = 'refresh failure'
    const COMMAND_CONFLICT = 'command conflict'
    const UPLOAD_FAILURE = 'upload failure'
    let previousFlag: string | undefined
    beforeEach(() => {
      previousFlag = process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
      process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
      jest.mocked(dictionaryContentSync.isAvailable).mockResolvedValue(true)
      jest
        .mocked(dictionaryContentSync.pullRequired)
        .mockRejectedValueOnce(new IncompleteDictionaryBatchError())
        .mockResolvedValue(1)
      jest
        .spyOn(
          syncManager as unknown as {
            pushWordsToSupabase: (owner: string) => Promise<number>
          },
          'pushWordsToSupabase'
        )
        .mockResolvedValue(1)
    })
    afterEach(() => {
      if (previousFlag === undefined)
        delete process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
      else process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = previousFlag
    })

    it('completes skipped change refresh before reporting recovered hydration', async () => {
      const result = await syncManager.performSync(userId)
      expect(result.success).toBe(true)
      expect(dictionaryContentSync.pullRequired).toHaveBeenCalledTimes(2)
      expect(dictionaryContentSync.refreshChanges).toHaveBeenCalledTimes(1)
      expect(
        jest.mocked(dictionaryContentSync.refreshChanges).mock
          .invocationCallOrder[0]
      ).toBeGreaterThan(
        jest.mocked(dictionaryContentSync.pullRequired).mock
          .invocationCallOrder[1]
      )
      expect(networkUtils.setLastSyncTimestamp).toHaveBeenCalledWith(
        userId,
        expect.any(String)
      )
    })

    it.each([
      STILL_MISSING,
      REFRESH_FAILURE,
      COMMAND_CONFLICT,
      'no upload',
      UPLOAD_FAILURE,
      'auth failure',
    ])(
      'retains %s while preserving learning delivery when possible',
      async scenario => {
        const failure =
          scenario === COMMAND_CONFLICT
            ? new DictionaryContentConflictError('Unresolved command conflict')
            : new Error(scenario)
        if (scenario === STILL_MISSING) {
          jest
            .mocked(dictionaryContentSync.pullRequired)
            .mockReset()
            .mockRejectedValue(new IncompleteDictionaryBatchError())
        }
        if (scenario === REFRESH_FAILURE)
          jest
            .mocked(dictionaryContentSync.refreshChanges)
            .mockRejectedValue(failure)
        if (scenario === COMMAND_CONFLICT)
          jest.mocked(dictionaryContentSync.push).mockRejectedValue(failure)
        const upload = jest.mocked(
          (
            syncManager as unknown as {
              pushWordsToSupabase: (owner: string) => Promise<number>
            }
          ).pushWordsToSupabase
        )
        if (scenario === 'no upload') upload.mockResolvedValue(0)
        if (scenario === UPLOAD_FAILURE) upload.mockRejectedValue(failure)
        if (scenario === 'auth failure') {
          jest
            .mocked(dictionaryContentSync.pullRequired)
            .mockReset()
            .mockRejectedValueOnce(failure)
            .mockResolvedValue(1)
        }
        const result = await syncManager.performSync(userId)
        expect(result.success).toBe(false)
        expect(result.error).toBe(
          [STILL_MISSING, 'no upload'].includes(scenario)
            ? new IncompleteDictionaryBatchError().message
            : failure.message
        )
        expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
        if (scenario !== UPLOAD_FAILURE)
          expect(
            reviewEventRepository.getPendingSyncEvents
          ).toHaveBeenCalledWith(userId, 500)
        if (scenario === COMMAND_CONFLICT)
          expect(result.dictionaryConflict).toBe(true)
      }
    )
    it('preserves a command conflict when the recovery read also fails', async () => {
      const conflict = new DictionaryContentConflictError(
        'Pending command conflict'
      )
      jest.mocked(dictionaryContentSync.push).mockRejectedValue(conflict)
      jest
        .mocked(dictionaryContentSync.pullRequired)
        .mockRejectedValue(new IncompleteDictionaryBatchError())
      const result = await syncManager.performSync(userId)
      expect(result).toMatchObject({
        success: false,
        dictionaryConflict: true,
        error: conflict.message,
      })
      expect(networkUtils.setLastSyncTimestamp).not.toHaveBeenCalled()
    })

    it('does not repeat a completed change refresh for an ordinary successful upload', async () => {
      jest
        .mocked(dictionaryContentSync.pullRequired)
        .mockReset()
        .mockResolvedValue(1)
      expect((await syncManager.performSync(userId)).success).toBe(true)
      expect(dictionaryContentSync.refreshChanges).toHaveBeenCalledTimes(1)
    })
  })
  describe('D14 light early delivery audit', () => {
    const FIRST_AUDIT_EVENT = 'audit-event-1'
    type PendingEvent = Awaited<
      ReturnType<typeof reviewEventRepository.getPendingSyncEvents>
    >[number]
    type Reset = Awaited<ReturnType<typeof learningResetRepository.getNext>>
    type Correction = Awaited<
      ReturnType<typeof reviewCorrectionRepository.getNext>
    >
    type EarlyManager = {
      pushReviewEventsToSupabase: (
        owner: string,
        corrections: boolean,
        early: boolean,
        assertOwner: () => void
      ) => Promise<number>
      fetchExistingPersonalIds: (
        owner: string,
        ids: readonly string[]
      ) => Promise<Set<string>>
    }
    const event = (sequence: number, word = REMOTE_WORD_ID): PendingEvent => ({
      event_id: `audit-event-${sequence}`,
      user_id: userId,
      word_id: word,
      assessment: 'good',
      review_mode: 'recognition',
      answered_correctly: true,
      response_time_ms: 300,
      previous_interval_days: 1,
      next_interval_days: 3,
      previous_easiness_factor: 2.5,
      next_easiness_factor: 2.5,
      reviewed_at: DEFAULT_TIMESTAMP,
      created_at: null,
      sync_status: 'pending',
      last_sync_attempt_at: null,
      synced_at: null,
      local_sequence: sequence,
    })
    const setup = (
      events: PendingEvent[],
      initialReset: Reset,
      initialCorrection: Correction
    ) => {
      jest.mocked(reviewCorrectionSync.push).mockReset()
      jest.mocked(reviewCorrectionRepository.getNext).mockReset()
      jest.mocked(learningResetRepository.getNext).mockReset()
      jest.mocked(reviewEventRepository.getPendingSyncEvents).mockReset()
      jest.mocked(supabase.rpc).mockReset()
      const manager = syncManager as unknown as EarlyManager
      let pending = [...events]
      let reset = initialReset
      let correction = initialCorrection
      const order: string[] = []
      let failReviewAck = false
      const serverEvents = new Set<string>()
      jest
        .spyOn(manager, 'fetchExistingPersonalIds')
        .mockImplementation(
          async (_owner, ids) =>
            new Set(ids.filter(id => id === REMOTE_WORD_ID))
        )
      jest
        .mocked(reviewEventRepository.getPendingSyncEvents)
        .mockImplementation(async () => [...pending])
      jest
        .mocked(learningResetRepository.getNext)
        .mockImplementation(async () => reset)
      jest
        .mocked(reviewCorrectionRepository.getNext)
        .mockImplementation(async () => correction)
      jest.mocked(reviewCorrectionSync.push).mockImplementation(async () => {
        order.push('correction')
        correction = null
      })
      jest
        .mocked(learningResetRepository.acknowledge)
        .mockImplementation(async () => {
          order.push('reset')
          reset = null
        })
      jest.mocked(supabase.rpc).mockResolvedValue({
        data: [{ word_id: REMOTE_WORD_ID }],
        error: null,
        count: null,
        status: 200,
        statusText: 'OK',
      })
      const select = jest.fn()
      const upsert = jest.fn((rows: { event_id: string }[]) => {
        for (const row of rows) {
          serverEvents.add(row.event_id)
          order.push(row.event_id)
        }
        select.mockResolvedValue(
          failReviewAck
            ? { data: null, error: { message: 'audit response lost' } }
            : {
                data: rows.map(row => ({
                  event_id: row.event_id,
                  created_at: SERVER_TIMESTAMP,
                })),
                error: null,
              }
        )
        return { select }
      })
      jest
        .mocked(supabase.from)
        .mockReturnValue({ upsert } as unknown as ReturnType<
          typeof supabase.from
        >)
      jest
        .mocked(reviewEventRepository.reconcilePushedEvents)
        .mockImplementation(async (_owner, ack) => {
          const ids = new Set(ack.map(row => row.event_id))
          pending = pending.filter(row => !ids.has(row.event_id))
        })
      return {
        manager,
        order,
        serverEvents,
        remaining: () => pending,
        fail: (value: boolean) => {
          failReviewAck = value
        },
      }
    }
    it('sends review/correction/reset/review before dictionary work and stops at the missing creation', async () => {
      const reset: Reset = {
        sequence: 3,
        operation_id: 'audit-reset',
        word_id: REMOTE_WORD_ID,
        reset_at: DEFAULT_TIMESTAMP,
        review_date: DEFAULT_REVIEW_DATE,
      }
      const correction: Correction = {
        sequence: 2,
        correction_id: 'audit-correction',
        event_id: FIRST_AUDIT_EVENT,
        word_id: REMOTE_WORD_ID,
        user_id: userId,
        expected_revision: 0,
        assessment: 'hard',
        status: 'pending',
        error: null,
      }
      const state = setup(
        [event(1), event(4), event(5, 'not-created'), event(6)],
        reset,
        correction
      )
      expect(
        await state.manager.pushReviewEventsToSupabase(
          userId,
          true,
          true,
          () => {}
        )
      ).toBe(4)
      expect(state.order).toEqual([
        FIRST_AUDIT_EVENT,
        'correction',
        'reset',
        'audit-event-4',
      ])
      expect(state.remaining().map(row => row.event_id)).toEqual([
        'audit-event-5',
        'audit-event-6',
      ])
      expect(dictionaryContentSync.isAvailable).not.toHaveBeenCalled()
      expect(dictionaryContentSync.pullRequired).not.toHaveBeenCalled()
    })
    it('does not skip an absent reset target to send a later ready review', async () => {
      const state = setup(
        [event(2)],
        {
          sequence: 1,
          operation_id: 'reset-missing',
          word_id: 'not-created',
          reset_at: DEFAULT_TIMESTAMP,
          review_date: DEFAULT_REVIEW_DATE,
        },
        null
      )
      expect(
        await state.manager.pushReviewEventsToSupabase(
          userId,
          true,
          true,
          () => {}
        )
      ).toBe(0)
      expect(state.order).toEqual([])
      expect(state.remaining()).toHaveLength(1)
    })
    it('retains the event on a lost response and retries the same immutable identity', async () => {
      const state = setup([event(1)], null, null)
      state.fail(true)
      await expect(
        state.manager.pushReviewEventsToSupabase(userId, true, true, () => {})
      ).rejects.toThrow('audit response lost')
      expect(state.remaining()).toHaveLength(1)
      state.fail(false)
      expect(
        await state.manager.pushReviewEventsToSupabase(
          userId,
          true,
          true,
          () => {}
        )
      ).toBe(1)
      expect(state.remaining()).toHaveLength(0)
      expect([...state.serverEvents]).toEqual([FIRST_AUDIT_EVENT])
      expect(state.order).toEqual([FIRST_AUDIT_EVENT, FIRST_AUDIT_EVENT])
    })
    it('keeps the local event pending if the owner guard fails after dispatch', async () => {
      const state = setup([event(1)], null, null)
      await expect(
        state.manager.pushReviewEventsToSupabase(userId, true, true, () => {
          if (state.serverEvents.size) throw new Error('audit owner changed')
        })
      ).rejects.toThrow('audit owner changed')
      expect(state.remaining()).toHaveLength(1)
      expect(reviewEventRepository.reconcilePushedEvents).not.toHaveBeenCalled()
    })
    it('reports an early review receipt when the published bootstrap cannot resolve its head', async () => {
      const state = setup([event(1)], null, null)
      process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
      process.env.EXPO_PUBLIC_DICTIONARY_FOLLOWING_ENABLED = 'true'
      process.env.EXPO_PUBLIC_DICTIONARY_LIGHT_WORDS_ENABLED = 'true'
      jest.mocked(supabase.rpc).mockResolvedValue({
        data: 2,
        error: null,
        count: null,
        status: 200,
        statusText: 'OK',
      })
      const manager = syncManager as unknown as {
        pullWordsFromSupabase: (...args: unknown[]) => Promise<unknown>
        pullCollectionsFromSupabase: (...args: unknown[]) => Promise<unknown>
      }
      const collections = jest
        .spyOn(manager, 'pullCollectionsFromSupabase')
        .mockResolvedValue([])
      const pull = jest
        .spyOn(manager, 'pullWordsFromSupabase')
        .mockImplementation(async () => {
          expect(state.remaining()).toHaveLength(0)
          throw new Error('missing-dictionary-head')
        })
      try {
        const result = await syncManager.performSync(userId)
        expect(result).toMatchObject({
          success: false,
          error: 'missing-dictionary-head',
          learningSynced: 1,
        })
        expect(pull).toHaveBeenCalledTimes(1)
        expect(
          reviewEventRepository.reconcilePushedEvents
        ).toHaveBeenCalledTimes(1)
      } finally {
        pull.mockRestore()
        collections.mockRestore()
        delete process.env.EXPO_PUBLIC_DICTIONARY_LIGHT_WORDS_ENABLED
      }
    })

    it('reports a confirmed early review when the following reset fails', async () => {
      const state = setup(
        [event(1)],
        {
          sequence: 2,
          operation_id: 'reset-fails',
          word_id: REMOTE_WORD_ID,
          reset_at: DEFAULT_TIMESTAMP,
          review_date: DEFAULT_REVIEW_DATE,
        },
        null
      )
      process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
      process.env.EXPO_PUBLIC_DICTIONARY_FOLLOWING_ENABLED = 'true'
      process.env.EXPO_PUBLIC_DICTIONARY_LIGHT_WORDS_ENABLED = 'true'
      jest.mocked(supabase.rpc).mockImplementation(
        (name: string) =>
          Promise.resolve({
            data: name === 'learning_sync_protocol' ? 2 : null,
            error:
              name === 'learning_sync_protocol'
                ? null
                : { message: 'audit reset unavailable' },
            count: null,
            status: 200,
            statusText: 'OK',
          }) as unknown as ReturnType<typeof supabase.rpc>
      )
      try {
        const result = await syncManager.performSync(userId)
        expect(result.success).toBe(false)
        expect(result.error).toContain('audit reset unavailable')
        expect(state.remaining()).toHaveLength(0)
        expect(
          reviewEventRepository.reconcilePushedEvents
        ).toHaveBeenCalledTimes(1)
        expect(result.learningSynced).toBe(1)
        expect(learningResetRepository.acknowledge).not.toHaveBeenCalled()
      } finally {
        delete process.env.EXPO_PUBLIC_DICTIONARY_LIGHT_WORDS_ENABLED
      }
    })
  })
})
