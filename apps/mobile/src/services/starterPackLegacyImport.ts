import { officialDictionaryDependencies } from '@woordenaar/content/dictionary'
import type { OfficialContentManifest } from '@woordenaar/content/manifest'
import { isDictionaryContentEnabled } from '@/constants/dictionaryContent'
import { dictionaryContentRepository } from '@/db/dictionaryContentRepository'
import { useApplicationStore } from '@/stores/useApplicationStore'
import type { StarterPackManifest } from '@/types/StarterPackTypes'
import { officialContentCatalogService } from './officialContentCatalogService'
import { starterPackService } from './starterPackService'

export async function importStarterPackCopies({
  manifest,
  entryIds,
  collectionId,
  reviewDate,
  wordIds,
}: {
  manifest: StarterPackManifest
  entryIds: string[]
  collectionId: string
  reviewDate: string
  wordIds?: Record<string, string>
}): Promise<boolean> {
  const state = useApplicationStore.getState()
  const words = starterPackService.createStarterPackImportWords(
    manifest,
    entryIds,
    reviewDate
  )
  const selected = new Set(entryIds)
  const entries = manifest.entries.filter(entry => selected.has(entry.entry_id))
  if (wordIds)
    entries.forEach((entry, index) => {
      words[index].word_id = wordIds[entry.entry_id]
    })

  if (!isDictionaryContentEnabled())
    return state.addWordsToCollection(collectionId, words)

  const official = manifest as unknown as OfficialContentManifest
  const mapping =
    await officialContentCatalogService.getDictionaryMapping(official)
  const references = starterPackService.getImportReferences(
    manifest,
    entryIds,
    mapping
  )
  if (mapping)
    await dictionaryContentRepository.cacheDependencies(
      officialDictionaryDependencies(official, mapping)
    )
  if (state.currentUserId !== useApplicationStore.getState().currentUserId)
    throw new Error('The active account changed during import.')

  return state.addWordsToCollection(collectionId, words, false, {
    dictionaryReferences: references ?? undefined,
    dictionaryImportSources: entries.map((entry, index) => {
      const reference = references?.[index]
      return mapping && reference
        ? {
            kind: 'official-pack' as const,
            pack_id: mapping.pack_id,
            version: mapping.version,
            pack_entry_id: entry.entry_id,
            manifest_sha256: mapping.manifest_sha256,
            reference,
          }
        : { kind: 'private-copy' as const }
    }),
  })
}
