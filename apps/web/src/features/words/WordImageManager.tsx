'use client'

import { useActionState, useState } from 'react'
import {
  findWordImages,
  getNextImageOffset,
} from '@/features/analysis/analysis-client'
import { buildAnalysisFromWordDetail } from '@/features/analysis/analysis-preview'
import { ImageOptionGrid } from '@/features/analysis/ImageOptionGrid'
import { WordIllustrationPicker } from '@/features/analysis/WordIllustrationPicker'
import { mergeWordImageOptions } from '@/features/analysis/analysis-contract'
import type { WordImageOption } from '@/features/analysis/analysis-contract'
import type { WordDetail } from './word-detail'
import { updateWordImage } from './actions'
import { INITIAL_WORD_ACTION_STATE } from './form-state'

export function WordImageManager({
  userId,
  collectionId,
  word,
}: {
  userId: string
  collectionId: string
  word: WordDetail
}) {
  const analysis = buildAnalysisFromWordDetail(word)
  const [images, setImages] = useState<WordImageOption[]>([])
  const [selectedImageUrl, setSelectedImageUrl] = useState(word.imageUrl)
  const [offset, setOffset] = useState(0)
  const [loading, setLoading] = useState(false)
  const [usingIllustration, setUsingIllustration] = useState(false)
  const [searchError, setSearchError] = useState<string | null>(null)
  const updateImageWithIds = updateWordImage.bind(null, collectionId, word.id)
  const [state, action, pending] = useActionState(
    updateImageWithIds,
    INITIAL_WORD_ACTION_STATE
  )

  const useIllustration = async (imageUrl: string) => {
    const formData = new FormData()
    formData.set('imageUrl', imageUrl)
    if (word.dictionary) {
      formData.set('contentVersion', String(word.dictionary.contentVersion))
    }
    const result = await updateImageWithIds(INITIAL_WORD_ACTION_STATE, formData)
    if (result.status !== 'success') {
      throw new Error(
        result.message ?? 'Could not save the illustration. Try again.'
      )
    }
    setSelectedImageUrl(imageUrl)
  }

  const loadImages = async (loadMore: boolean) => {
    const nextOffset = loadMore ? getNextImageOffset(offset) : 0
    setLoading(true)
    setSearchError(null)

    try {
      const result = await findWordImages(analysis, nextOffset)
      setImages(current =>
        loadMore ? mergeWordImageOptions(current, result) : result
      )
      setOffset(nextOffset)
    } catch (error) {
      setSearchError(
        error instanceof Error ? error.message : 'Could not load image options.'
      )
    } finally {
      setLoading(false)
    }
  }

  const card = {
    userId,
    wordId: word.id,
    entryId: word.dictionary?.reference?.entry_id,
  }
  if (word.dictionary?.mode === 'follow')
    return (
      <WordIllustrationPicker
        card={card}
        currentImageUrl={word.imageUrl}
        sharedOnly
        dutchLemma={word.dutchLemma}
        translation={word.translations.en[0] ?? ''}
        onUse={useIllustration}
      />
    )
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-5 dark:border-neutral-800 dark:bg-neutral-900">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Change image</h2>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Choosing a photo changes only your card.
          </p>
        </div>
        <button
          className="rounded-xl border border-neutral-300 px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 dark:border-neutral-700"
          disabled={loading}
          onClick={() => void loadImages(false)}
          type="button"
        >
          {loading ? 'Finding images…' : 'Find replacement images'}
        </button>
      </div>

      <WordIllustrationPicker
        card={card}
        currentImageUrl={word.imageUrl}
        disabled={pending}
        dutchLemma={word.dutchLemma}
        onUse={useIllustration}
        onUsingChange={setUsingIllustration}
        translation={word.translations.en[0] ?? ''}
      />

      {images.length > 0 && (
        <div className="mt-5">
          <ImageOptionGrid
            currentImageUrl={selectedImageUrl}
            images={images}
            onSelect={setSelectedImageUrl}
          />
          <div className="mt-4 flex flex-wrap gap-3">
            <button
              className="rounded-xl border border-neutral-300 px-4 py-2 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-60 dark:border-neutral-700"
              disabled={loading}
              onClick={() => void loadImages(true)}
              type="button"
            >
              {loading ? 'Loading…' : 'Load more'}
            </button>
            <form action={action}>
              {word.dictionary && (
                <input
                  type="hidden"
                  name="contentVersion"
                  value={word.dictionary.contentVersion}
                />
              )}
              <input
                name="imageUrl"
                type="hidden"
                value={selectedImageUrl ?? ''}
              />
              <button
                className="rounded-xl bg-emerald-700 px-4 py-2 text-sm font-medium text-white disabled:cursor-not-allowed disabled:opacity-60 dark:bg-emerald-600"
                disabled={
                  pending ||
                  usingIllustration ||
                  !selectedImageUrl ||
                  selectedImageUrl === word.imageUrl
                }
                type="submit"
              >
                {pending ? 'Saving…' : 'Save selected image'}
              </button>
            </form>
          </div>
        </div>
      )}

      {searchError && (
        <p className="mt-3 text-sm text-red-600 dark:text-red-400" role="alert">
          {searchError}
        </p>
      )}
      {state.message && (
        <p
          aria-live="polite"
          className={`mt-3 text-sm ${
            state.status === 'success'
              ? 'text-emerald-700 dark:text-emerald-400'
              : 'text-red-600 dark:text-red-400'
          }`}
          role={state.status === 'error' ? 'alert' : 'status'}
        >
          {state.message}
        </p>
      )}
    </section>
  )
}
