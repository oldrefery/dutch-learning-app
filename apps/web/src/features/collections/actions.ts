'use server'

import {
  collectionRequest,
  collectionResult,
  type CollectionSnapshot,
  type CollectionOption,
  type CollectionChoice,
} from '@woordenaar/domain'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'
import {
  validateCollectionName,
  validateDeletionConfirmation,
} from './collection-validation'
import type { CollectionFormState } from './form-state'

export async function createCollection(
  _state: CollectionFormState,
  formData: FormData
): Promise<CollectionFormState> {
  const auth = await requireAuthContext()

  if (auth.accessLevel !== 'full_access') {
    return {
      status: 'error',
      message: 'Your account does not have permission to create collections.',
    }
  }

  const nameValidation = validateCollectionName(formData.get('name'))
  if (nameValidation.error) {
    return {
      status: 'error',
      message: null,
      fieldErrors: { name: nameValidation.error },
    }
  }

  const name = nameValidation.value
  const supabase = await createClient()
  // Names aren't unique in the shared schema. Check the owner's list before
  // writing, including on a retry after a lost response.
  const existing = await supabase
    .from('collections')
    .select('collection_id')
    .eq('user_id', auth.userId)
    .eq('name', name)
    .limit(1)
    .maybeSingle()
  if (existing.error) {
    return {
      status: 'error',
      message: 'Could not check the collection name. Please try again.',
    }
  }
  if (existing.data) {
    return {
      status: 'error',
      collectionId: existing.data.collection_id,
      message: null,
      fieldErrors: { name: 'You already have a collection with this name.' },
    }
  }

  const { data, error } = await supabase
    .from('collections')
    .insert({
      name,
      user_id: auth.userId,
    })
    .select('collection_id')
    .single()

  if (error || !data) {
    return {
      status: 'error',
      message:
        'Could not confirm creation. Check your collections before retrying.',
    }
  }

  revalidatePath('/app/collections')

  return {
    status: 'success',
    collectionId: data.collection_id,
    message: `Collection “${name}” created.`,
  }
}

export async function renameCollection(
  collectionId: string,
  _state: CollectionFormState,
  formData: FormData
): Promise<CollectionFormState> {
  const auth = await requireAuthContext()

  if (auth.accessLevel !== 'full_access') {
    return {
      status: 'error',
      message: 'Your account does not have permission to rename collections.',
    }
  }

  const nameValidation = validateCollectionName(formData.get('name'))
  if (nameValidation.error) {
    return {
      status: 'error',
      message: null,
      fieldErrors: { name: nameValidation.error },
    }
  }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('collections')
    .update({ name: nameValidation.value })
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .select('collection_id')
    .maybeSingle()

  if (error || !data) {
    return {
      status: 'error',
      message: 'Could not rename the collection. Please try again.',
    }
  }

  revalidatePath('/app/collections')
  revalidatePath(`/app/collections/${collectionId}`)

  return {
    status: 'success',
    message: `Collection renamed to “${nameValidation.value}”.`,
  }
}

export async function deleteCollection(
  snapshot: CollectionSnapshot,
  targets: CollectionOption[],
  _state: CollectionFormState,
  formData: FormData
): Promise<CollectionFormState> {
  const auth = await requireAuthContext()
  if (auth.accessLevel !== 'full_access' || auth.userId !== snapshot.ownerId) {
    return {
      status: 'error',
      message:
        'Your account does not have permission to delete this collection.',
    }
  }
  const mode = formData.get('mode')
  let choice: CollectionChoice
  if (mode === 'delete') {
    const confirmation = validateDeletionConfirmation(
      formData.get('confirmation'),
      snapshot.sourceName
    )
    if (confirmation)
      return { status: 'error', message: null, fieldErrors: { confirmation } }
    choice = { mode }
  } else if (mode === 'create') {
    const { value, error } = validateCollectionName(formData.get('name'))
    if (error) return { status: 'error', message: error }
    choice = { mode, name: value }
  } else if (mode === 'move') {
    const target = targets.find(t => t.id === formData.get('target'))
    if (
      !target ||
      target.id === snapshot.sourceId ||
      (target.isShared && formData.get('share') !== target.id)
    ) {
      return { status: 'error', message: 'Select and confirm the destination.' }
    }
    choice = { mode, target }
  } else
    return { status: 'error', message: 'Choose what to do with the words.' }

  const supabase = await createClient()
  const request = collectionRequest(snapshot, choice)
  const { data, error } = await supabase.rpc('resolve_collection_v1', {
    p_request: request,
  })
  const result = collectionResult(request, data, error)
  if ('error' in result) return { status: 'error', message: result.error }
  revalidatePath('/app/collections', 'layout')
  redirect(
    result.targetId
      ? '/app/collections/' + result.targetId + '?moved=' + result.count
      : '/app/collections'
  )
}
