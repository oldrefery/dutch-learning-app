import { useState, useEffect, useCallback } from 'react'
import {
  isDictionaryContentEnabled,
  isDictionaryFollowingImportsEnabled,
} from '@/constants/dictionaryContent'
import { router } from 'expo-router'
import { supabase } from '@/lib/supabaseClient'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { collectionSharingService } from '@/services/collectionSharingService'
import { ToastService } from '@/components/AppToast'
import { ToastType } from '@/constants/ToastConstants'
import { ROUTES, RouteHelpers } from '@/constants/Routes'
import type { SharedCollectionWords } from '@/services/collectionSharingService'
import { Sentry } from '@/lib/sentry'
import type {
  ImportTargetCollection,
  ImportableWord,
  WordSelectionItem,
} from '@/types/ImportTypes'
import {
  buildImportWordSelections,
  getImportSuccessMessage,
} from '@/utils/importSelection'
import { useCreateSharedCollectionTarget } from './useCreateSharedCollectionTarget'

interface ImportHandledError {
  message?: string
  userMessage?: string
  sentryHandled?: boolean
}

const isSentryHandledError = (error: unknown): boolean =>
  Boolean(
    error &&
    typeof error === 'object' &&
    (error as ImportHandledError).sentryHandled
  )

const getImportErrorMessage = (
  fallbackMessage: string,
  error?: unknown
): string => {
  if (error && typeof error === 'object') {
    const importError = error as ImportHandledError
    if (
      typeof importError.userMessage === 'string' &&
      importError.userMessage.trim() !== ''
    ) {
      return importError.userMessage
    }

    if (typeof importError.message === 'string' && importError.message !== '') {
      return importError.message
    }
  }

  return fallbackMessage
}

const getErrorMessage = (error: string): string => {
  switch (error) {
    case 'COLLECTION_NOT_FOUND':
      return 'This collection no longer exists or the share link has expired.'
    case 'COLLECTION_NOT_SHARED':
      return 'This collection is no longer being shared publicly.'
    case 'DATABASE_ERROR':
      return 'Server error occurred while loading the collection. Please try again.'
    case 'UNAUTHORIZED':
      return 'Access denied. You may need to sign in or the share link might be invalid.'
    default:
      return 'Unable to load the shared collection. Please check your internet connection.'
  }
}

export function useImportSelection(token: string) {
  const [loading, setLoading] = useState(true)
  const [sharedData, setSharedData] = useState<SharedCollectionWords | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  const [wordSelections, setWordSelections] = useState<WordSelectionItem[]>([])
  const [collections, setCollections] = useState<ImportTargetCollection[]>([])
  const [targetCollectionId, setTargetCollectionId] = useState<string | null>(
    null
  )
  const [importing, setImporting] = useState(false)
  const [hideDuplicates, setHideDuplicates] = useState(true) // Hide duplicates by default
  const ownerId = useApplicationStore(state => state.currentUserId)
  const newTarget = useCreateSharedCollectionTarget(ownerId, token)

  const loadCollections = useCallback(async () => {
    try {
      const { fetchCollections } = useApplicationStore.getState()
      await fetchCollections()
      const { collections: storeCollections } = useApplicationStore.getState()
      const collectionsData = storeCollections.map(c => ({
        collection_id: c.collection_id,
        name: c.name,
      }))
      setCollections(collectionsData)
      setTargetCollectionId(
        current => current ?? collectionsData[0]?.collection_id ?? null
      )
    } catch (err) {
      Sentry.captureException(err, {
        tags: { operation: 'loadCollections' },
        extra: { message: 'Failed to load collections' },
      })
    }
  }, [])

  const checkForDuplicates = useCallback(async (words: ImportableWord[]) => {
    try {
      const { words: existingWords, collections: storeCollections } =
        useApplicationStore.getState()
      setWordSelections(
        buildImportWordSelections(words, existingWords, storeCollections)
      )
    } catch {
      const selections: WordSelectionItem[] = words.map(word => ({
        word,
        selected: true,
        isDuplicate: false,
      }))
      setWordSelections(selections)
    }
  }, [])

  const loadSharedCollection = useCallback(async () => {
    if (isDictionaryFollowingImportsEnabled()) return
    try {
      const result =
        await collectionSharingService.getSharedCollectionWords(token)

      if (!result.success) {
        setError(getErrorMessage(result.error))
        setLoading(false)
        return
      }

      setSharedData(result.data)
      await checkForDuplicates(result.data.words)
      setError(null)
    } catch (err) {
      setError('Failed to load shared collection. Please try again.')
      Sentry.captureException(err, {
        tags: { operation: 'loadSharedCollection' },
        extra: { message: 'Failed to load shared collection', token },
      })
    } finally {
      setLoading(false)
    }
  }, [token, checkForDuplicates])

  useEffect(() => {
    let active = true
    void supabase.auth
      .getSession()
      .then(async ({ data: { session }, error: authError }) => {
        if (!active) return
        if (authError || !session) {
          router.replace(
            RouteHelpers.createAuthRedirect(ROUTES.IMPORT_COLLECTION(token))
          )
          return
        }
        if (!token) {
          setError('Invalid import link')
          setLoading(false)
          return
        }
        await loadSharedCollection()
        if (active) await loadCollections()
      })
      .catch(err => {
        if (!active) return
        Sentry.captureException(err, {
          tags: { operation: 'checkAuthAndLoad' },
          extra: { message: 'Auth check failed', token },
        })
        router.replace(
          RouteHelpers.createAuthRedirect(ROUTES.IMPORT_COLLECTION(token))
        )
      })
    return () => {
      active = false
    }
  }, [token, loadSharedCollection, loadCollections])

  const toggleWordSelection = (wordId: string) => {
    setWordSelections(prev =>
      prev.map(item =>
        item.word.word_id === wordId && !item.isDuplicate
          ? { ...item, selected: !item.selected }
          : item
      )
    )
  }

  const toggleSelectAll = () => {
    const availableWords = wordSelections.filter(item => !item.isDuplicate)
    const allAvailableSelected = availableWords.every(item => item.selected)

    setWordSelections(prev =>
      prev.map(item =>
        item.isDuplicate ? item : { ...item, selected: !allAvailableSelected }
      )
    )
  }

  const createTargetCollection = async () => {
    const collection = await newTarget.createTarget()
    if (!collection) return
    setCollections(previous =>
      previous.some(item => item.collection_id === collection.collection_id)
        ? previous
        : [...previous, collection]
    )
    setTargetCollectionId(collection.collection_id)
  }

  const handleImport = async () => {
    if (newTarget.creating) return
    if (isDictionaryFollowingImportsEnabled()) {
      ToastService.show(
        'Use the explicit shared following import.',
        ToastType.ERROR
      )
      return
    }
    if (!sharedData || !targetCollectionId) {
      ToastService.show('Please select a collection first', ToastType.ERROR)
      return
    }

    const selectedWords = wordSelections
      .filter(item => item.selected && !item.isDuplicate)
      .map(item => item.word)

    if (selectedWords.length === 0) {
      ToastService.show(
        'Please select at least one word to import',
        ToastType.ERROR
      )
      return
    }

    setImporting(true)

    try {
      const { addWordsToCollection } = useApplicationStore.getState()
      const wordsBeforeImport = useApplicationStore.getState().words.length
      const success = isDictionaryContentEnabled()
        ? await addWordsToCollection(targetCollectionId, selectedWords, true, {
            sharedSource: {
              shareToken: token,
              wordIds: selectedWords.map(word => word.word_id),
            },
          })
        : await addWordsToCollection(targetCollectionId, selectedWords, true)

      if (success) {
        const wordsAfterImport = useApplicationStore.getState().words.length
        const importedCount = Math.max(wordsAfterImport - wordsBeforeImport, 0)
        ToastService.show(
          getImportSuccessMessage(selectedWords.length, importedCount),
          ToastType.SUCCESS
        )
        if (importedCount > 0) {
          router.replace(ROUTES.TABS.ROOT)
        }
      } else {
        const storeError = useApplicationStore.getState().error
        const importErrorMessage =
          storeError?.userMessage ?? 'Some words could not be imported'

        ToastService.show(importErrorMessage, ToastType.ERROR)
      }
    } catch (error) {
      if (!isSentryHandledError(error)) {
        Sentry.captureException(
          error instanceof Error ? error : new Error('Import failed'),
          {
            tags: { operation: 'handleImport' },
            extra: {
              message: 'Import failed',
              targetCollectionId,
              selectedWordsCount: selectedWords.length,
            },
          }
        )
      }

      ToastService.show(
        getImportErrorMessage(
          'Failed to import words. Please try again.',
          error
        ),
        ToastType.ERROR
      )
    } finally {
      setImporting(false)
    }
  }

  const handleGoBack = () => {
    router.back()
  }

  const toggleHideDuplicates = () => {
    setHideDuplicates(prev => !prev)
  }

  const selectedCount = wordSelections.filter(item => item.selected).length
  const duplicateCount = wordSelections.filter(item => item.isDuplicate).length
  const availableWords = wordSelections.filter(item => !item.isDuplicate)
  const allAvailableSelected = availableWords.every(item => item.selected)

  // Filter words based on the hideDuplicates setting
  const filteredWordSelections = hideDuplicates
    ? wordSelections.filter(item => !item.isDuplicate)
    : wordSelections

  return {
    loading,
    sharedData,
    error,
    wordSelections: filteredWordSelections,
    collections,
    targetCollectionId,
    importing,
    creatingTarget: newTarget.creating,
    createTargetError: newTarget.error,
    createTargetCollection,
    selectedCount,
    duplicateCount,
    allAvailableSelected,
    hideDuplicates,
    setTargetCollectionId,
    toggleWordSelection,
    toggleSelectAll,
    toggleHideDuplicates,
    handleImport,
    handleGoBack,
  }
}
