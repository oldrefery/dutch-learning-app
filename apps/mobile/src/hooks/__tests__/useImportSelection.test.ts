import { act, renderHook, waitFor } from '@testing-library/react-native'
import { useCreateSharedCollectionTarget } from '../useCreateSharedCollectionTarget'
import { useImportSelection } from '../useImportSelection'
import { useApplicationStore } from '@/stores/useApplicationStore'
import { collectionSharingService } from '@/services/collectionSharingService'
import { supabase } from '@/lib/supabaseClient'
import { ToastService } from '@/components/AppToast'
import { ToastType } from '@/constants/ToastConstants'
import { isDictionaryFollowingImportsEnabled } from '@/constants/dictionaryContent'
import { Sentry } from '@/lib/sentry'

jest.mock('@/constants/dictionaryContent', () => ({
  isDictionaryContentEnabled: () => false,
  isDictionaryFollowingImportsEnabled: jest.fn(() => false),
}))
jest.mock('../useCreateSharedCollectionTarget', () => ({
  useCreateSharedCollectionTarget: jest.fn(),
}))
jest.mock('@/stores/useApplicationStore', () => {
  const getState = jest.fn()
  return {
    useApplicationStore: Object.assign(
      (selector: (state: { currentUserId: string }) => unknown) =>
        selector(getState()),
      { getState }
    ),
  }
})
jest.mock('@/services/collectionSharingService', () => ({
  collectionSharingService: {
    getSharedCollectionWords: jest.fn(),
  },
}))
jest.mock('@/lib/supabaseClient', () => ({
  supabase: {
    auth: {
      getSession: jest.fn(),
    },
  },
}))
jest.mock('@/components/AppToast', () => ({
  ToastService: {
    show: jest.fn(),
  },
}))
jest.mock('@/lib/sentry', () => ({
  Sentry: {
    captureException: jest.fn(),
  },
}))
jest.mock('expo-router', () => ({
  router: {
    replace: jest.fn(),
    back: jest.fn(),
  },
}))

describe('useImportSelection', () => {
  const OWNER_ID = 'recipient-id'
  const TARGET_COLLECTION_ID = 'target-collection-id'
  const SHARED_TOKEN = 'shared-token'
  const TEST_TIMESTAMP = '2026-02-24T00:00:00.000Z'
  const IMPORT_ACCESS_MESSAGE =
    'Unable to import words into the selected collection. Please verify access and try again.'

  const createSharedWord = () =>
    ({
      word_id: 'shared-word-id',
      collection_id: 'source-collection-id',
      dutch_lemma: 'huis',
      dutch_original: 'huis',
      part_of_speech: 'noun',
      is_irregular: false,
      is_reflexive: false,
      is_expression: false,
      expression_type: null,
      is_separable: false,
      prefix_part: null,
      root_verb: null,
      article: 'het',
      plural: 'huizen',
      translations: { en: ['house'] },
      examples: [],
      synonyms: [],
      antonyms: [],
      conjugation: null,
      preposition: null,
      image_url: null,
      tts_url: null,
      analysis_notes: null,
      created_at: TEST_TIMESTAMP,
      updated_at: TEST_TIMESTAMP,
    }) as any

  const createStoreState = (overrides: Record<string, unknown> = {}) => ({
    currentUserId: OWNER_ID,
    fetchCollections: jest.fn().mockResolvedValue(undefined),
    collections: [
      {
        collection_id: TARGET_COLLECTION_ID,
        name: 'Target',
      },
    ],
    words: [],
    error: null,
    addWordsToCollection: jest.fn().mockResolvedValue(true),
    ...overrides,
  })

  const renderAndWait = async (
    storeOverrides: Record<string, unknown> = {}
  ) => {
    const storeState = createStoreState(storeOverrides)
    ;(useApplicationStore.getState as jest.Mock).mockImplementation(
      () => storeState
    )
    const { result } = await renderHook(() => useImportSelection(SHARED_TOKEN))
    await waitFor(() => {
      expect(result.current.loading).toBe(false)
    })
    return result
  }

  it('blocks the legacy handler if following mode is enabled after preview', async () => {
    const result = await renderAndWait()
    jest.mocked(isDictionaryFollowingImportsEnabled).mockReturnValue(true)
    await act(async () => {
      await result.current.handleImport()
    })
    expect(
      useApplicationStore.getState().addWordsToCollection
    ).not.toHaveBeenCalled()
    expect(ToastService.show).toHaveBeenCalledWith(
      'Use the explicit shared following import.',
      ToastType.ERROR
    )
  })

  beforeEach(() => {
    jest.clearAllMocks()
    jest.mocked(isDictionaryFollowingImportsEnabled).mockReturnValue(false)
    jest.mocked(useCreateSharedCollectionTarget).mockReturnValue({
      createTarget: jest.fn(),
      creating: false,
      error: undefined,
    })
    ;(supabase.auth.getSession as jest.Mock).mockResolvedValue({
      data: {
        session: {
          access_token: 'token',
        },
      },
      error: null,
    })
    ;(
      collectionSharingService.getSharedCollectionWords as jest.Mock
    ).mockResolvedValue({
      success: true,
      data: {
        collection: {
          collection_id: 'source-collection-id',
          name: 'Shared Collection',
          is_shared: true,
          share_token: SHARED_TOKEN,
          shared_at: TEST_TIMESTAMP,
          word_count: 1,
        },
        words: [createSharedWord()],
      },
    })
  })

  it('selects the new destination for the shared words', async () => {
    const created = {
      collection_id: 'new-collection-id',
      name: 'Shared Collection',
    }
    const createTarget = jest.fn().mockResolvedValue(created)
    jest.mocked(useCreateSharedCollectionTarget).mockReturnValue({
      createTarget,
      creating: false,
      error: undefined,
    })
    const result = await renderAndWait({ collections: [] })

    await act(async () => {
      await result.current.createTargetCollection()
    })
    expect(useCreateSharedCollectionTarget).toHaveBeenCalledWith(
      OWNER_ID,
      SHARED_TOKEN
    )
    expect(result.current.targetCollectionId).toBe(created.collection_id)
    expect(result.current.collections).toEqual([created])

    await act(async () => {
      await result.current.handleImport()
    })
    expect(
      useApplicationStore.getState().addWordsToCollection
    ).toHaveBeenCalledWith(
      created.collection_id,
      [expect.objectContaining({ word_id: 'shared-word-id' })],
      true
    )
  })

  it('should show store-provided safe import error when import returns false', async () => {
    const result = await renderAndWait({
      addWordsToCollection: jest.fn().mockResolvedValue(false),
      error: {
        category: 'CLIENT',
        severity: 'ERROR',
        message: IMPORT_ACCESS_MESSAGE,
        userMessage: IMPORT_ACCESS_MESSAGE,
        isRetryable: false,
      },
    })

    await act(async () => {
      await result.current.handleImport()
    })

    expect(ToastService.show).toHaveBeenCalledWith(
      IMPORT_ACCESS_MESSAGE,
      ToastType.ERROR
    )
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it('should skip duplicate Sentry capture for sentryHandled import errors', async () => {
    const handledError = Object.assign(new Error('Handled import error'), {
      sentryHandled: true,
      userMessage: IMPORT_ACCESS_MESSAGE,
    })
    const result = await renderAndWait({
      addWordsToCollection: jest.fn().mockRejectedValue(handledError),
    })

    await act(async () => {
      await result.current.handleImport()
    })

    expect(Sentry.captureException).not.toHaveBeenCalled()
    expect(ToastService.show).toHaveBeenCalledWith(
      IMPORT_ACCESS_MESSAGE,
      ToastType.ERROR
    )
  })

  it('should show zero-import success message when shared import adds no new words', async () => {
    const result = await renderAndWait({
      addWordsToCollection: jest.fn().mockResolvedValue(true),
    })

    await act(async () => {
      await result.current.handleImport()
    })

    expect(ToastService.show).toHaveBeenCalledWith(
      'No new words were imported. Selected words already exist in your collection.',
      ToastType.SUCCESS
    )
  })

  it('should detect duplicates using normalized semantic key', async () => {
    const result = await renderAndWait({
      words: [
        {
          word_id: 'existing-word-id',
          collection_id: TARGET_COLLECTION_ID,
          dutch_lemma: ' huis ',
          part_of_speech: 'noun ',
          article: 'het ',
        },
      ],
    })

    expect(result.current.duplicateCount).toBe(1)
    expect(result.current.wordSelections).toHaveLength(0)
  })
})
