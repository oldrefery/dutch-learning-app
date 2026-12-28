import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import {
  createMockCollection,
  createMockWord,
} from '@/__tests__/helpers/factories'
import { ToastService } from '@/components/AppToast'
import { wordRepository } from '@/db/wordRepository'
import { useCollections } from '@/hooks/useCollections'
import { LegacyAddWordScreen } from '../AddWordScreen'
import { useAddWord } from '../hooks/useAddWord'
import { useWordAnalysis } from '../hooks/useWordAnalysis'

jest.mock('expo-router', () => ({
  Color: { android: { dynamic: {} }, ios: {} },
  useRouter: () => ({}),
}))
jest.mock('expo-router/react-navigation', () => ({ useFocusEffect: jest.fn() }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0 }),
}))
jest.mock('@/components/AppToast', () => ({
  ToastService: { show: jest.fn() },
}))
jest.mock('@/components/ImageSelector', () => () => null)
jest.mock('@/components/PlatformBlurView', () => ({
  PlatformBlurView: () => null,
}))
jest.mock('@/components/UniversalWordCard', () => ({
  UniversalWordCard: ({
    afterTranslations,
  }: {
    afterTranslations: React.ReactNode
  }) => afterTranslations ?? null,
  WordCardPresets: { analysis: { actions: {} } },
}))
jest.mock('@/db/wordRepository', () => ({
  wordRepository: { getWordBySemanticKey: jest.fn() },
}))
jest.mock('@/hooks/useCollections')
jest.mock('@/lib/supabase', () => ({
  wordService: { checkWordExists: jest.fn() },
}))
jest.mock('@/stores/useApplicationStore', () => ({
  useApplicationStore: () => ({ currentUserId: 'owner' }),
}))
jest.mock('@/stores/useBatchCaptureStore', () => ({
  useBatchCaptureStore: () => undefined,
}))
jest.mock('@/stores/useHistoryStore', () => ({
  useHistoryStore: { getState: () => ({ addAnalyzedWord: jest.fn() }) },
}))
jest.mock('@/utils/network', () => ({ isNetworkAvailable: async () => false }))
jest.mock('../components/AnalysisEmptyState', () => ({
  AnalysisEmptyState: () => null,
}))
jest.mock('../components/AnalyzeButton', () => ({ AnalyzeButton: () => null }))
jest.mock('../components/CollectionSelector', () => ({
  CollectionSelector: () => null,
}))
jest.mock('@/components/glass/modals/CollectionSelectorSheet', () => ({
  CollectionSelectorSheet: () => null,
}))
jest.mock('../components/OwnedPhraseCard', () => ({
  OwnedPhraseCard: () => null,
}))
jest.mock('../hooks/useAddWord')
jest.mock('../hooks/useAudioPlayer', () => ({
  useAudioPlayer: () => ({ isPlayingAudio: false }),
}))
jest.mock('../hooks/useWordAnalysis')

const collection = createMockCollection({
  collection_id: 'collection',
  user_id: 'owner',
})
const analysis = {
  dutch_lemma: 'huis',
  part_of_speech: 'noun',
  is_irregular: false,
  translations: { en: ['house'] },
  examples: [],
}
const word = createMockWord({
  dutch_lemma: analysis.dutch_lemma,
  collection_id: collection.collection_id,
  user_id: collection.user_id,
})
const localWord = {
  ...word,
  sync_status: 'synced' as const,
  deleted_at: null,
  last_sync_attempt_at: null,
  synced_at: null,
}
const collectionsState = {
  collections: [collection],
  collectionsLoading: false,
  fetchCollections: jest.fn(),
  createNewCollection: jest.fn(),
}
const lookup = jest.mocked(wordRepository.getWordBySemanticKey)
const addWord = jest.fn().mockResolvedValue(word)
const SAVE_WORD_BUTTON = 'save-word-button'

beforeEach(() => {
  jest.clearAllMocks()
  lookup.mockResolvedValue(null)
  jest.mocked(useCollections).mockReturnValue(collectionsState)
  jest.mocked(useAddWord).mockReturnValue({
    addWord,
    isAdding: false,
    selectedCollection: collection,
    showImageSelector: false,
    selectCollection: jest.fn(),
    openImageSelector: jest.fn(),
    closeImageSelector: jest.fn(),
  })
  jest.mocked(useWordAnalysis).mockReturnValue({
    ownedPhrase: null,
    isAnalyzing: false,
    lookingUp: false,
    analysisResult: analysis,
    analysisMetadata: null,
    analysisError: null,
    choices: [],
    selectedChoice: undefined,
    changeMeaning: jest.fn(),
    analyzeWord: jest.fn(),
    clearAnalysis: jest.fn(),
    forceRefreshAnalysis: jest.fn(),
    updateImageUrl: jest.fn(),
  })
})

it('keeps the saved confirmation when collections refresh after saving', async () => {
  const view = await render(<LegacyAddWordScreen />)
  await fireEvent.press(await view.findByTestId(SAVE_WORD_BUTTON))
  expect(await view.findByText('Saved to')).toBeVisible()
  expect(view.getByText('Потренировать это слово')).toBeVisible()
  expect(view.getByText('Добавить ещё')).toBeVisible()
  const lookupCount = lookup.mock.calls.length

  lookup.mockResolvedValue(localWord)
  jest.mocked(useCollections).mockReturnValue({
    ...collectionsState,
    collections: [{ ...collection, name: 'Renamed collection' }],
  })
  await view.rerender(<LegacyAddWordScreen />)

  expect(view.getByText('Saved to')).toBeVisible()
  expect(view.getByText('Renamed collection')).toBeVisible()
  expect(view.queryByTestId(SAVE_WORD_BUTTON)).toBeNull()
  expect(lookup).toHaveBeenCalledTimes(lookupCount)
  expect(ToastService.show).not.toHaveBeenCalled()
  expect(addWord).toHaveBeenCalledTimes(1)
})

it('shows a real duplicate in the card and blocks the save button', async () => {
  lookup.mockResolvedValue(localWord)
  const view = await render(<LegacyAddWordScreen />)

  expect(await view.findByText('Already in')).toBeVisible()
  await waitFor(() => expect(view.queryByTestId(SAVE_WORD_BUTTON)).toBeNull())
  expect(addWord).not.toHaveBeenCalled()
  expect(ToastService.show).not.toHaveBeenCalled()
})

it('shows only the chosen meaning while waiting and lets the user retry or change it on failure', async () => {
  const selectedChoice = {
    lemma: 'overleden',
    partOfSpeech: 'adjective',
    translations: { en: 'deceased', ru: 'покойный' },
  }
  const other = {
    lemma: 'overlijden',
    partOfSpeech: 'verb',
    translations: { en: 'to pass away', ru: 'скончаться' },
  }
  const state = {
    ...jest.mocked(useWordAnalysis)()!,
    analysisResult: null,
    choices: [selectedChoice, other],
    selectedChoice,
    isAnalyzing: true,
  }
  jest.mocked(useWordAnalysis).mockReturnValue(state)
  const view = await render(<LegacyAddWordScreen />)
  expect(view.getByText(/Analyzing… .*deceased/)).toBeVisible()
  expect(view.getByText(/покойный/)).toBeVisible()
  expect(view.queryByText('Choose a meaning')).toBeNull()
  expect(view.queryByText(/to pass away/)).toBeNull()
  jest.mocked(useWordAnalysis).mockReturnValue({
    ...state,
    isAnalyzing: false,
    analysisError: 'Try later',
  })
  await view.rerender(<LegacyAddWordScreen />)
  await fireEvent.press(view.getByText('Retry'))
  expect(state.analyzeWord).toHaveBeenCalledWith(
    expect.any(String),
    false,
    selectedChoice
  )
  await fireEvent.press(view.getByText('Change meaning'))
  expect(state.changeMeaning).toHaveBeenCalled()
})

it('keeps the analysis but blocks saving until a locked duplicate check can be retried', async () => {
  lookup.mockRejectedValueOnce(new Error('Error code 5: database is locked'))
  const view = await render(<LegacyAddWordScreen />)
  const retry = await view.findByText(/Local storage is busy/)
  expect(view.queryByTestId(SAVE_WORD_BUTTON)).toBeNull()
  await fireEvent.press(retry)
  expect(await view.findByTestId(SAVE_WORD_BUTTON)).toBeVisible()
  expect(lookup).toHaveBeenCalledTimes(2)
  expect(addWord).not.toHaveBeenCalled()
})

it.each(['ios', 'android'] as const)(
  'reports duplicate lookup and saves once into the named collection on %s',
  async platform => {
    const { Platform } =
      jest.requireActual<typeof import('react-native')>('react-native')
    const os = Platform.OS
    Platform.OS = platform
    try {
      let finish!: () => void
      lookup.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            finish = () => resolve(null)
          })
      )
      const v = await render(<LegacyAddWordScreen />)
      expect(v.getAllByText(/Checking for duplicates/)).toHaveLength(1)
      expect(v.queryByTestId(SAVE_WORD_BUTTON)).toBeNull()
      await act(async () => finish())
      const save = await v.findByTestId(SAVE_WORD_BUTTON)
      expect(
        v.getByRole('button', { name: 'Save to ' + collection.name })
      ).toBeVisible()
      let saved!: () => void
      addWord.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            saved = () => resolve(word)
          })
      )
      await fireEvent.press(save)
      await fireEvent.press(save)
      await act(async () => saved())
      expect(addWord).toHaveBeenCalledTimes(1)
      expect(v.queryByTestId(SAVE_WORD_BUTTON)).toBeNull()
    } finally {
      Platform.OS = os
    }
  }
)
