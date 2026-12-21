import { FunctionsHttpError } from '@supabase/supabase-js'
import { requireWordAnalysisAccess } from './actions'
import { createClient } from '@/lib/supabase/client'
import { recordAnalysisHistory } from '@/features/history/analysis-history'
import {
  analyzeWordVariant,
  analyzeWordWithAi,
  findWordImages,
  getNextImageOffset,
} from './analysis-client'
import type { WordAnalysis } from './analysis-contract'

jest.mock('./actions', () => ({
  requireWordAnalysisAccess: jest.fn(),
}))

const mockInvoke = jest.fn()

jest.mock('@/lib/supabase/client', () => ({
  createClient: jest.fn(() => ({
    functions: { invoke: mockInvoke },
  })),
}))

jest.mock('@/features/history/analysis-history', () => ({
  recordAnalysisHistory: jest.fn(),
}))

const analysisResponse = {
  success: true,
  data: {
    dutch_original: 'Het huis',
    dutch_lemma: 'huis',
    part_of_speech: 'noun',
    article: 'het',
    translations: { en: ['house'] },
    examples: [{ nl: 'Dit is mijn huis.', en: 'This is my house.' }],
  },
}

describe('analysis client', () => {
  beforeEach(() => {
    mockInvoke.mockReset()
    jest.mocked(requireWordAnalysisAccess).mockReset()
  })

  test('requires an explicit cache confirmation marker for a single meaning', async () => {
    const choices = [
      {
        lemma: 'huis',
        partOfSpeech: 'noun',
        article: 'het',
        translations: { en: 'house', ru: 'дом' },
      },
    ]
    const meta = { source: 'cache', cache_strategy: 'meaning_confirmation' }
    jest.mocked(recordAnalysisHistory).mockClear()
    mockInvoke
      .mockResolvedValueOnce({ data: { success: true, choices } })
      .mockResolvedValueOnce({ data: { success: true, choices, meta } })
    await expect(analyzeWordVariant('owner', 'huis', false)).rejects.toThrow(
      'incomplete'
    )
    await expect(analyzeWordVariant('owner', 'huis', false)).resolves.toEqual({
      kind: 'choices',
      choices,
    })
    expect(recordAnalysisHistory).not.toHaveBeenCalled()
    expect(mockInvoke).toHaveBeenCalledTimes(2)
  })

  test('shows a safe retry message after malformed discovery without an automatic retry', async () => {
    mockInvoke.mockResolvedValueOnce({
      error: new FunctionsHttpError({
        status: 502,
        json: async () => ({
          code: 'invalid_word_variants',
          error: 'internal detail',
        }),
      }),
    })
    await expect(analyzeWordVariant('owner', 'huis', false)).rejects.toThrow(
      'Could not load word meanings. Try again in 10 seconds.'
    )
    expect(mockInvoke).toHaveBeenCalledTimes(1)
  })

  test('analyzes a word and records successful history', async () => {
    mockInvoke.mockResolvedValue({ data: analysisResponse, error: null })

    const result = await analyzeWordWithAi('user-1', 'huis', true)

    expect(createClient).toHaveBeenCalledTimes(1)
    expect(mockInvoke).toHaveBeenCalledWith('gemini-handler', {
      body: { word: 'huis', forceRefresh: true },
    })
    expect(result.analysis.dutchLemma).toBe('huis')
    expect(recordAnalysisHistory).toHaveBeenCalledWith('user-1', 'huis', result)
  })

  test('requests and parses a page of image options', async () => {
    mockInvoke.mockResolvedValue({
      data: {
        images: [{ url: 'https://picsum.photos/house', alt: 'House' }],
      },
      error: null,
    })
    const analysis = {
      partOfSpeech: 'noun',
      translations: { en: ['house'] },
      examples: [
        { nl: 'Mijn huis.', en: 'My house.', ru: 'Мой дом.' },
        { nl: 'Een huis.', en: 'A house.' },
      ],
    } as WordAnalysis

    await expect(findWordImages(analysis, 6)).resolves.toEqual([
      { url: 'https://picsum.photos/house', alt: 'House' },
    ])
    expect(requireWordAnalysisAccess).toHaveBeenCalledTimes(1)
    expect(mockInvoke).toHaveBeenCalledWith('get-multiple-images', {
      body: {
        englishTranslation: 'house',
        partOfSpeech: 'noun',
        examples: [
          { nl: 'Mijn huis.', en: 'My house.', ru: 'Мой дом.' },
          { nl: 'Een huis.', en: 'A house.' },
        ],
        count: 6,
        offset: 6,
      },
    })
    expect(getNextImageOffset(6)).toBe(12)
  })

  test('exposes invocation errors without writing history', async () => {
    mockInvoke.mockResolvedValue({
      data: null,
      error: new Error('Service unavailable'),
    })

    await expect(analyzeWordWithAi('user-1', 'huis')).rejects.toThrow(
      'Service unavailable'
    )
    expect(recordAnalysisHistory).not.toHaveBeenCalled()
  })
})

test('refuses provider and image calls when the respective access checks reject', async () => {
  jest
    .mocked(requireWordAnalysisAccess)
    .mockRejectedValue(new Error('Full access required'))
  await expect(analyzeWordWithAi('user-1', 'huis')).rejects.toThrow(
    'Full access required'
  )
  await expect(findWordImages({} as WordAnalysis)).rejects.toThrow(
    'Full access required'
  )
  expect(mockInvoke).not.toHaveBeenCalled()
})
