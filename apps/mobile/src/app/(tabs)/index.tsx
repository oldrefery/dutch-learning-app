import {
  DeleteCollectionSheet,
  type DeleteSelection,
} from '@/components/glass/modals/DeleteCollectionSheet'
import { collectionWordCount } from '@woordenaar/domain'
import { resolveCollection } from '@/services/collectionTransfer'
import { TeacherLink } from '@/components/TeacherLink'
import { DailyGoal } from '@/components/DailyGoal'
import { goalsAvailable } from '@/services/dailyReminder'
import { QuickReviewButton } from '@/components/QuickReviewButton'
import { useShallow } from 'zustand/react/shallow'
import React, { useState, useRef, useCallback } from 'react'
import {
  FlatList,
  ActivityIndicator,
  Platform,
  TouchableOpacity,
  RefreshControl,
  View,
  StyleSheet,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { PlatformBlurView } from '@/components/PlatformBlurView'
import * as Clipboard from 'expo-clipboard'
import { ToastService } from '@/components/AppToast'
import { ToastType } from '@/constants/ToastConstants'
import { router, type Href } from 'expo-router'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { useApplicationStore } from '@/stores/useApplicationStore'
import SwipeableCollectionCard from '@/components/SwipeableCollectionCard'
import { StatsCard } from '@/components/StatsCard'
import SectionHeader from '@/components/SectionHeader'
import { ROUTES } from '@/constants/Routes'
import {
  styles,
  SECTION_HEADER_HEIGHT,
} from '@/styles/CollectionsScreen.styles'
import type { Collection } from '@/types/database'
import { calculateStreak } from '@/utils/streakUtils'
import { isDueOnLocalDate } from '@/utils/dateUtils'
import { isMasteredWord } from '@/utils/reviewInsights'
import { GlassHeaderDefaults } from '@/constants/GlassConstants'
import { CreateCollectionSheet } from '@/components/glass/modals/CreateCollectionSheet'
import { RenameCollectionSheet } from '@/components/glass/modals/RenameCollectionSheet'
import { ImportCollectionSheet } from '@/components/glass/modals/ImportCollectionSheet'
import { DictionaryImportRecoveryLink } from '@/components/DictionaryImportRecoveryLink'
import { canUseFirstLesson } from '@/services/firstLesson'
import { StarterPracticePrompt } from '@/components/StarterPracticePrompt'

function dailyGoalFor(
  owner: string | null | undefined,
  due: number,
  personal: boolean
) {
  return owner && goalsAvailable() ? (
    <>
      <DailyGoal owner={owner} due={due} plan={personal ? 'home' : undefined} />
      {personal && <TeacherLink home={{ owner, due }} />}
    </>
  ) : undefined
}

export default function CollectionsScreen() {
  const insets = useSafeAreaInsets()
  const colorScheme = useNormalizedColorScheme()
  const isDarkMode = colorScheme === 'dark'
  const androidSurfaceColor = Platform.select({
    android: Colors[colorScheme].backgroundSecondary,
  })
  const [refreshing, setRefreshing] = useState(false)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [showImportModal, setShowImportModal] = useState(false)
  const [renameModal, setRenameModal] = useState<{
    visible: boolean
    collectionId: string
    currentName: string
  }>({
    visible: false,
    collectionId: '',
    currentName: '',
  })

  const renameModalPromiseRef = useRef<{
    resolve: () => void
    reject: (error: Error) => void
  } | null>(null)
  const {
    collections,
    collectionsLoading,
    words,
    wordsLoading,
    error,
    clearError,
    renameCollection,
    shareCollection,
    getCollectionShareStatus,
    unshareCollection,
    userAccessLevel,
    currentUserId,
    fetchWords,
    fetchCollections,
  } = useApplicationStore(
    useShallow(state => ({
      collections: state.collections,
      collectionsLoading: state.collectionsLoading,
      words: state.words,
      wordsLoading: state.wordsLoading,
      error: state.error,
      clearError: state.clearError,
      renameCollection: state.renameCollection,
      shareCollection: state.shareCollection,
      getCollectionShareStatus: state.getCollectionShareStatus,
      unshareCollection: state.unshareCollection,
      userAccessLevel: state.userAccessLevel,
      currentUserId: state.currentUserId,
      fetchWords: state.fetchWords,
      fetchCollections: state.fetchCollections,
    }))
  )

  const handleCollectionPress = (collection: Collection) => {
    router.push(ROUTES.COLLECTION_DETAIL(collection.collection_id))
  }

  const [deleting, setDeleting] = useState<DeleteSelection>()
  const handleDeleteCollection = (sourceId: string) => {
    const source = collections.find(
      c => c.collection_id === sourceId && c.user_id === currentUserId
    )
    if (!source || !currentUserId || wordsLoading || collectionsLoading) {
      ToastService.show(
        'Wait for your collections to finish loading.',
        ToastType.ERROR
      )
      return
    }
    setDeleting({
      snapshot: {
        sourceId,
        ownerId: currentUserId,
        sourceName: source.name,
        sourceShared: Boolean(source.is_shared),
        wordIds: words
          .filter(
            w => w.user_id === currentUserId && w.collection_id === sourceId
          )
          .map(w => w.word_id),
      },
      canMove: userAccessLevel === 'full_access',
      targets: collections
        .filter(
          c => c.user_id === currentUserId && c.collection_id !== sourceId
        )
        .map(c => ({
          id: c.collection_id,
          name: c.name,
          isShared: Boolean(c.is_shared),
        })),
    })
  }

  const handleRenameCollection = async (
    collectionId: string,
    currentName: string
  ): Promise<void> => {
    return new Promise((resolve, reject) => {
      setRenameModal({
        visible: true,
        collectionId,
        currentName,
      })

      // Store resolve/reject for later use
      renameModalPromiseRef.current = { resolve, reject }
    })
  }

  const handleModalRename = async (newName: string) => {
    try {
      await renameCollection(renameModal.collectionId, newName)
      ToastService.show(
        `Collection "${newName}" renamed successfully`,
        ToastType.SUCCESS
      )

      // Resolve the promise to notify SwipeableCollectionCard
      if (renameModalPromiseRef.current) {
        renameModalPromiseRef.current.resolve()
        renameModalPromiseRef.current = null
      }
    } catch (error) {
      ToastService.show(
        'Failed to update collection. Please try again.',
        ToastType.ERROR
      )

      // Reject the promise
      if (renameModalPromiseRef.current) {
        renameModalPromiseRef.current.reject(
          new Error('Failed to rename collection')
        )
        renameModalPromiseRef.current = null
      }
      throw error
    }
  }

  const handleCloseRenameModal = () => {
    // If the modal is closed without completing rename, reject the promise
    if (renameModalPromiseRef.current) {
      const cancelError = new Error('Rename cancelled')
      cancelError.name = 'CancelledError'
      renameModalPromiseRef.current.reject(cancelError)
      renameModalPromiseRef.current = null
    }

    setRenameModal({
      visible: false,
      collectionId: '',
      currentName: '',
    })
  }

  const handleOpenInsights = () => {
    router.push(ROUTES.INSIGHTS as Href)
  }

  const handleDismissError = () => {
    clearError()
  }

  const onRefresh = useCallback(async () => {
    setRefreshing(true)
    try {
      await Promise.all([fetchWords(), fetchCollections()])
    } finally {
      setRefreshing(false)
    }
  }, [fetchWords, fetchCollections])

  const handleShareCollection = async (collectionId: string) => {
    try {
      const shareToken = await shareCollection(collectionId)
      if (shareToken) {
        await Clipboard.setStringAsync(shareToken)
        ToastService.show(
          'Collection shared and code copied!',
          ToastType.SUCCESS
        )
      }
    } catch {
      ToastService.show(
        'Failed to share collection. Please try again.',
        ToastType.ERROR
      )
    }
  }

  const handleCopyCollectionCode = async (collectionId: string) => {
    try {
      const shareStatus = await getCollectionShareStatus(collectionId)
      if (shareStatus?.share_token) {
        await Clipboard.setStringAsync(shareStatus.share_token)
        ToastService.show('Collection code copied!', ToastType.SUCCESS)
      } else {
        ToastService.show('No share code available', ToastType.ERROR)
      }
    } catch {
      ToastService.show(
        'Failed to copy collection code. Please try again.',
        ToastType.ERROR
      )
    }
  }

  const handleStopSharingCollection = async (collectionId: string) => {
    try {
      const success = await unshareCollection(collectionId)
      if (success) {
        ToastService.show('Collection sharing stopped', ToastType.SUCCESS)
      } else {
        ToastService.show('Failed to stop sharing collection', ToastType.ERROR)
      }
    } catch {
      ToastService.show(
        'Failed to stop sharing collection. Please try again.',
        ToastType.ERROR
      )
    }
  }

  if (error) {
    return (
      <ViewThemed
        style={[
          styles.container,
          {
            paddingTop: insets.top,
          },
        ]}
      >
        <ViewThemed style={styles.errorContainer}>
          <TextThemed style={styles.errorText}>
            Error: {error.message}
          </TextThemed>
          <TouchableOpacity
            style={styles.retryButton}
            onPress={handleDismissError}
          >
            <TextThemed style={styles.retryButtonText}>Dismiss</TextThemed>
          </TouchableOpacity>
        </ViewThemed>
      </ViewThemed>
    )
  }

  const collectionIdSet = new Set(
    collections.map(collection => collection.collection_id)
  )
  const validWords = words.filter(
    w => w && w.collection_id && collectionIdSet.has(w.collection_id)
  )
  const stats = {
    totalWords: validWords.length,
    masteredWords: validWords.filter(isMasteredWord).length,
    wordsForReview: validWords.filter(w => isDueOnLocalDate(w.next_review_date))
      .length,
    streakDays: calculateStreak(validWords),
  }

  const personal = eligibleForPlan(currentUserId, validWords)
  const hasPrivateTarget =
    collections.length === 0 || collections.some(c => !c.is_shared)
  const firstLesson = Boolean(
    currentUserId &&
    userAccessLevel &&
    !wordsLoading &&
    !collectionsLoading &&
    words.length === 0 &&
    hasPrivateTarget &&
    canUseFirstLesson()
  )

  return (
    <ViewThemed
      testID="screen-collections"
      style={[
        styles.container,
        {
          paddingTop: insets.top,
        },
      ]}
    >
      {!firstLesson && (
        <StatsCard
          stats={stats}
          dailyGoal={dailyGoalFor(
            currentUserId,
            stats.wordsForReview,
            personal
          )}
          loading={collectionsLoading || wordsLoading}
          reviewAction={
            !personal && (
              <QuickReviewButton
                onReview={() => router.push(ROUTES.TABS.REVIEW)}
              />
            )
          }
          onOpenInsights={handleOpenInsights}
        />
      )}

      <DictionaryImportRecoveryLink />
      {currentUserId && userAccessLevel && (
        <StarterPracticePrompt
          key={currentUserId}
          userId={currentUserId}
          ready={!collectionsLoading && !wordsLoading}
          empty={words.length === 0}
          firstLesson={firstLesson}
          canStart={
            firstLesson ||
            collections.length > 0 ||
            userAccessLevel === 'full_access'
          }
          canAddWord={userAccessLevel === 'full_access'}
        />
      )}
      <ViewThemed style={styles.collectionsSection}>
        {collectionsLoading ? (
          <ViewThemed style={styles.loadingContainer}>
            <ActivityIndicator size="large" color={Colors.primary.DEFAULT} />
            <TextThemed style={styles.loadingText}>
              Loading collections...
            </TextThemed>
          </ViewThemed>
        ) : (
          <ViewThemed
            style={[
              styles.collectionsListContainer,
              androidSurfaceColor && { backgroundColor: androidSurfaceColor },
            ]}
          >
            <PlatformBlurView
              style={styles.collectionsListBlur}
              intensity={100}
              tint={colorScheme === 'dark' ? 'dark' : 'light'}
              blurMethod={'dimezisBlurView'}
            >
              <ViewThemed
                style={[
                  styles.collectionsListContent,
                  {
                    backgroundColor:
                      isDarkMode && !androidSurfaceColor
                        ? Colors.transparent.iosDarkSurface95
                        : Colors.transparent.clear,
                    borderColor:
                      colorScheme === 'dark'
                        ? Colors.transparent.white10
                        : Colors.transparent.black05,
                  },
                ]}
              >
                {(() => {
                  const filteredCollections = collections.filter(
                    c => c && c.collection_id
                  )
                  const safedWords = words.filter(
                    w => w && typeof w === 'object'
                  )
                  return (
                    <FlatList
                      data={filteredCollections}
                      keyExtractor={item => item.collection_id}
                      style={{ backgroundColor: Colors.transparent.clear }}
                      contentContainerStyle={{
                        backgroundColor: Colors.transparent.clear,
                        paddingTop: SECTION_HEADER_HEIGHT,
                        paddingBottom: insets.bottom,
                      }}
                      renderItem={({ item, index }) => {
                        // Skip rendering if collection data is invalid
                        if (!item || !item.collection_id) {
                          return null
                        }
                        const isLast = index === filteredCollections.length - 1
                        return (
                          <ViewThemed
                            lightColor={Colors.transparent.clear}
                            darkColor={Colors.transparent.clear}
                          >
                            <SwipeableCollectionCard
                              collection={item}
                              words={safedWords}
                              backgroundColor={androidSurfaceColor}
                              onPress={() => handleCollectionPress(item)}
                              onDelete={handleDeleteCollection}
                              onRename={handleRenameCollection}
                              onShare={handleShareCollection}
                              onCopyCode={handleCopyCollectionCode}
                              onStopSharing={handleStopSharingCollection}
                            />
                            {!isLast && (
                              <ViewThemed
                                style={styles.separator}
                                lightColor={Colors.light.separator}
                                darkColor={Colors.dark.separator}
                              />
                            )}
                          </ViewThemed>
                        )
                      }}
                      showsVerticalScrollIndicator={false}
                      refreshControl={
                        <RefreshControl
                          refreshing={refreshing}
                          onRefresh={onRefresh}
                          colors={[Colors.primary.DEFAULT]}
                          tintColor={Colors.primary.DEFAULT}
                          progressBackgroundColor={
                            colorScheme === 'dark'
                              ? Colors.dark.backgroundSecondary
                              : Colors.background.primary
                          }
                        />
                      }
                      ListEmptyComponent={
                        <ViewThemed
                          style={styles.emptyContainer}
                          lightColor={Colors.transparent.clear}
                          darkColor={Colors.transparent.clear}
                        >
                          <TextThemed style={styles.emptyText}>
                            No collections yet
                          </TextThemed>
                          <TextThemed style={styles.emptySubtext}>
                            Start by adding some words!
                          </TextThemed>
                        </ViewThemed>
                      }
                    />
                  )
                })()}
              </ViewThemed>
            </PlatformBlurView>

            <View style={styles.sectionHeaderOverlay}>
              <PlatformBlurView
                tint={GlassHeaderDefaults.tint}
                intensity={
                  colorScheme === 'dark'
                    ? GlassHeaderDefaults.intensityDark
                    : GlassHeaderDefaults.intensityLight
                }
                fallbackColor={
                  androidSurfaceColor ??
                  (isDarkMode
                    ? Colors.transparent.white05
                    : Colors.transparent.white50)
                }
                style={StyleSheet.absoluteFill}
                blurMethod="dimezisBlurView"
              />
              <View style={styles.sectionHeaderHairline} />
              <SectionHeader
                title="Collections"
                showAddButton={userAccessLevel === 'full_access'}
                addButtonText="Create"
                onAddPress={() => setShowCreateModal(true)}
                showImportButton={true}
                onImportPress={() => setShowImportModal(true)}
              />
            </View>
          </ViewThemed>
        )}
      </ViewThemed>

      {deleting && deleting.snapshot.ownerId === currentUserId && (
        <DeleteCollectionSheet
          selection={deleting}
          onClose={() => setDeleting(undefined)}
          onConfirm={async choice => {
            const result = await resolveCollection(deleting.snapshot, choice)
            if (useApplicationStore.getState().currentUserId !== currentUserId)
              return
            await Promise.all([fetchWords(), fetchCollections()])
            if ('error' in result) return result.error
            setDeleting(undefined)
            const state = useApplicationStore.getState()
            if (state.currentUserId !== currentUserId) return
            if (
              !result.refreshed ||
              state.collections.some(
                c => c.collection_id === deleting.snapshot.sourceId
              ) ||
              (result.targetId &&
                !state.collections.some(
                  c => c.collection_id === result.targetId
                ))
            ) {
              ToastService.show(
                'Completed. Sync to refresh your collections.',
                ToastType.SUCCESS
              )
              return
            }
            if (result.targetId) {
              router.push(ROUTES.COLLECTION_DETAIL(result.targetId))
              ToastService.show(
                'Moved ' +
                  collectionWordCount(result.count) +
                  '. Your progress is saved.',
                ToastType.SUCCESS
              )
            } else ToastService.show('Collection deleted', ToastType.SUCCESS)
          }}
        />
      )}
      <CreateCollectionSheet
        visible={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCollectionCreated={() => {
          // Collection will be automatically added to the list via the store
        }}
      />

      <RenameCollectionSheet
        visible={renameModal.visible}
        currentName={renameModal.currentName}
        onClose={handleCloseRenameModal}
        onRename={handleModalRename}
      />

      <ImportCollectionSheet
        visible={showImportModal}
        onClose={() => setShowImportModal(false)}
      />
    </ViewThemed>
  )
}

function eligibleForPlan(
  owner: string | null | undefined,
  words: readonly { user_id: string; last_reviewed_at?: string | null }[]
) {
  return (
    !!owner &&
    goalsAvailable() &&
    words.some(w => w.user_id === owner && w.last_reviewed_at)
  )
}
