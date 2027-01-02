import * as Sentry from '@sentry/react-native'
import { FunctionsClient } from '@supabase/functions-js'
import { FunctionsHttpError } from '@supabase/supabase-js'
import { createSupabaseFetch } from '../supabaseFetch'
import { API_CONFIG } from '@/constants/AppConfig'
import { collectionService, supabase, wordService } from '../supabase'
import { ErrorCategory, ErrorSeverity, NetworkError } from '@/types/ErrorTypes'
import { assertNetworkConnection } from '@/utils/network'
import { logSupabaseError, logWarning } from '@/utils/logger'

// Keep the SDK error classes identical to those returned by FunctionsClient.
jest.unmock('@supabase/supabase-js')
jest.mock('@/lib/supabaseClient')
jest.mock('@/utils/network', () => ({
  assertNetworkConnection: jest.fn(),
}))
jest.mock('@/utils/logger', () => ({
  logSupabaseError: jest.fn(),
  logWarning: jest.fn(),
}))

interface SupabaseFunctionsMock {
  functions: {
    invoke: jest.Mock
  }
}

const mockedAssertNetworkConnection =
  assertNetworkConnection as jest.MockedFunction<typeof assertNetworkConnection>
const COLLECTION_ID = 'collection-id'
const USER_ID = 'user-id'
const SERVER_WORD_ID = 'server-word-id'

const getSupabaseFunctionsMock = (): SupabaseFunctionsMock =>
  supabase as unknown as SupabaseFunctionsMock

const createFunctionsHttpError = (
  status: number,
  body: Record<string, unknown>
): FunctionsHttpError =>
  new FunctionsHttpError({
    status,
    json: jest.fn().mockResolvedValue(body),
  })

describe('wordService duplicate handling', () => {
  const DUTCH_LEMMA = 'huis'
  const SEMANTIC_DUPLICATE_MESSAGE =
    'duplicate key value violates unique constraint "idx_words_semantic_unique"'

  beforeEach(() => {
    jest.clearAllMocks()
    mockedAssertNetworkConnection.mockResolvedValue(undefined)
  })

  it('should match mixed-case semantic duplicates when article is empty in DB', async () => {
    const result = {
      data: [
        {
          word_id: SERVER_WORD_ID,
          dutch_lemma: 'HUIS',
          collection_id: COLLECTION_ID,
          part_of_speech: null,
          article: '',
        },
      ],
      error: null,
    }
    const is = jest.fn().mockResolvedValue(result)
    const ilike = jest.fn().mockReturnValue({ is })
    const selectChain = {
      eq: jest.fn().mockReturnValue({ ilike }),
    }

    ;(supabase.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue(selectChain),
    })

    const existingWord = await wordService.checkWordExists(
      USER_ID,
      DUTCH_LEMMA,
      undefined,
      undefined
    )

    expect(existingWord).toEqual(
      expect.objectContaining({ word_id: SERVER_WORD_ID })
    )
    expect(ilike).toHaveBeenCalledWith('dutch_lemma', DUTCH_LEMMA)
    expect(is).toHaveBeenCalledWith('deleted_at', null)
  })

  it('should escape ILIKE wildcards in the active semantic identity lookup', async () => {
    const is = jest.fn().mockResolvedValue({ data: [], error: null })
    const ilike = jest.fn().mockReturnValue({ is })
    ;(supabase.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({
        eq: jest.fn().mockReturnValue({ ilike }),
      }),
    })
    await wordService.checkWordExists(USER_ID, '%Huis_')
    expect(ilike).toHaveBeenCalledWith('dutch_lemma', '\\%huis\\_')
  })

  it('should find a pre-analysis duplicate by exact escaped lemma', async () => {
    const existingWord = {
      word_id: SERVER_WORD_ID,
      dutch_lemma: '%Huis_',
      collection_id: COLLECTION_ID,
      part_of_speech: 'noun',
      article: 'het',
    }
    const limit = jest.fn().mockResolvedValue({
      data: [existingWord],
      error: null,
    })
    const is = jest.fn().mockReturnValue({ limit })
    const ilike = jest.fn().mockReturnValue({ is })
    const eq = jest.fn().mockReturnValue({ ilike })

    ;(supabase.from as jest.Mock).mockReturnValue({
      select: jest.fn().mockReturnValue({ eq }),
    })

    await expect(
      wordService.findWordByLemma(USER_ID, '  %Huis_  ')
    ).resolves.toEqual(existingWord)
    expect(mockedAssertNetworkConnection).toHaveBeenCalledTimes(1)
    expect(eq).toHaveBeenCalledWith('user_id', USER_ID)
    expect(ilike).toHaveBeenCalledWith('dutch_lemma', '\\%huis\\_')
    expect(is).toHaveBeenCalledWith('deleted_at', null)
    expect(limit).toHaveBeenCalledWith(1)
  })

  it('should downgrade semantic duplicate import error to warning-level Sentry message', async () => {
    const duplicateError = {
      code: '23505',
      message: SEMANTIC_DUPLICATE_MESSAGE,
      details: 'Key already exists',
    }

    ;(supabase.rpc as jest.Mock).mockResolvedValue({
      data: null,
      error: duplicateError,
    })

    await expect(
      wordService.importWordsToCollection(COLLECTION_ID, [
        { dutch_lemma: DUTCH_LEMMA },
      ])
    ).rejects.toMatchObject({
      message: SEMANTIC_DUPLICATE_MESSAGE,
      code: '23505',
      sentryHandled: true,
    })

    expect(logWarning).toHaveBeenCalledWith(
      'Semantic duplicate skipped during word import',
      expect.objectContaining({
        operation: 'importWordsToCollection',
        collectionId: COLLECTION_ID,
      })
    )
    expect(logSupabaseError).not.toHaveBeenCalled()
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Semantic duplicate skipped during import RPC',
      expect.objectContaining({
        level: 'warning',
        tags: expect.objectContaining({
          import_error_type: 'semantic_duplicate',
        }),
      })
    )
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it('should capture import access denial as one warning and return safe message', async () => {
    const accessDeniedError = {
      code: 'P0001',
      message: 'Collection not found or access denied [P0001]',
      details: 'Import blocked by policy',
    }

    ;(supabase.rpc as jest.Mock).mockResolvedValue({
      data: null,
      error: accessDeniedError,
    })

    await expect(
      wordService.importWordsToCollection(COLLECTION_ID, [
        { dutch_lemma: DUTCH_LEMMA },
      ])
    ).rejects.toMatchObject({
      message:
        'Unable to import words into the selected collection. Please verify access and try again.',
      code: 'P0001',
      sentryHandled: true,
      isImportAccessError: true,
    })

    expect(logSupabaseError).not.toHaveBeenCalled()
    expect(Sentry.captureMessage).toHaveBeenCalledWith(
      'Import blocked by access policy',
      expect.objectContaining({
        level: 'warning',
        tags: expect.objectContaining({
          import_error_type: 'access_denied',
        }),
      })
    )
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it('should rely on logSupabaseError capture for non-duplicate import errors', async () => {
    const genericError = {
      code: 'PGRST204',
      message: 'Database error',
      details: 'Something failed',
    }

    ;(supabase.rpc as jest.Mock).mockResolvedValue({
      data: null,
      error: genericError,
    })

    await expect(
      wordService.importWordsToCollection(COLLECTION_ID, [
        { dutch_lemma: DUTCH_LEMMA },
      ])
    ).rejects.toMatchObject({
      message: 'Database error',
      code: 'PGRST204',
      sentryHandled: true,
    })

    expect(Sentry.captureException).toHaveBeenCalledTimes(1)
  })
})

describe('soft delete services', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockedAssertNetworkConnection.mockResolvedValue(undefined)
  })

  it('should preserve a word tombstone instead of hard deleting it', async () => {
    const eq = jest.fn().mockResolvedValue({ error: null })
    const update = jest.fn().mockReturnValue({ eq })
    ;(supabase.from as jest.Mock).mockReturnValue({ update })

    await wordService.deleteWord('word-id')

    expect(update).toHaveBeenCalledWith({
      deleted_at: expect.any(String),
    })
    expect(eq).toHaveBeenCalledWith('word_id', 'word-id')
  })

  it('should tombstone collection words before deleting the collection', async () => {
    const wordsUserEq = jest.fn().mockResolvedValue({ error: null })
    const wordsCollectionEq = jest.fn().mockReturnValue({ eq: wordsUserEq })
    const wordsUpdate = jest.fn().mockReturnValue({
      setHeader: jest.fn().mockReturnThis(),
      eq: wordsCollectionEq,
    })
    const collectionUserEq = jest.fn().mockResolvedValue({ error: null })
    const collectionIdEq = jest.fn().mockReturnValue({ eq: collectionUserEq })
    const collectionDelete = jest.fn().mockReturnValue({ eq: collectionIdEq })

    ;(supabase.from as jest.Mock).mockImplementation((tableName: string) =>
      tableName === 'words'
        ? { update: wordsUpdate }
        : { delete: collectionDelete }
    )

    await collectionService.deleteCollection(COLLECTION_ID, USER_ID)

    expect(wordsUpdate).toHaveBeenCalledWith({
      deleted_at: expect.any(String),
    })
    expect(wordsCollectionEq).toHaveBeenCalledWith(
      'collection_id',
      COLLECTION_ID
    )
    expect(wordsUserEq).toHaveBeenCalledWith('user_id', USER_ID)
    expect(collectionDelete).toHaveBeenCalled()
  })
})

describe('wordService analyzeWord Edge Function error handling', () => {
  const INVALID_WORD_MESSAGE =
    'Invalid word input. Please provide a valid Dutch word.'
  const GEMINI_API_ERROR = 'Gemini API error'

  beforeEach(() => {
    jest.useFakeTimers()
    jest.clearAllMocks()
    mockedAssertNetworkConnection.mockResolvedValue(undefined)
    getSupabaseFunctionsMock().functions = {
      invoke: jest.fn(),
    }
  })

  afterEach(() => {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  })

  const choice = {
    resolveVariants: true,
    selectedVariant: { lemma: 'overlijden', partOfSpeech: 'verb' },
  }

  it.each([
    ['initial lookup', {}],
    ['variant discovery', { resolveVariants: true }],
    ['selected meaning', choice],
    ['forced refresh', { forceRefresh: true }],
  ] as const)(
    'dispatches %s only once until an explicit retry',
    async (_, options) => {
      const base = 'https://qa.example.invalid'
      const reply = { success: true, data: { dutch_lemma: 'overlijden' } }
      const transport = jest
        .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
        .mockRejectedValueOnce(new TypeError('Network request failed'))
        .mockResolvedValueOnce(
          new Response(JSON.stringify(reply), {
            headers: { 'Content-Type': 'application/json' },
          })
        )
      const sdk = new FunctionsClient(`${base}/functions/v1`, {
        customFetch: createSupabaseFetch(base, transport),
      })
      getSupabaseFunctionsMock().functions.invoke.mockImplementation(
        sdk.invoke.bind(sdk)
      )

      const failure = expect(
        wordService.analyzeWord('overleden', options)
      ).rejects.toMatchObject({
        category: ErrorCategory.NETWORK,
      })
      await jest.advanceTimersByTimeAsync(API_CONFIG.EDGE_FUNCTION_TIMEOUT_MS)
      await failure
      expect(transport).toHaveBeenCalledTimes(1)
      await expect(
        wordService.analyzeWord('overleden', options)
      ).resolves.toEqual(reply)
      expect(transport).toHaveBeenCalledTimes(2)
      for (const [, init] of transport.mock.calls) {
        expect(JSON.parse(String(init?.body))).toMatchObject({
          word: 'overleden',
          ...options,
        })
      }
    }
  )

  it('still times out a stalled meaning without resending the request', async () => {
    const { invoke } = getSupabaseFunctionsMock().functions
    invoke.mockReturnValue(new Promise(() => {}))
    const failure = expect(
      wordService.analyzeWord('overleden', choice)
    ).rejects.toMatchObject({
      category: ErrorCategory.NETWORK,
    })
    await jest.advanceTimersByTimeAsync(
      API_CONFIG.EDGE_FUNCTION_TIMEOUT_MS + 5000
    )
    await failure
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('keeps the submitted phrase out of analysis breadcrumbs and exception extras', async () => {
    const phrase = 'een persoonlijke zin'
    const { invoke } = getSupabaseFunctionsMock().functions
    invoke
      .mockRejectedValueOnce(new Error('Unexpected error'))
      .mockResolvedValueOnce({ data: { success: true }, error: null })
    await expect(wordService.analyzeWord(phrase)).rejects.toThrow()
    await wordService.analyzeWord(phrase)
    expect(Sentry.captureException).toHaveBeenCalled()
    expect(
      JSON.stringify(jest.mocked(Sentry.captureException).mock.calls)
    ).not.toContain(phrase)
    expect(
      JSON.stringify(jest.mocked(Sentry.addBreadcrumb).mock.calls)
    ).not.toContain(phrase)
  })

  it('should classify Edge Function 400 invalid input as validation without Sentry exception capture', async () => {
    getSupabaseFunctionsMock().functions.invoke.mockResolvedValue({
      data: null,
      error: createFunctionsHttpError(400, {
        success: false,
        error: INVALID_WORD_MESSAGE,
      }),
    })

    await expect(
      wordService.analyzeWord('opstaan/slapen')
    ).rejects.toMatchObject({
      name: 'ValidationError',
      category: ErrorCategory.VALIDATION,
      severity: ErrorSeverity.INFO,
      field: 'word',
      message: INVALID_WORD_MESSAGE,
      userMessage: INVALID_WORD_MESSAGE,
      isRetryable: false,
    })

    expect(getSupabaseFunctionsMock().functions.invoke).toHaveBeenCalledTimes(1)
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it('should keep expected offline preflight failures out of Sentry exception capture', async () => {
    const offlineError = new NetworkError(
      'Internet not reachable',
      'Cannot reach the internet. Please check your connection.',
      undefined,
      {
        networkState: {
          isConnected: true,
          isInternetReachable: false,
        },
      }
    )
    mockedAssertNetworkConnection.mockRejectedValueOnce(offlineError)

    await expect(wordService.analyzeWord('huis')).rejects.toMatchObject({
      name: 'NetworkError',
      category: ErrorCategory.NETWORK,
      severity: ErrorSeverity.WARNING,
      message: 'Internet not reachable',
      isRetryable: true,
    })

    expect(getSupabaseFunctionsMock().functions.invoke).not.toHaveBeenCalled()
    expect(Sentry.captureException).not.toHaveBeenCalled()
  })

  it.each([
    [
      502,
      'invalid_word_variants',
      'Could not load word meanings. Try again in 10 seconds.',
    ],
    [
      409,
      'analysis_in_progress',
      'Analysis is already in progress. Try again in 10 seconds.',
    ],
    [502, 'unrelated', 'Word analysis failed. Please try again.'],
  ] as const)(
    'handles %s %s without automatic retries',
    async (status, code, userMessage) => {
      const { invoke } = getSupabaseFunctionsMock().functions
      invoke.mockResolvedValue({
        data: null,
        error: createFunctionsHttpError(status, {
          code,
          error: 'internal detail',
        }),
      })
      await expect(
        wordService.analyzeWord('schuchterheid')
      ).rejects.toMatchObject({
        userMessage,
        isRetryable: false,
        statusCode: status,
      })
      expect(invoke).toHaveBeenCalledTimes(1)
    }
  )

  it('should keep Edge Function 500 failures as captured server errors', async () => {
    getSupabaseFunctionsMock().functions.invoke.mockResolvedValue({
      data: null,
      error: createFunctionsHttpError(500, {
        success: false,
        error: GEMINI_API_ERROR,
      }),
    })

    await expect(wordService.analyzeWord('huis')).rejects.toMatchObject({
      name: 'ServerError',
      category: ErrorCategory.SERVER,
      severity: ErrorSeverity.ERROR,
      message: GEMINI_API_ERROR,
      userMessage: 'Word analysis failed. Please try again.',
      isRetryable: false,
      statusCode: 500,
    })

    expect(Sentry.captureException).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'ServerError',
        message: GEMINI_API_ERROR,
      }),
      expect.objectContaining({
        tags: expect.objectContaining({
          operation: 'analyzeWord',
          errorCategory: ErrorCategory.SERVER,
          severity: ErrorSeverity.ERROR,
        }),
        level: 'error',
      })
    )
  })
})

test('permits explicit personal analysis while following reads are enabled', async () => {
  jest.clearAllMocks()
  process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED = 'true'
  process.env.EXPO_PUBLIC_DICTIONARY_FOLLOWING_ENABLED = 'true'
  const reply = {
    success: true,
    data: { dutch_lemma: 'huis', translations: { en: ['house'] } },
  }
  getSupabaseFunctionsMock().functions.invoke.mockResolvedValueOnce({
    data: reply,
    error: null,
  })
  mockedAssertNetworkConnection.mockResolvedValue(undefined)
  try {
    await expect(wordService.analyzeWord('huis')).resolves.toEqual(reply)
    expect(assertNetworkConnection).toHaveBeenCalled()
    expect(getSupabaseFunctionsMock().functions.invoke).toHaveBeenCalledTimes(1)
  } finally {
    delete process.env.EXPO_PUBLIC_DICTIONARY_CONTENT_ENABLED
    delete process.env.EXPO_PUBLIC_DICTIONARY_FOLLOWING_ENABLED
  }
})
