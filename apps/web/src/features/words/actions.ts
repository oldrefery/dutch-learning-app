'use server'

import { randomUUID } from 'node:crypto'
import {
  parseDictionaryContent,
  parseDictionaryAnalysisClientOperation,
  parseDictionaryEffectiveBatchV2,
  requireDictionaryAnalysisPublication,
  type DictionaryAnalysisClientOperation,
} from '@woordenaar/domain'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { DictionaryAnalysisDatabase } from '@woordenaar/supabase-contracts'
import {
  applyDictionaryCommand,
  readDictionaryWriteState,
} from '@/features/dictionary/commands'
import {
  isDictionaryContentEnabled,
  isDictionaryFollowingEnabled,
} from '@/features/dictionary/repository'
import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'
import { parseAnalysisFunctionResponse } from '@/features/analysis/analysis-contract'
import type { WordAnalysis } from '@/features/analysis/analysis-contract'
import { getEdgeFunctionErrorMessage } from '@/features/analysis/edge-errors'
import {
  buildConflictSafeAnalysisUpdate,
  buildWordAnalysisUpdate,
} from '@/features/analysis/word-persistence'
import type { WordActionState } from './form-state'
import { isStoredWordIllustration, isUuid } from './word-detail'
import { validateWordImageUrl } from './word-image'
import { hasDeleteConfirmation } from './word-mutations'

const getCollectionPath = (collectionId: string) =>
  `/app/collections/${collectionId}`

const getWordPath = (collectionId: string, wordId: string) =>
  `${getCollectionPath(collectionId)}/words/${wordId}`

const hasValidIdentifiers = (collectionId: string, wordId: string) =>
  isUuid(collectionId) && isUuid(wordId)

export async function moveWord(
  collectionId: string,
  wordId: string,
  _state: WordActionState,
  formData: FormData
): Promise<WordActionState> {
  const auth = await requireAuthContext()
  const targetCollectionId = formData.get('targetCollectionId')

  if (
    !hasValidIdentifiers(collectionId, wordId) ||
    typeof targetCollectionId !== 'string' ||
    !isUuid(targetCollectionId)
  ) {
    return {
      status: 'error',
      message: null,
      fieldErrors: { targetCollectionId: 'Choose a valid collection.' },
    }
  }

  if (targetCollectionId === collectionId) {
    return {
      status: 'error',
      message: null,
      fieldErrors: {
        targetCollectionId: 'Choose a different collection.',
      },
    }
  }

  const supabase = await createClient()
  const { data: targetCollection, error: targetError } = await supabase
    .from('collections')
    .select('collection_id')
    .eq('collection_id', targetCollectionId)
    .eq('user_id', auth.userId)
    .maybeSingle()

  if (targetError || !targetCollection) {
    return {
      status: 'error',
      message: null,
      fieldErrors: { targetCollectionId: 'Choose a collection you own.' },
    }
  }

  const { data: movedWord, error: moveError } = await supabase
    .from('words')
    .update({ collection_id: targetCollectionId })
    .eq('word_id', wordId)
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .is('deleted_at', null)
    .select('word_id')
    .maybeSingle()

  if (moveError || !movedWord) {
    return {
      status: 'error',
      message: 'Could not move the word. Please try again.',
    }
  }

  revalidatePath('/app/collections')
  revalidatePath(getCollectionPath(collectionId))
  revalidatePath(getCollectionPath(targetCollectionId))
  redirect(getWordPath(targetCollectionId, wordId))
}

export async function resetWordProgress(
  collectionId: string,
  wordId: string,
  previousState: WordActionState,
  formData: FormData
): Promise<WordActionState> {
  void previousState

  await requireAuthContext()

  if (!hasValidIdentifiers(collectionId, wordId)) {
    return { status: 'error', message: 'The word could not be found.' }
  }

  const resetId = formData.get('resetId')
  const resetAt = formData.get('resetAt')
  const reviewDate = formData.get('reviewDate')
  if (
    typeof resetId !== 'string' ||
    !isUuid(resetId) ||
    typeof resetAt !== 'string' ||
    !Number.isFinite(Date.parse(resetAt)) ||
    typeof reviewDate !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(reviewDate)
  ) {
    return {
      status: 'error',
      message: 'The reset request is invalid. Please reload and try again.',
    }
  }
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('reset_word_learning_progress', {
    p_word_id: wordId,
    p_collection_id: collectionId,
    p_reset_id: resetId,
    p_reset_at: resetAt,
    p_review_date: reviewDate,
  })

  if (error || data?.length !== 1 || data[0]?.word_id !== wordId) {
    return {
      status: 'error',
      message: 'Could not reset word progress. Please try again.',
    }
  }

  revalidatePath('/app/collections')
  revalidatePath(getCollectionPath(collectionId))
  revalidatePath(getWordPath(collectionId, wordId))

  return {
    status: 'success',
    message: 'Word progress reset.',
  }
}

export async function deleteWord(
  collectionId: string,
  wordId: string,
  _state: WordActionState,
  formData: FormData
): Promise<WordActionState> {
  const auth = await requireAuthContext()

  if (!hasValidIdentifiers(collectionId, wordId)) {
    return { status: 'error', message: 'The word could not be found.' }
  }

  if (!hasDeleteConfirmation(formData.get('confirmation'))) {
    return {
      status: 'error',
      message: null,
      fieldErrors: {
        confirmation: 'Confirm that you want to delete this word.',
      },
    }
  }

  const supabase = await createClient()
  const { data, error } = await supabase
    .from('words')
    .update({ deleted_at: new Date().toISOString() })
    .setHeader('x-woordenaar-collection', collectionId)
    .eq('word_id', wordId)
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .is('deleted_at', null)
    .select('word_id')
    .maybeSingle()

  if (error || !data) {
    return {
      status: 'error',
      message: 'Could not delete the word. Please try again.',
    }
  }

  revalidatePath('/app/collections')
  revalidatePath(getCollectionPath(collectionId))
  redirect(getCollectionPath(collectionId))
}

export async function reanalyzeWord(
  collectionId: string,
  wordId: string,
  previousState: WordActionState,
  formData: FormData
): Promise<WordActionState> {
  void previousState
  void formData

  const auth = await requireAuthContext()
  if (auth.accessLevel !== 'full_access') {
    return {
      status: 'error',
      message: 'Full access is required to reanalyze words.',
    }
  }

  if (!hasValidIdentifiers(collectionId, wordId)) {
    return { status: 'error', message: 'The word could not be found.' }
  }

  const supabase = await createClient()
  const { data: currentWord, error: wordError } = await supabase
    .from('words')
    .select('dutch_lemma, dutch_original, image_url, word_id')
    .eq('word_id', wordId)
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .is('deleted_at', null)
    .maybeSingle()

  if (wordError || !currentWord) {
    return { status: 'error', message: 'The word could not be found.' }
  }

  let contentState: Awaited<
    ReturnType<typeof readDictionaryWriteState>
  > | null = null
  if (isDictionaryContentEnabled()) {
    try {
      contentState = await readDictionaryWriteState(
        supabase,
        auth.userId,
        wordId,
        formData
      )
    } catch (error) {
      return {
        status: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Could not verify the word content.',
      }
    }
  }

  const { data: response, error: analysisError } =
    await supabase.functions.invoke<unknown>('gemini-handler', {
      body: { word: currentWord.dutch_lemma, forceRefresh: true },
    })

  if (analysisError) {
    return {
      status: 'error',
      message: await getEdgeFunctionErrorMessage(
        analysisError,
        'Could not reanalyze this word. Please try again.'
      ),
    }
  }

  let analysis: WordAnalysis
  try {
    analysis = parseAnalysisFunctionResponse(response).analysis
  } catch (error) {
    return {
      status: 'error',
      message:
        error instanceof Error
          ? error.message
          : 'The analysis response was invalid.',
    }
  }

  const imageOverride = contentState?.overrides.image_url
  const currentImage =
    imageOverride?.op === 'set' ? imageOverride.value : currentWord.image_url
  const analysisWithOriginal = {
    ...analysis,
    dutchOriginal: currentWord.dutch_original ?? currentWord.dutch_lemma,
    imageUrl: isStoredWordIllustration(currentImage)
      ? currentImage
      : analysis.imageUrl,
  }
  if (contentState) {
    const parsed = parseDictionaryContent({
      ...buildWordAnalysisUpdate(analysisWithOriginal),
      tts_url: analysisWithOriginal.ttsUrl,
    })
    if (!parsed.success)
      return {
        status: 'error',
        message:
          'The refreshed content is incomplete. Your word was not changed.',
      }
    try {
      await applyDictionaryCommand(supabase, {
        protocol_version: 1,
        operation_id: randomUUID(),
        word_id: wordId,
        expected_content_version: contentState.version,
        kind: 'detach',
        content: parsed.data,
      })
    } catch (error) {
      return {
        status: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Could not save the refreshed analysis.',
      }
    }
    revalidatePath('/app', 'layout')
    return {
      status: 'success',
      message:
        'Fresh analysis saved privately. Learning progress was preserved.',
    }
  }

  let { data: updatedWord, error: updateError } = await supabase
    .from('words')
    .update(buildWordAnalysisUpdate(analysisWithOriginal))
    .eq('word_id', wordId)
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .is('deleted_at', null)
    .select('word_id')
    .maybeSingle()

  if (updateError?.code === '23505') {
    const fallbackResult = await supabase
      .from('words')
      .update(buildConflictSafeAnalysisUpdate(analysisWithOriginal))
      .eq('word_id', wordId)
      .eq('collection_id', collectionId)
      .eq('user_id', auth.userId)
      .is('deleted_at', null)
      .select('word_id')
      .maybeSingle()

    updatedWord = fallbackResult.data
    updateError = fallbackResult.error
  }

  if (updateError || !updatedWord) {
    return {
      status: 'error',
      message: 'Could not save the refreshed analysis. Please try again.',
    }
  }

  revalidatePath('/app/collections')
  revalidatePath(getCollectionPath(collectionId))
  revalidatePath(getWordPath(collectionId, wordId))

  return {
    status: 'success',
    message: 'Fresh analysis saved. Learning progress was preserved.',
  }
}

export async function updateWordImage(
  collectionId: string,
  wordId: string,
  previousState: WordActionState,
  formData: FormData
): Promise<WordActionState> {
  void previousState

  const auth = await requireAuthContext()
  if (auth.accessLevel !== 'full_access') {
    return {
      status: 'error',
      message: 'Full access is required to change word images.',
    }
  }

  if (!hasValidIdentifiers(collectionId, wordId)) {
    return { status: 'error', message: 'The word could not be found.' }
  }

  const imageValidation = validateWordImageUrl(formData.get('imageUrl'))
  if (imageValidation.error || !imageValidation.value) {
    return {
      status: 'error',
      message: imageValidation.error,
    }
  }

  const supabase = await createClient()
  if (isDictionaryContentEnabled()) {
    const owned = await supabase
      .from('words')
      .select('word_id')
      .eq('word_id', wordId)
      .eq('collection_id', collectionId)
      .eq('user_id', auth.userId)
      .is('deleted_at', null)
      .maybeSingle()
    if (owned.error || !owned.data)
      return { status: 'error', message: 'The word could not be found.' }
    try {
      const contentState = await readDictionaryWriteState(
        supabase,
        auth.userId,
        wordId,
        formData
      )
      await applyDictionaryCommand(supabase, {
        protocol_version: 1,
        operation_id: randomUUID(),
        word_id: wordId,
        expected_content_version: contentState.version,
        kind: 'edit-private',
        overrides: {
          ...contentState.overrides,
          image_url: { op: 'set', value: imageValidation.value },
        },
      })
    } catch (error) {
      return {
        status: 'error',
        message:
          error instanceof Error ? error.message : 'Could not save the image.',
      }
    }
    revalidatePath('/app', 'layout')
    return { status: 'success', message: 'Word image updated privately.' }
  }
  const { data, error } = await supabase
    .from('words')
    .update({ image_url: imageValidation.value })
    .eq('word_id', wordId)
    .eq('collection_id', collectionId)
    .eq('user_id', auth.userId)
    .is('deleted_at', null)
    .select('word_id')
    .maybeSingle()

  if (error || !data) {
    return {
      status: 'error',
      message: 'Could not update the image. Please try again.',
    }
  }

  revalidatePath(getCollectionPath(collectionId))
  revalidatePath(getWordPath(collectionId, wordId))

  return { status: 'success', message: 'Word image updated.' }
}

/** Read-only publication validation before invalidating every owned shared-content view. */
export async function refreshPublishedDictionaryAnalysis(
  value: DictionaryAnalysisClientOperation
): Promise<void> {
  const operation = parseDictionaryAnalysisClientOperation(value)
  const auth = await requireAuthContext()
  if (auth.userId !== operation.user_id || !isDictionaryFollowingEnabled())
    throw new Error('Shared analysis content is unavailable')
  const client =
    (await createClient()) as unknown as SupabaseClient<DictionaryAnalysisDatabase>
  const { data, error } = await client.rpc(
    'get_dictionary_effective_content_v2',
    { p_word_ids: [operation.word_id] }
  )
  const batch = parseDictionaryEffectiveBatchV2(data)
  if (
    error ||
    !batch.success ||
    batch.data.cards.length !== 1 ||
    batch.data.cards[0].word_id !== operation.word_id
  )
    throw new Error('Shared analysis content is unavailable')
  requireDictionaryAnalysisPublication(operation, batch.data.cards[0])
  revalidatePath('/app', 'layout')
}
