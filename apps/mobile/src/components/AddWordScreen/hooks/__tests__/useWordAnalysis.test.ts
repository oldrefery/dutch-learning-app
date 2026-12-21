import { act, renderHook } from '@testing-library/react-native'
import { findOwnedPhrase } from '@/services/ownedPhrase'
import { lookupPublishedMeanings } from '@/services/dictionaryMeaningLookup'
import { wordService } from '@/lib/supabase'
import { useHistoryStore } from '@/stores/useHistoryStore'
import { useWordAnalysis } from '../useWordAnalysis'

jest.mock('@/services/ownedPhrase', () => ({ findOwnedPhrase: jest.fn() }))
jest.mock('@/services/dictionaryMeaningLookup', () => ({
  lookupPublishedMeanings: jest.fn(),
}))

jest.mock('@/components/AppToast', () => ({
  ToastService: {
    show: jest.fn(),
  },
}))

jest.mock('@/lib/supabase', () => ({
  wordService: {
    analyzeWord: jest.fn(),
  },
}))

jest.mock('@/stores/useHistoryStore', () => ({
  useHistoryStore: {
    getState: jest.fn(),
  },
}))

describe('useWordAnalysis', () => {
  const addAnalyzedWord = jest.fn()

  beforeEach(() => {
    jest.clearAllMocks()
    ;(useHistoryStore.getState as jest.Mock).mockReturnValue({
      addAnalyzedWord,
    })
  })

  it('preserves usage notes from the analysis response for the word card', async () => {
    const usageNotes = {
      summary: 'Woning is common in formal housing contexts.',
      contrasts: [
        {
          term: 'huis',
          distinction: 'Huis is more common in everyday conversation.',
          example: {
            nl: 'Ik ben thuis in mijn huis.',
            en: 'I am at home in my house.',
          },
        },
      ],
    }

    ;(wordService.analyzeWord as jest.Mock).mockResolvedValue({
      data: {
        dutch_lemma: 'woning',
        part_of_speech: 'noun',
        translations: { en: ['dwelling'], ru: ['жильё'] },
        examples: [],
        usage_notes: usageNotes,
      },
      meta: { source: 'gemini', cache_hit: false },
    })

    const { result } = await renderHook(() => useWordAnalysis())

    await act(async () => {
      await result.current.analyzeWord(' Woning ')
    })

    expect(wordService.analyzeWord).toHaveBeenCalledWith('woning', {
      forceRefresh: false,
      resolveVariants: true,
    })
    expect(result.current.analysisResult?.usage_notes).toEqual(usageNotes)
  })
  it('analyzes a personal word while following reads remain enabled', async () => {
    process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
    process.env.EXPO_PUBLIC_DICTIONARY_FOLLOWING_ENABLED = 'true'
    try {
      jest.mocked(wordService.analyzeWord).mockResolvedValue({
        success: true,
        data: {
          dutch_lemma: 'huis',
          part_of_speech: 'noun',
          translations: { en: ['house'] },
          examples: [],
        },
      })
      const { result } = await renderHook(() => useWordAnalysis())
      await act(async () => result.current.analyzeWord('huis'))
      expect(result.current.analysisError).toBeNull()
      expect(result.current.analysisResult?.dutch_lemma).toBe('huis')
      expect(wordService.analyzeWord).toHaveBeenCalledWith('huis', {
        forceRefresh: false,
        resolveVariants: true,
      })
      expect(addAnalyzedWord).toHaveBeenCalledWith('huis', 'huis')
    } finally {
      delete process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
      delete process.env.EXPO_PUBLIC_DICTIONARY_FOLLOWING_ENABLED
    }
  })
  it('requires confirmation of one cached choice and rejects an unmarked singleton', async () => {
    const choice = {
      lemma: 'schuchterheid',
      partOfSpeech: 'noun',
      article: 'de',
      translations: { en: 'shyness', ru: 'застенчивость' },
    }
    const service = jest.mocked(wordService.analyzeWord)
    const preview = { success: true, choices: [choice] }
    service
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({
        ...preview,
        meta: { source: 'cache', cache_strategy: 'meaning_confirmation' },
      })
      .mockResolvedValueOnce({
        success: true,
        data: {
          dutch_lemma: choice.lemma,
          part_of_speech: 'noun',
          article: 'de',
          translations: { en: ['shyness'], ru: ['застенчивость'] },
        },
      })
    const { result } = await renderHook(() => useWordAnalysis())
    await act(async () => result.current.analyzeWord(choice.lemma))
    expect(result.current.analysisError).toContain('incomplete')
    await act(async () => result.current.analyzeWord(choice.lemma))
    expect(result.current.analysisError).toBeNull()
    expect(result.current.choices).toEqual([choice])
    expect(result.current.analysisResult).toBeNull()
    expect(addAnalyzedWord).not.toHaveBeenCalled()
    expect(service).toHaveBeenCalledTimes(2)
    await act(async () =>
      result.current.analyzeWord(choice.lemma, false, result.current.choices[0])
    )
    expect(result.current.analysisResult?.dutch_lemma).toBe(choice.lemma)
    expect(addAnalyzedWord).toHaveBeenCalledTimes(1)
  })

  it('previews variants without saving analysis history and refreshes the selected adjective', async () => {
    const adjective = {
      lemma: 'overleden',
      partOfSpeech: 'adjective',
      translations: { en: 'deceased', ru: 'покойный' },
    }
    const verb = {
      lemma: 'overlijden',
      partOfSpeech: 'verb',
      translations: { en: 'to pass away', ru: 'скончаться' },
    }
    const response = {
      success: true,
      data: {
        dutch_lemma: 'overleden',
        part_of_speech: 'adjective',
        translations: { en: ['deceased'], ru: ['покойный'] },
      },
    }
    const service = jest.mocked(wordService.analyzeWord)
    service
      .mockResolvedValueOnce({ success: true, choices: [adjective, verb] })
      .mockResolvedValueOnce(response)
      .mockResolvedValueOnce(response)
    const { result } = await renderHook(() => useWordAnalysis())
    await act(async () => result.current.analyzeWord('overleden'))
    expect(result.current.choices).toEqual([adjective, verb])
    expect(addAnalyzedWord).not.toHaveBeenCalled()

    await act(async () =>
      result.current.analyzeWord('overleden', false, adjective)
    )
    expect(result.current.analysisResult?.part_of_speech).toBe('adjective')
    expect(result.current.choices).toEqual([])
    await act(async () => result.current.forceRefreshAnalysis('overleden'))
    expect(service).toHaveBeenLastCalledWith('overleden', {
      forceRefresh: true,
      resolveVariants: true,
      selectedVariant: { lemma: 'overleden', partOfSpeech: 'adjective' },
    })
  })
})

it('returns the existing phrase card before any shared lookup or provider request', async () => {
  const phrase = {
    word_id: 'word',
    collection_id: 'lesson-one',
    dutch_lemma: 'ik heb er zin in',
  }
  jest.clearAllMocks()
  jest.mocked(findOwnedPhrase).mockResolvedValueOnce(phrase)
  const { result } = await renderHook(() => useWordAnalysis('owner'))
  await act(async () => result.current.analyzeWord('Ik  heb er zin in'))
  expect(result.current.ownedPhrase).toEqual(phrase)
  expect(lookupPublishedMeanings).not.toHaveBeenCalled()
  expect(wordService.analyzeWord).not.toHaveBeenCalled()
})

it('ignores double taps and drops late results after the input changes', async () => {
  const one = {
    lemma: 'overleden',
    partOfSpeech: 'adjective',
    translations: { en: 'deceased', ru: 'покойный' },
  }
  const two = {
    lemma: 'overlijden',
    partOfSpeech: 'verb',
    translations: { en: 'to pass away', ru: 'скончаться' },
  }
  const service = jest.mocked(wordService.analyzeWord)
  service.mockClear()
  let fail!: (error: Error) => void
  service
    .mockResolvedValueOnce({ success: true, choices: [one, two] })
    .mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          fail = reject
        })
    )
  const { result } = await renderHook(() => useWordAnalysis())
  await act(async () => result.current.analyzeWord('overleden'))
  const choice = result.current.choices[0]
  let request!: Promise<void>
  await act(async () => {
    request = result.current.analyzeWord('overleden', false, choice)
    await result.current.analyzeWord('overleden', false, choice)
  })
  expect(service).toHaveBeenCalledTimes(2)
  expect(result.current.selectedChoice).toEqual(one)
  await act(async () => result.current.clearAnalysis())
  await act(async () => {
    fail(new Error('late'))
    await request
  })
  expect(result.current.analysisError).toBeNull()
  expect(result.current.selectedChoice).toBeUndefined()
  expect(result.current.choices).toHaveLength(0)
})
