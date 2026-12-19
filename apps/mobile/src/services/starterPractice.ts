import AsyncStorage from '@react-native-async-storage/async-storage'
import { randomUUID } from 'expo-crypto'
import { FOLLOWING_TRANSFER_SELECTION_LIMIT } from '@woordenaar/domain'
import type { OfficialContentManifest } from '@woordenaar/content/manifest'
import { isDictionaryFollowingImportsEnabled } from '@/constants/dictionaryContent'
import { collectionRepository } from '@/db/collectionRepository'
import { wordRepository } from '@/db/wordRepository'
import { useApplicationStore } from '@/stores/useApplicationStore'
import type { StarterPackManifest } from '@/types/StarterPackTypes'
import type { Word } from '@/types/database'
import { toLocalDateKey } from '@/utils/dateUtils'
import { importStarterPackCopies } from './starterPackLegacyImport'
import { officialContentCatalogService } from './officialContentCatalogService'
import { starterPackService } from './starterPackService'
import {
  importStarterPracticeFollowing,
  selectMappedStarterPack,
} from './starterPracticeFollowingImport'
import {
  canUseFirstLesson,
  prepareFirstLesson,
  importRemainingLessonCards,
} from './firstLesson'
import { syncManager } from './syncManager'
import { learningOperationQueue } from './learningOperationQueue'

const TRIAL_ENTRIES = new Set(['a1-001-huis', 'a1-002-boek', 'a1-003-tafel'])
export const STARTER_PRACTICE_SIZE = TRIAL_ENTRIES.size
const inFlight = new Set<string>()

interface StarterPracticeDraft {
  packId: string
  version: string
  collectionId: string
  following: boolean
  firstLesson?: boolean
  trialSessionId: string
  remainingSessionIds: string[]
  trialEntryIds: string[]
  copyIds: Record<string, string>
  trialWordIds: string[]
  complete: boolean
}

const key = (userId: string) => `starter-practice/${userId}`

export function hasCompletedStarterTrial(
  userId: string,
  wordIds: readonly string[],
  words: readonly Word[]
): boolean {
  return (
    wordIds.length === STARTER_PRACTICE_SIZE &&
    wordIds.every(id =>
      words.some(
        word =>
          word.word_id === id &&
          word.user_id === userId &&
          word.last_reviewed_at
      )
    )
  )
}

export async function readStarterPractice(
  userId: string
): Promise<StarterPracticeDraft | null> {
  const saved = await AsyncStorage.getItem(key(userId))
  return saved ? (JSON.parse(saved) as StarterPracticeDraft) : null
}

function assertOwner(userId: string) {
  if (useApplicationStore.getState().currentUserId !== userId)
    throw new Error('The active account changed during starter practice.')
}

async function prepareStarterPractice(
  userId: string,
  manifest: StarterPackManifest,
  following: boolean
): Promise<StarterPracticeDraft> {
  assertOwner(userId)
  const store = useApplicationStore.getState()
  if (
    !store.userAccessLevel ||
    store.words.some(word => word.user_id === userId)
  )
    throw new Error(
      'The starter practice is available for an empty vocabulary.'
    )
  const trialEntries = manifest.entries.filter(entry =>
    TRIAL_ENTRIES.has(entry.entry_id)
  )
  const trialEntryIds = (
    trialEntries.length === STARTER_PRACTICE_SIZE
      ? trialEntries
      : manifest.entries.filter(
          entry => entry.part_of_speech === 'noun' && entry.article
        )
  )
    .slice(0, STARTER_PRACTICE_SIZE)
    .map(entry => entry.entry_id)
  if (trialEntryIds.length !== STARTER_PRACTICE_SIZE)
    throw new Error('The three starter cards are unavailable.')
  const existing = store.collections.find(
    collection => collection.user_id === userId
  )
  const collection =
    existing ??
    (store.userAccessLevel === 'full_access'
      ? await store.createNewCollection(manifest.title)
      : null)
  assertOwner(userId)
  if (!collection)
    throw new Error('The starter pack needs an available collection.')
  const draft = {
    packId: manifest.pack_id,
    version: manifest.version,
    collectionId: collection.collection_id,
    following,
    trialSessionId: randomUUID(),
    remainingSessionIds: Array.from(
      {
        length: following
          ? Math.ceil(
              (manifest.entries.length - STARTER_PRACTICE_SIZE) /
                FOLLOWING_TRANSFER_SELECTION_LIMIT
            )
          : 0,
      },
      () => randomUUID()
    ),
    trialEntryIds,
    copyIds: Object.fromEntries(
      following
        ? []
        : manifest.entries.map(entry => [entry.entry_id, randomUUID()])
    ),
    trialWordIds: [],
    complete: false,
  }
  await AsyncStorage.setItem(key(userId), JSON.stringify(draft))
  return draft
}

async function loadStarterPracticeManifest(
  draft: StarterPracticeDraft | null,
  following: boolean
): Promise<StarterPackManifest> {
  const bundled = starterPackService.loadOfficialDutchA1Pack()
  if (!draft)
    return following
      ? ((await selectMappedStarterPack(
          bundled as unknown as OfficialContentManifest
        )) as unknown as StarterPackManifest)
      : bundled
  if (draft.packId === bundled.pack_id && draft.version === bundled.version)
    return bundled
  const { manifest } = await officialContentCatalogService.getPack(
    draft.packId,
    draft.version
  )
  return manifest as unknown as StarterPackManifest
}

async function importStarterPracticeEntries(
  userId: string,
  manifest: StarterPackManifest,
  draft: StarterPracticeDraft,
  trial: boolean
) {
  const selectedIds = new Set(draft.trialEntryIds)
  const indexes = manifest.entries.flatMap((entry, index) =>
    selectedIds.has(entry.entry_id) === trial ? [index] : []
  )
  if (draft.following !== isDictionaryFollowingImportsEnabled())
    throw new Error('Starter pack import settings have changed.')
  if (draft.following) {
    const target = await collectionRepository.getCollectionById(
      draft.collectionId,
      userId
    )
    assertOwner(userId)
    if (!target || target.sync_status === 'deleted')
      throw new Error('The starter pack collection is unavailable.')
    if (target.sync_status !== 'synced') {
      const sync = await syncManager.performSync(userId)
      assertOwner(userId)
      if (!sync.success)
        throw new Error('Sync the starter pack collection to continue.')
    }
    const sessionIds = trial
      ? [draft.trialSessionId]
      : draft.remainingSessionIds
    const ids: string[] = []
    for (const [chunk, sessionId] of sessionIds.entries()) {
      const start = chunk * FOLLOWING_TRANSFER_SELECTION_LIMIT
      ids.push(
        ...(await importStarterPracticeFollowing({
          userId,
          sessionId,
          collectionId: draft.collectionId,
          manifest: manifest as unknown as OfficialContentManifest,
          indexes: indexes.slice(
            start,
            start + FOLLOWING_TRANSFER_SELECTION_LIMIT
          ),
          loadCards: trial,
          assertCurrent: () => assertOwner(userId),
        }))
      )
    }
    return ids
  }

  const entries = indexes.map(index => manifest.entries[index].entry_id)
  const existing = new Set(
    (await wordRepository.getWordsByUserId(userId)).map(word => word.word_id)
  )
  assertOwner(userId)
  const missing = entries.filter(entry => !existing.has(draft.copyIds[entry]))
  if (
    missing.length &&
    !(await importStarterPackCopies({
      manifest,
      entryIds: missing,
      collectionId: draft.collectionId,
      reviewDate: toLocalDateKey(new Date()),
      wordIds: draft.copyIds,
    }))
  )
    throw new Error('The starter pack could not be saved.')
  return entries.map(entry => draft.copyIds[entry])
}

async function completeStarterPack(
  userId: string,
  manifest: StarterPackManifest,
  draft: StarterPracticeDraft
) {
  const { words } = useApplicationStore.getState()
  if (!hasCompletedStarterTrial(userId, draft.trialWordIds, words))
    throw new Error('Finish reviewing the three starter cards first.')
  const ids = await importStarterPracticeEntries(userId, manifest, draft, false)
  assertOwner(userId)
  if (draft.following) {
    const sync = await syncManager.performSync(userId)
    if (!sync.success) throw new Error('Sync the starter pack to finish.')
  }
  draft.complete = true
  return ids
}

async function syncFirstLesson(userId: string) {
  // Sign-in can still be pulling the old, empty collection. Wait for that
  // pass to finish, then start a fresh pull outside the non-reentrant queue.
  for (let attempt = 0; attempt < 3; attempt++) {
    assertOwner(userId)
    const result = await syncManager.performSync(userId)
    assertOwner(userId)
    if (result.error !== 'Sync already in progress') return
    await learningOperationQueue.run(async () => assertOwner(userId))
  }
}

// A short session often ends before the five-minute periodic sync. Do not
// block assessment writes with a full sync in the middle of the lesson.
export async function flushFirstLesson(
  userId: string,
  wordIds: readonly string[]
) {
  try {
    if (!canUseFirstLesson()) return
    const saved = await readStarterPractice(userId)
    if (
      !saved?.firstLesson ||
      wordIds.length !== STARTER_PRACTICE_SIZE ||
      !saved.trialWordIds.every(id => wordIds.includes(id))
    )
      return
    await syncFirstLesson(userId)
  } catch {
    // Committed SQLite events remain queued for normal sync or reconnect.
  }
}

async function runFirstLesson(
  userId: string,
  saved: StarterPracticeDraft | null,
  trial: boolean
) {
  let draft = saved
  if (!draft) {
    const store = useApplicationStore.getState()
    if (
      !trial ||
      !store.userAccessLevel ||
      store.words.some(word => word.user_id === userId)
    )
      throw new Error('The first lesson requires an empty vocabulary.')
    const receipt = await prepareFirstLesson(userId)
    assertOwner(userId)
    draft = {
      firstLesson: true,
      following: false,
      collectionId: receipt.collectionId,
      packId: receipt.packId,
      version: receipt.version,
      trialEntryIds: receipt.entryIds,
      trialWordIds: receipt.wordIds,
      copyIds: {},
      trialSessionId: randomUUID(),
      remainingSessionIds: [],
      complete: false,
    }
    await AsyncStorage.setItem(key(userId), JSON.stringify(draft))
    assertOwner(userId)
  }

  let required = draft.trialWordIds
  if (!trial) {
    if (
      !hasCompletedStarterTrial(
        userId,
        draft.trialWordIds,
        useApplicationStore.getState().words
      )
    )
      throw new Error('Finish the first lesson first.')
    const { manifest } = await officialContentCatalogService.getPack(
      draft.packId,
      draft.version
    )
    assertOwner(userId)
    const selected = new Set(draft.trialEntryIds)
    const rest = manifest.entries
      .map(e => e.entry_id)
      .filter(id => !selected.has(id))
    if (
      manifest.content_review.status !== 'approved' ||
      rest.length !== manifest.entries.length - 3
    )
      throw new Error('Starter pack has changed.')
    required = await importRemainingLessonCards(
      userId,
      draft.collectionId,
      draft.packId,
      draft.version,
      rest
    )
    assertOwner(userId)
  }
  const loaded = () => {
    const current = useApplicationStore.getState()
    const ids = new Set(
      current.words.filter(w => w.user_id === userId).map(w => w.word_id)
    )
    return (
      current.collections.some(
        c => c.user_id === userId && c.collection_id === draft.collectionId
      ) && required.every(id => ids.has(id))
    )
  }
  if (!loaded()) {
    await syncFirstLesson(userId)
    await useApplicationStore.getState().fetchCollections()
    assertOwner(userId)
    await useApplicationStore.getState().fetchWords()
    assertOwner(userId)
    if (!loaded()) throw new Error('Starter cards have not synced yet.')
  }
  if (!trial) {
    draft.complete = true
    await AsyncStorage.setItem(key(userId), JSON.stringify(draft))
  }
  return draft
}

export async function runStarterPractice(
  userId: string,
  trial: boolean,
  firstLesson = false
) {
  assertOwner(userId)
  if (inFlight.has(userId))
    throw new Error('The starter pack is already loading.')
  inFlight.add(userId)
  try {
    const saved = await readStarterPractice(userId)
    assertOwner(userId)
    if (saved?.complete) return saved
    if (saved?.firstLesson || (!saved && firstLesson))
      return await runFirstLesson(userId, saved, trial)
    const following = isDictionaryFollowingImportsEnabled()
    const manifest = await loadStarterPracticeManifest(saved, following)
    assertOwner(userId)
    if (!starterPackService.isStarterPackReleaseReady(manifest))
      throw new Error('The starter pack is awaiting language review.')
    const draft =
      saved ?? (await prepareStarterPractice(userId, manifest, following))
    assertOwner(userId)
    if (
      !useApplicationStore
        .getState()
        .collections.some(
          item =>
            item.collection_id === draft.collectionId && item.user_id === userId
        )
    )
      throw new Error('The starter pack collection is unavailable.')

    let remainingWordIds: string[] = []
    if (trial && draft.trialWordIds.length === 0) {
      draft.trialWordIds = await importStarterPracticeEntries(
        userId,
        manifest,
        draft,
        true
      )
      if (new Set(draft.trialWordIds).size !== STARTER_PRACTICE_SIZE)
        throw new Error('The three starter cards are unavailable.')
    } else if (!trial) {
      remainingWordIds = await completeStarterPack(userId, manifest, draft)
    }

    assertOwner(userId)
    await useApplicationStore.getState().fetchWords()
    assertOwner(userId)
    const loadedWordIds = new Set(
      useApplicationStore
        .getState()
        .words.filter(word => word.user_id === userId)
        .map(word => word.word_id)
    )
    if (
      [...draft.trialWordIds, ...remainingWordIds].some(
        id => !loadedWordIds.has(id)
      )
    )
      throw new Error('The starter cards could not be loaded.')
    await AsyncStorage.setItem(key(userId), JSON.stringify(draft))
    return draft
  } finally {
    inFlight.delete(userId)
  }
}
