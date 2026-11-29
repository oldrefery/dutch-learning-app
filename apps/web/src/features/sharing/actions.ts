'use server'

import { revalidatePath } from 'next/cache'
import type { SupabaseClient } from '@supabase/supabase-js'
import {
  isDictionaryContentEnabled,
  type DictionaryDatabase,
} from '@/features/dictionary/repository'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'
import type {
  CollectionSharingState,
  SharedCollectionImportState,
} from './form-state'
import {
  buildSharedCollectionImportPayload,
  buildSharedCollectionUrl,
  isSharedResourceId,
  removeExistingSharedWords,
  selectSharedCollectionWords,
} from './shared-collection-domain'
import {
  getOwnedImportContext,
  loadSharedCollectionRows,
  isFollowingSharedImportEnabled,
  type SharedTargetCollection,
} from './repository'

const getStringValues = (formData: FormData, name: string): string[] =>
  formData
    .getAll(name)
    .flatMap(value => (typeof value === 'string' ? [value] : []))

export async function createSharedCollectionTarget(
  shareToken: string
): Promise<SharedTargetCollection> {
  const auth = await requireAuthContext()
  if (!isSharedResourceId(shareToken)) {
    throw new Error('The shared collection is unavailable.')
  }
  const supabase = await createClient()
  const { data: collectionId, error } = await supabase.rpc(
    'create_shared_collection_import_target_v1',
    { p_share_token: shareToken }
  )
  if (error || !collectionId) {
    throw new Error('Could not create the shared collection destination.')
  }
  const { data: collection, error: readError } = await supabase
    .from('collections')
    .select('collection_id, name')
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .maybeSingle()
  if (readError || !collection) {
    throw new Error('Could not load the new collection.')
  }
  revalidatePath('/app/collections')
  return { id: collection.collection_id, name: collection.name }
}

export async function updateCollectionSharing(
  collectionId: string,
  previousState: CollectionSharingState,
  formData: FormData
): Promise<CollectionSharingState> {
  const auth = await requireAuthContext()
  if (!isSharedResourceId(collectionId)) {
    return { ...previousState, status: 'error', message: 'Invalid collection.' }
  }

  const intent = formData.get('intent')
  if (intent !== 'publish' && intent !== 'stop') {
    return {
      ...previousState,
      status: 'error',
      message: 'Choose a valid sharing action.',
    }
  }

  const supabase = await createClient()
  const { data: collection, error: collectionError } = await supabase
    .from('collections')
    .select('share_token')
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .maybeSingle()

  if (collectionError || !collection) {
    return {
      ...previousState,
      status: 'error',
      message: 'The collection could not be found.',
    }
  }

  const isShared = intent === 'publish'
  const shareToken = collection.share_token ?? crypto.randomUUID()
  const { data: updatedCollection, error: updateError } = await supabase
    .from('collections')
    .update({
      is_shared: isShared,
      share_token: shareToken,
      shared_at: isShared ? new Date().toISOString() : null,
    })
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .select('collection_id')
    .maybeSingle()

  if (updateError || !updatedCollection) {
    return {
      ...previousState,
      status: 'error',
      message: isShared
        ? 'Could not publish the collection.'
        : 'Could not stop sharing the collection.',
    }
  }

  revalidatePath('/app/collections')
  revalidatePath(`/app/collections/${collectionId}`)
  revalidatePath(`/share/${shareToken}`)

  return {
    status: 'success',
    message: isShared
      ? 'Collection published. The link is ready to share.'
      : 'Collection sharing stopped. The link no longer opens the collection.',
    isShared,
    shareUrl: isShared ? buildSharedCollectionUrl(shareToken) : null,
  }
}

export async function importSharedCollection(
  shareToken: string,
  _previousState: SharedCollectionImportState,
  formData: FormData
): Promise<SharedCollectionImportState> {
  if (isFollowingSharedImportEnabled())
    return {
      status: 'error',
      message: 'Use the explicit shared following import.',
    }
  const auth = await requireAuthContext()
  const targetCollectionId = formData.get('targetCollectionId')
  if (
    !isSharedResourceId(shareToken) ||
    typeof targetCollectionId !== 'string' ||
    !isSharedResourceId(targetCollectionId)
  ) {
    return { status: 'error', message: 'Select a valid target collection.' }
  }

  const selectedWordIds = getStringValues(formData, 'wordIds').filter(
    isSharedResourceId
  )
  if (selectedWordIds.length === 0) {
    return { status: 'error', message: 'Select at least one word to import.' }
  }

  const [shared, owned] = await Promise.all([
    loadSharedCollectionRows(shareToken),
    getOwnedImportContext(auth.userId),
  ])
  if (!shared) {
    return {
      status: 'error',
      message: 'This collection is no longer shared or the link has expired.',
    }
  }

  const targetCollection = owned.collections.find(
    collection => collection.id === targetCollectionId
  )
  if (!targetCollection) {
    return {
      status: 'error',
      message: 'The selected target collection could not be found.',
    }
  }

  const selectedWords = selectSharedCollectionWords(
    shared.words,
    selectedWordIds
  )
  const importWords = removeExistingSharedWords(
    selectedWords,
    owned.existingWords
  )
  if (importWords.length === 0) {
    return {
      status: 'error',
      message: 'The selected words already exist in your collections.',
    }
  }

  const supabase = await createClient()
  const { error } = isDictionaryContentEnabled()
    ? await (supabase as unknown as SupabaseClient<DictionaryDatabase>).rpc(
        'import_shared_dictionary_collection_v1',
        {
          p_collection_id: targetCollection.id,
          p_share_token: shareToken,
          p_word_ids: importWords.map(word => word.word_id),
        }
      )
    : await supabase.rpc('import_words_to_collection', {
        p_collection_id: targetCollection.id,
        p_words: buildSharedCollectionImportPayload(importWords),
      })
  if (error) {
    return {
      status: 'error',
      message: 'Could not import the shared words. Please try again.',
    }
  }

  revalidatePath('/app/collections')
  revalidatePath(`/app/collections/${targetCollection.id}`)
  revalidatePath(`/share/${shareToken}`)

  return {
    status: 'success',
    message: `Imported ${importWords.length} ${importWords.length === 1 ? 'word' : 'words'} into “${targetCollection.name}”.`,
    importedCount: importWords.length,
    collectionId: targetCollection.id,
    collectionName: targetCollection.name,
  }
}
