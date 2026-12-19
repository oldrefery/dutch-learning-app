import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  createMockCollection,
  createMockWord,
} from '@/__tests__/helpers/factories'
import { isDictionaryFollowingImportsEnabled } from '@/constants/dictionaryContent'
import { collectionRepository } from '@/db/collectionRepository'
import { wordRepository } from '@/db/wordRepository'
import { useApplicationStore } from '@/stores/useApplicationStore'
import type { ApplicationState } from '@/types/ApplicationStoreTypes'
import type { Word } from '@/types/database'
import { officialContentCatalogService } from '../officialContentCatalogService'
import { importStarterPackCopies } from '../starterPackLegacyImport'
import {
  flushFirstLesson,
  readStarterPractice,
  runStarterPractice,
} from '../starterPractice'
import {
  importStarterPracticeFollowing,
  selectMappedStarterPack,
} from '../starterPracticeFollowingImport'
import { prepareFirstLesson } from '../firstLesson'
import { syncManager } from '../syncManager'
import { learningOperationQueue } from '../learningOperationQueue'

jest.mock('@/constants/dictionaryContent', () => ({
  isDictionaryFollowingImportsEnabled: jest.fn(),
}))
jest.mock('@/db/collectionRepository', () => ({
  collectionRepository: { getCollectionById: jest.fn() },
}))
jest.mock('@/db/wordRepository', () => ({
  wordRepository: { getWordsByUserId: jest.fn() },
}))
jest.mock('@/stores/useApplicationStore', () => ({
  useApplicationStore: { getState: jest.fn() },
}))
jest.mock('../starterPackLegacyImport', () => ({
  importStarterPackCopies: jest.fn(),
}))
jest.mock('../starterPracticeFollowingImport', () => ({
  importStarterPracticeFollowing: jest.fn(),
  selectMappedStarterPack: jest.fn(),
}))
jest.mock('../officialContentCatalogService', () => ({
  officialContentCatalogService: { getPack: jest.fn() },
}))
jest.mock('../firstLesson', () => ({
  prepareFirstLesson: jest.fn(),
  canUseFirstLesson: () => true,
}))
jest.mock('../syncManager', () => ({
  syncManager: { performSync: jest.fn() },
}))

const userId = 'starter-owner'
const reviewedAt = '2026-12-01T10:00:00Z'
const collection = createMockCollection({ user_id: userId })
let words: Word[]
let state: Pick<
  ApplicationState,
  | 'currentUserId'
  | 'userAccessLevel'
  | 'words'
  | 'collections'
  | 'fetchWords'
  | 'fetchCollections'
  | 'createNewCollection'
>
const storeWord = (id: string) =>
  createMockWord({
    user_id: userId,
    collection_id: collection.collection_id,
    word_id: id,
  })

beforeEach(() => {
  jest.resetAllMocks()
  jest.mocked(isDictionaryFollowingImportsEnabled).mockReturnValue(false)
  jest
    .mocked(selectMappedStarterPack)
    .mockImplementation(async manifest => manifest)
  words = []
  state = {
    currentUserId: userId,
    userAccessLevel: 'read_only',
    words: [],
    collections: [collection],
    fetchCollections: jest.fn(),
    fetchWords: async () => {
      state.words = [...words]
    },
    createNewCollection: jest.fn(),
  }
  const saved = new Map<string, string>()
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async key => saved.get(key) ?? null)
  jest.mocked(AsyncStorage.setItem).mockImplementation(async (key, value) => {
    saved.set(key, value)
  })
  jest
    .mocked(useApplicationStore.getState)
    .mockImplementation(() => state as ApplicationState)
  jest.mocked(wordRepository.getWordsByUserId).mockImplementation(async () =>
    words.map(word => ({
      ...word,
      sync_status: 'pending',
      deleted_at: null,
      last_sync_attempt_at: null,
      synced_at: null,
    }))
  )
  jest.mocked(collectionRepository.getCollectionById).mockResolvedValue({
    ...collection,
    sync_status: 'synced',
    last_sync_attempt_at: null,
    synced_at: null,
  })
  jest
    .mocked(importStarterPackCopies)
    .mockImplementation(async ({ entryIds, wordIds }) => {
      words.push(...entryIds.map(id => storeWord(wordIds![id])))
      return true
    })
})

test('resumes a saved local import and adds the rest of A1 without resetting the three cards', async () => {
  const firstRun = runStarterPractice(userId, true)
  await expect(runStarterPractice(userId, true)).rejects.toThrow(
    'already loading'
  )
  const first = await firstRun
  expect(words).toHaveLength(3)
  expect(first.collectionId).toBe(collection.collection_id)
  expect(first.trialWordIds).toEqual(words.map(word => word.word_id))
  const [firstCard] = words
  firstCard.last_reviewed_at = reviewedAt
  firstCard.repetition_count = 1
  await expect(runStarterPractice(userId, false)).rejects.toThrow(
    'Finish reviewing'
  )
  await expect(runStarterPractice(userId, true)).resolves.toEqual(first)
  expect(importStarterPackCopies).toHaveBeenCalledTimes(1)

  words.forEach(word => {
    word.last_reviewed_at = reviewedAt
  })
  const full = await runStarterPractice(userId, false)
  expect(full.complete).toBe(true)
  expect(words).toHaveLength(60)
  expect(new Set(words.map(word => word.word_id)).size).toBe(60)
  expect(words.every(word => word.collection_id === first.collectionId)).toBe(
    true
  )
  expect(firstCard.repetition_count).toBe(1)
  await runStarterPractice(userId, false)
  expect(importStarterPackCopies).toHaveBeenCalledTimes(2)
})

test('reuses the following transfer and destination after a lost response', async () => {
  jest.mocked(isDictionaryFollowingImportsEnabled).mockReturnValue(true)
  jest
    .mocked(importStarterPracticeFollowing)
    .mockRejectedValueOnce(new Error('Lost response'))
    .mockImplementationOnce(async () => {
      words = ['house', 'book', 'table'].map(storeWord)
      return words.map(word => word.word_id)
    })
  await expect(runStarterPractice(userId, true)).rejects.toThrow(
    'Lost response'
  )
  const draft = await readStarterPractice(userId)
  const result = await runStarterPractice(userId, true)
  expect(importStarterPracticeFollowing).toHaveBeenNthCalledWith(
    2,
    expect.objectContaining({
      sessionId: draft?.trialSessionId,
      indexes: [0, 1, 2],
      collectionId: collection.collection_id,
      loadCards: true,
    })
  )
  expect(result.trialWordIds).toEqual(['house', 'book', 'table'])
  expect(importStarterPackCopies).not.toHaveBeenCalled()
  expect(syncManager.performSync).not.toHaveBeenCalled()
})

test('continues a hosted 122-word pack in resumable transfer batches', async () => {
  jest.mocked(isDictionaryFollowingImportsEnabled).mockReturnValue(true)
  jest.mocked(selectMappedStarterPack).mockImplementationOnce(async bundled => {
    const manifest = {
      ...bundled,
      pack_id: 'hosted-a1',
      version: '1.0.0',
      entries: Array.from({ length: 122 }, (_, index) => ({
        ...bundled.entries[0],
        entry_id: `hosted-a1-${index}`,
        dutch_lemma: `woord-${index}`,
      })),
    }
    jest.mocked(officialContentCatalogService.getPack).mockResolvedValue({
      manifest,
      source: 'cache',
    })
    return manifest
  })
  const pending = new Map<number, Word>()
  jest.mocked(importStarterPracticeFollowing).mockImplementation(async data => {
    for (const index of data.indexes) {
      const card = storeWord(`word-${index}`)
      pending.set(index, card)
      if (data.loadCards) words.push(card)
    }
    return data.indexes.map(index => `word-${index}`)
  })
  jest.mocked(syncManager.performSync).mockImplementation(async () => {
    words = [...pending.values()]
    return {
      success: true,
      wordsSynced: 119,
      progressSynced: 0,
      timestamp: reviewedAt,
    }
  })
  const trial = await runStarterPractice(userId, true)
  expect(trial.packId).toBe('hosted-a1')
  expect(trial.trialEntryIds).toEqual([
    'hosted-a1-0',
    'hosted-a1-1',
    'hosted-a1-2',
  ])
  words.forEach(word => {
    word.last_reviewed_at = reviewedAt
  })
  const completed = await runStarterPractice(userId, false)
  const calls = jest.mocked(importStarterPracticeFollowing).mock.calls
  expect(calls.map(([call]) => call.indexes.length)).toEqual([3, 100, 19])
  expect(calls.slice(1).map(([call]) => call.sessionId)).toEqual(
    trial.remainingSessionIds
  )
  expect(officialContentCatalogService.getPack).toHaveBeenCalledWith(
    'hosted-a1',
    '1.0.0'
  )
  expect(completed.complete).toBe(true)
  expect(words).toHaveLength(122)
  expect(words[0].last_reviewed_at).toBe(reviewedAt)
})

const receipt = {
  collectionId: collection.collection_id,
  packId: 'dutch-a1-01',
  version: '1.0.0',
  entryIds: ['kat', 'bos', 'klok'],
  wordIds: ['id-a', 'id-b', 'id-c'],
}
test('first lesson persists the receipt before syncing and retries without importing twice', async () => {
  jest.mocked(prepareFirstLesson).mockResolvedValue(receipt)
  jest.mocked(syncManager.performSync).mockResolvedValue({
    success: true,
    wordsSynced: 3,
    progressSynced: 0,
    timestamp: reviewedAt,
  })
  await expect(runStarterPractice(userId, true, true)).rejects.toThrow(
    'not synced'
  )
  expect((await readStarterPractice(userId))?.trialWordIds).toEqual(
    receipt.wordIds
  )
  words = receipt.wordIds.map(storeWord)
  expect((await runStarterPractice(userId, true, true)).trialWordIds).toEqual(
    receipt.wordIds
  )
  expect(prepareFirstLesson).toHaveBeenCalledTimes(1)
  expect(state.fetchCollections).toHaveBeenCalledTimes(2)
  await expect(runStarterPractice(userId, false)).rejects.toThrow('Finish')
})
test('waits for a slow sign-in sync and pulls the three new cards on the first tap', async () => {
  jest.useFakeTimers()
  let release!: () => void
  const pending = new Promise<void>(resolve => {
    release = resolve
  })
  const signIn = learningOperationQueue.run(() => pending)
  try {
    jest.mocked(prepareFirstLesson).mockResolvedValue(receipt)
    const sync = jest.mocked(syncManager.performSync)
    const empty = { wordsSynced: 0, progressSynced: 0, timestamp: reviewedAt }
    sync
      .mockResolvedValueOnce({
        ...empty,
        success: false,
        error: 'Sync already in progress',
      })
      .mockImplementationOnce(async () => {
        words = receipt.wordIds.map(storeWord)
        return { ...empty, success: true, wordsSynced: 3 }
      })
    const firstTap = runStarterPractice(userId, true, true)
    await jest.advanceTimersByTimeAsync(12000)
    expect(sync).toHaveBeenCalledTimes(1)
    expect(state.fetchCollections).not.toHaveBeenCalled()
    release()
    await expect(firstTap).resolves.toMatchObject({
      trialWordIds: receipt.wordIds,
    })
    expect(prepareFirstLesson).toHaveBeenCalledTimes(1)
    expect(sync).toHaveBeenCalledTimes(2)
  } finally {
    release()
    await signIn
    jest.useRealTimers()
  }
})

test('a late first lesson response cannot enter the next account', async () => {
  jest.mocked(prepareFirstLesson).mockImplementation(async () => {
    state.currentUserId = 'other'
    return receipt
  })
  await expect(runStarterPractice(userId, true, true)).rejects.toThrow(
    'account changed'
  )
  expect(await readStarterPractice(userId)).toBeNull()
  expect(syncManager.performSync).not.toHaveBeenCalled()
})

test('flushes only matching first-lesson assessments and keeps network failures nonblocking', async () => {
  const sync = jest.mocked(syncManager.performSync)
  await flushFirstLesson(userId, receipt.wordIds)
  expect(sync).not.toHaveBeenCalled()
  jest.mocked(prepareFirstLesson).mockResolvedValue(receipt)
  words = receipt.wordIds.map(storeWord)
  sync.mockResolvedValue({
    success: true,
    wordsSynced: 3,
    progressSynced: 0,
    timestamp: reviewedAt,
  })
  await runStarterPractice(userId, true, true)
  sync.mockClear()
  await flushFirstLesson(userId, ['other', 'id-b', 'id-c'])
  expect(sync).not.toHaveBeenCalled()
  sync.mockRejectedValueOnce(new Error('offline'))
  await flushFirstLesson(userId, receipt.wordIds)
  expect(sync).toHaveBeenCalledTimes(1)
  state.currentUserId = 'other'
  await flushFirstLesson(userId, receipt.wordIds)
  expect(sync).toHaveBeenCalledTimes(1)
})
