import type { OfficialContentManifest } from '@woordenaar/content/manifest'
import { dictionaryFollowingTransferService as transfers } from './dictionaryFollowingTransferService'
import {
  loadFollowingExistingCard,
  loadFollowingImport,
} from './dictionaryFollowingImportHydration'
import { prepareOfficialFollowingImport } from './officialFollowingImport'
import { officialContentCatalogService } from './officialContentCatalogService'

async function hasFullMapping(manifest: OfficialContentManifest) {
  if (manifest.content_review.status !== 'approved') return false
  const mapping =
    await officialContentCatalogService.getDictionaryMapping(manifest)
  return mapping?.entries.length === manifest.entries.length
}

export async function selectMappedStarterPack(
  bundled: OfficialContentManifest
) {
  if (await hasFullMapping(bundled)) return bundled
  const catalog = await officialContentCatalogService.getCatalog()
  for (const pack of catalog.filter(item => item.cefrLevel === 'A1')) {
    const { manifest } = await officialContentCatalogService.getPack(
      pack.packId,
      pack.version
    )
    if (await hasFullMapping(manifest)) return manifest
  }
  throw new Error('No approved A1 pack is available for shared import.')
}

export async function importStarterPracticeFollowing({
  userId,
  sessionId,
  collectionId,
  manifest,
  indexes,
  loadCards,
  assertCurrent,
}: {
  userId: string
  sessionId: string
  collectionId: string
  manifest: OfficialContentManifest
  indexes: number[]
  loadCards: boolean
  assertCurrent: () => void
}): Promise<string[]> {
  const saved = (await transfers.list(userId)).find(
    transfer => transfer.session_id === sessionId
  )
  assertCurrent()
  if (!saved) {
    const source = await prepareOfficialFollowingImport(
      userId,
      manifest,
      assertCurrent
    )
    await transfers.prepare({
      ...source,
      user_id: userId,
      session_id: sessionId,
      collection_id: collectionId,
      selected_indexes: indexes,
      plan: null,
    })
  }
  assertCurrent()
  const { plan } = await transfers.resolve(userId, sessionId)
  assertCurrent()
  if (!plan || plan.intents.length !== indexes.length)
    throw new Error('Some starter pack cards could not be verified.')

  const wordIds: string[] = []
  for (const { index } of plan.intents) {
    await transfers.queueEntry(userId, sessionId, index)
    assertCurrent()
    const operation = await transfers.deliverEntry(userId, sessionId, index)
    assertCurrent()
    if (operation.kind !== 'import' || !operation.result)
      throw new Error('The starter pack import has not been confirmed.')
    const { result } = operation
    if (result.outcome === 'inserted') {
      if (loadCards) await loadFollowingImport(operation, assertCurrent)
      wordIds.push(result.word_id)
    } else {
      if (loadCards) await loadFollowingExistingCard(operation, assertCurrent)
      wordIds.push(result.existing_word_id)
    }
    assertCurrent()
  }
  return wordIds
}
