import { useShallow } from 'zustand/react/shallow'
import { useMemo, useState } from 'react'
import { router, type Href } from 'expo-router'
import * as Clipboard from 'expo-clipboard'
import { ToastService } from '@/components/AppToast'
import { ToastType } from '@/constants/ToastConstants'
import { ROUTES } from '@/constants/Routes'
import { REVIEW_SCOPE } from '@/constants/ReviewConstants'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { useSettingsStore } from '@/stores/useSettingsStore'
import type { Word, Collection } from '@/types/database'
import { Sentry } from '@/lib/sentry'
import { calculateCollectionStats } from '@/utils/collectionStats'
import { useReviewWordsCount } from '@/hooks/useReviewWordsCount'

export function useCollectionDetail(collectionId: string) {
  const [refreshing, setRefreshing] = useState(false)
  const [selectedWord, setSelectedWord] = useState<Word | null>(null)
  const [modalVisible, setModalVisible] = useState(false)
  const [isSharing, setIsSharing] = useState(false)
  const [moveModalVisible, setMoveModalVisible] = useState(false)
  const [wordToMove, setWordToMove] = useState<string | null>(null)
  const [contextMenuVisible, setContextMenuVisible] = useState(false)
  const [contextMenuWord, setContextMenuWord] = useState<Word | null>(null)
  const [isReanalyzing, setIsReanalyzing] = useState(false)

  const {
    userAccessLevel,
    words,
    collections,
    fetchCollections,
    deleteWord,
    updateWordImage,
    moveWordToCollection,
    resetWordProgress,
    shareCollection,
    getCollectionShareStatus,
    unshareCollection,
    reanalyzeWord,
    startReviewSession,
  } = useApplicationStore(
    useShallow(state => ({
      userAccessLevel: state.userAccessLevel,
      words: state.words,
      collections: state.collections,
      fetchCollections: state.fetchCollections,
      deleteWord: state.deleteWord,
      updateWordImage: state.updateWordImage,
      moveWordToCollection: state.moveWordToCollection,
      resetWordProgress: state.resetWordProgress,
      shareCollection: state.shareCollection,
      getCollectionShareStatus: state.getCollectionShareStatus,
      unshareCollection: state.unshareCollection,
      reanalyzeWord: state.reanalyzeWord,
      startReviewSession: state.startReviewSession,
    }))
  )
  const lastSelectedReviewMode = useSettingsStore(
    state => state.lastSelectedReviewMode
  )

  const { refreshCount } = useReviewWordsCount()

  const collection = collections.find(c => c.collection_id === collectionId)

  const collectionWords = useMemo(
    () =>
      words
        .filter(word => word.collection_id === collectionId)
        .sort((a, b) => {
          const wordA = a.dutch_lemma.toLowerCase()
          const wordB = b.dutch_lemma.toLowerCase()
          return wordA.localeCompare(wordB)
        }),
    [words, collectionId]
  )

  const baseStats = calculateCollectionStats(collectionWords)
  const stats = {
    ...baseStats,
    wordsForReview: baseStats.wordsToReview,
    newWords: collectionWords.filter(w => w.repetition_count === 0).length,
  }

  const handleRefresh = async () => {
    setRefreshing(true)
    try {
      await Promise.all([refreshCount(), fetchCollections()])
    } catch {
      ToastService.show('Failed to refresh data', ToastType.ERROR)
    } finally {
      setRefreshing(false)
    }
  }

  const handleWordPress = (word: Word) => {
    setSelectedWord(word)
    setModalVisible(true)
  }

  const handleCloseModal = () => {
    setModalVisible(false)
    setSelectedWord(null)
  }

  const handleStartReview = async () => {
    if (stats.wordsForReview === 0) {
      ToastService.show(
        'No words are due for review in this collection',
        ToastType.INFO
      )
      return
    }

    await startReviewSession({
      mode: lastSelectedReviewMode,
      scope: REVIEW_SCOPE.COLLECTION_DUE,
      collectionId,
    })

    const session = useApplicationStore.getState().reviewSession
    if (
      session?.config.scope === REVIEW_SCOPE.COLLECTION_DUE &&
      session.config.collectionId === collectionId
    ) {
      router.push(ROUTES.TABS.REVIEW)
      return
    }

    ToastService.show(
      'Unable to start review for this collection',
      ToastType.ERROR
    )
  }

  const handleDeleteWord = async (wordId: string) => {
    try {
      await deleteWord(wordId)
      ToastService.show('Word deleted', ToastType.SUCCESS)
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Could not delete word'
      ToastService.show(errorMessage, ToastType.ERROR)
    }
  }

  const handleDeleteSelectedWord = async () => {
    if (selectedWord) {
      await handleDeleteWord(selectedWord.word_id)
      setModalVisible(false)
      setSelectedWord(null)
    }
  }

  const handleImageChange = async (imageUrl: string) => {
    if (!selectedWord) return false
    try {
      if (!(await updateWordImage(selectedWord.word_id, imageUrl))) {
        ToastService.show('Failed to update image', ToastType.ERROR)
        return false
      }
      setSelectedWord(current =>
        current?.word_id === selectedWord.word_id
          ? { ...current, image_url: imageUrl, dictionary_image_override: true }
          : current
      )
      ToastService.show('Image updated', ToastType.SUCCESS)
      return true
    } catch {
      ToastService.show('Failed to update image', ToastType.ERROR)
      return false
    }
  }

  const handleCopyCode = async () => {
    if (!collection?.collection_id) {
      return
    }

    setIsSharing(true)
    try {
      const shareStatus = await getCollectionShareStatus(
        collection.collection_id
      )
      if (shareStatus?.share_token) {
        await Clipboard.setStringAsync(shareStatus.share_token)
        ToastService.show('Collection code copied!', ToastType.SUCCESS)
      } else {
        ToastService.show('No share code available', ToastType.ERROR)
      }
    } catch (error) {
      Sentry.captureException(error, {
        tags: { operation: 'handleCopyCode' },
        extra: {
          message: 'Failed to copy code',
          collectionId: collection?.collection_id,
        },
      })
      ToastService.show('Failed to copy collection code', ToastType.ERROR)
    } finally {
      setIsSharing(false)
    }
  }

  const handleShareCollection = async () => {
    if (!collection?.collection_id) {
      return
    }

    setIsSharing(true)
    try {
      const shareToken = await shareCollection(collection.collection_id)

      if (!shareToken) {
        ToastService.show('Failed to share collection', ToastType.ERROR)

        return
      }

      ToastService.show('Collection shared successfully', ToastType.SUCCESS)
    } catch (error) {
      Sentry.captureException(error, {
        tags: { operation: 'handleShareCollection' },
        extra: {
          message: 'Unexpected error',
          collectionId: collection?.collection_id,
        },
      })
      ToastService.show('Failed to share collection', ToastType.ERROR)
    } finally {
      setIsSharing(false)
    }
  }

  const handleStopSharing = async () => {
    if (!collection?.collection_id) {
      return
    }

    setIsSharing(true)
    try {
      const success = await unshareCollection(collection.collection_id)
      if (success) {
        ToastService.show('Collection sharing stopped', ToastType.SUCCESS)
      } else {
        ToastService.show('Failed to stop sharing collection', ToastType.ERROR)
      }
    } catch (error) {
      Sentry.captureException(error, {
        tags: { operation: 'handleStopSharing' },
        extra: {
          message: 'Failed to stop sharing',
          collectionId: collection?.collection_id,
        },
      })
      ToastService.show('Failed to stop sharing collection', ToastType.ERROR)
    } finally {
      setIsSharing(false)
    }
  }

  const handleMoveToCollection = (wordId: string) => {
    setWordToMove(wordId)
    setMoveModalVisible(true)
  }

  const handleCloseMoveModal = () => {
    setMoveModalVisible(false)
    setWordToMove(null)
  }

  const handleSelectTargetCollection = async (targetCollection: Collection) => {
    if (!wordToMove) return

    const word = useApplicationStore
      .getState()
      .words.find(candidate => candidate.word_id === wordToMove)
    if (word?.dictionary_import_recovery || word?.dictionary_import_conflict) {
      handleCloseMoveModal()
      router.push(ROUTES.DICTIONARY_RECOVERY as Href)
      return
    }

    try {
      const owner = useApplicationStore.getState().currentUserId
      const moved = await moveWordToCollection(
        wordToMove,
        targetCollection.collection_id
      )
      if (useApplicationStore.getState().currentUserId !== owner) return
      if (!moved)
        throw new Error(
          'The card was not moved. Open Saved imports if recovery is needed.'
        )
      ToastService.show(
        `Word moved to "${targetCollection.name}"`,
        ToastType.SUCCESS
      )
      handleCloseMoveModal()
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Could not move word to collection'
      ToastService.show(errorMessage, ToastType.ERROR)
    }
  }

  const handleWordLongPress = (word: Word) => {
    setContextMenuWord(word)
    setContextMenuVisible(true)
  }

  const handleCloseContextMenu = () => {
    setContextMenuVisible(false)
    // Don't clear contextMenuWord immediately to allow actions to complete
    setTimeout(() => {
      setContextMenuWord(null)
    }, 300)
  }

  const handleResetWordFromContextMenu = async () => {
    if (!contextMenuWord) return

    try {
      await resetWordProgress(contextMenuWord.word_id)
      ToastService.show('Word progress reset', ToastType.SUCCESS)
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Could not reset word progress'
      ToastService.show(errorMessage, ToastType.ERROR)
    }
  }

  const handleMoveFromContextMenu = () => {
    if (!contextMenuWord) return
    handleMoveToCollection(contextMenuWord.word_id)
  }

  const handleDeleteFromContextMenu = async () => {
    if (!contextMenuWord) return
    await handleDeleteWord(contextMenuWord.word_id)
  }

  const handleReanalyzeSelectedWord = async () => {
    if (!selectedWord) return

    setIsReanalyzing(true)
    try {
      const updatedWord = await reanalyzeWord(selectedWord.word_id)
      if (updatedWord) {
        setSelectedWord(updatedWord)
        ToastService.show('Word re-analyzed successfully', ToastType.SUCCESS)
      } else {
        ToastService.show('Failed to re-analyze word', ToastType.ERROR)
      }
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error ? error.message : 'Could not re-analyze word'
      ToastService.show(errorMessage, ToastType.ERROR)
    } finally {
      setIsReanalyzing(false)
    }
  }

  return {
    // State
    collection,
    collectionWords,
    stats,
    refreshing,
    selectedWord,
    modalVisible,
    isSharing,
    moveModalVisible,
    wordToMove,
    contextMenuVisible,
    contextMenuWord,
    collections,
    words,
    isReanalyzing,
    userAccessLevel,

    // Actions
    handleRefresh,
    handleWordPress,
    handleCloseModal,
    handleStartReview,
    handleDeleteWord,
    handleDeleteSelectedWord,
    handleImageChange,
    handleCopyCode,
    handleShareCollection,
    handleStopSharing,
    handleMoveToCollection,
    handleCloseMoveModal,
    handleSelectTargetCollection,
    handleWordLongPress,
    handleCloseContextMenu,
    handleResetWordFromContextMenu,
    handleMoveFromContextMenu,
    handleDeleteFromContextMenu,
    handleReanalyzeSelectedWord,

    // Setters for external use
    setSelectedWord,
  }
}
