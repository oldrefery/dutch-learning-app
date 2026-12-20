import userEvent from '@testing-library/user-event'
import { act, fireEvent, render, screen } from '@testing-library/react'
import {
  createReviewFlow,
  reconcileReviewHistory,
  type ReviewFlowHistoryEntry,
} from '@woordenaar/domain'
import { recordLessonStep } from '@/features/collections/FirstLesson'
import { ReviewWorkspace } from './ReviewWorkspace'
import { getReviewMistakeWords } from './ReviewMistakes'
import { ReviewDetails } from './ReviewDetails'
import { makeData, makeWord, successfulResult } from './__fixtures__/session'
import { submitReviewAssessment } from './actions'
import { loadReviewWordDetails } from './details-action'
import { submitReviewCorrection } from './correction-actions'
import { loadReviewCorrectionState } from './correction-refresh'
import { useWebSettings } from '@/features/settings/useWebSettings'
import { DEFAULT_WEB_SETTINGS } from '@/features/settings/settings-storage'
import { reanalyzeWord } from '@/features/words/actions'
import type { WordDetail } from '@/features/words/word-detail'
import type { ReviewSubmissionResult } from './types'
import type { ReviewQuestionPayload } from './session-questions'

const router = { refresh: jest.fn() }
jest.mock('next/navigation', () => ({ useRouter: () => router }))

jest.mock('@/features/collections/FirstLesson', () => ({
  recordLessonStep: jest.fn(),
}))
jest.mock('./actions', () => ({ submitReviewAssessment: jest.fn() }))
jest.mock('./correction-actions', () => ({ submitReviewCorrection: jest.fn() }))
jest.mock('./correction-refresh', () => ({
  loadReviewCorrectionState: jest.fn(),
}))
jest.mock('./details-action', () => ({ loadReviewWordDetails: jest.fn() }))
jest.mock('@/features/words/actions', () => ({ reanalyzeWord: jest.fn() }))
jest.mock('@/features/settings/useWebSettings', () => ({
  useWebSettings: jest.fn(),
}))

const persist = jest.mocked(submitReviewAssessment)
const details = jest.mocked(loadReviewWordDetails)
const reanalyze = jest.mocked(reanalyzeWord)
const update = jest.fn()
const renderWorkspace = (data = makeData(), userId = 'test-user') =>
  render(
    <ReviewWorkspace
      canUseAi
      data={data}
      userId={userId}
      initialScope="all-due"
      initialCollectionId={null}
    />
  )
const start = async () => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: /Start ·/ }))
    await jest.advanceTimersByTimeAsync(0)
  })
}
const flush = async () => {
  await act(async () => {})
}
const tick = (ms: number) =>
  act(() => {
    jest.advanceTimersByTime(ms)
  })
const makeWordDetail = (overrides: Partial<WordDetail> = {}): WordDetail => ({
  ...makeWord('word-1', 'house'),
  analysisNotes: null,
  antonyms: [],
  conjugation: null,
  createdAt: '2026-09-06',
  examples: [],
  expressionType: null,
  isExpression: false,
  isIrregular: false,
  isReflexive: false,
  isSeparable: false,
  plural: null,
  prefixPart: null,
  preposition: null,
  register: null,
  rootVerb: null,
  synonyms: [],
  translations: { en: ['house'], ru: ['дом'] },
  updatedAt: null,
  usageNotes: null,
  ...overrides,
})

const makeFollowingWordDetail = () =>
  makeWordDetail({
    dictionary: {
      protocolVersion: 2,
      contentVersion: '9',
      source: 'following',
      mode: 'follow',
      reference: null,
      adoptedRevisionId: null,
      headSequence: '10',
      watermark: '10',
      cefr: { level: null, status: 'unknown', confidence: null },
    },
  })

beforeEach(() => {
  router.refresh.mockReset()
  jest.useFakeTimers().setSystemTime(new Date('2026-09-06T12:00:00Z'))
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    value: false,
  })
  persist
    .mockReset()
    .mockImplementation(async input => successfulResult(input.wordId))
  details
    .mockReset()
    .mockResolvedValue({ status: 'error', message: 'Details unavailable' })
  reanalyze.mockReset().mockResolvedValue({
    status: 'success',
    message: 'Fresh analysis saved. Learning progress was preserved.',
  })
  jest.mocked(submitReviewCorrection).mockReset()
  jest.mocked(loadReviewCorrectionState).mockReset()
  jest.mocked(useWebSettings).mockReturnValue({
    isHydrated: true,
    settings: DEFAULT_WEB_SETTINGS,
    update,
  })
})

it('applies owner preferences before enabling setup and never overwrites the first deliberate mode choice', async () => {
  const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime })
  update.mockClear()
  const settings = {
    ...DEFAULT_WEB_SETTINGS,
    lastSelectedReviewMode: 'meaning-recall' as const,
    manualRecognition: true,
  }
  jest
    .mocked(useWebSettings)
    .mockReturnValue({ isHydrated: false, settings, update })
  const data = makeData()
  const view = renderWorkspace(data)
  const recognition = screen.getByRole('radio', { name: /^Recognition/ })
  expect(recognition).toBeDisabled()
  expect(screen.getByRole('radio', { name: /^One collection/ })).toBeDisabled()
  expect(screen.getByRole('button', { name: /Start ·/ })).toBeDisabled()
  expect(
    screen.getByLabelText('Rate correct recognition answers manually')
  ).toBeDisabled()
  await user.click(recognition)
  expect(update).not.toHaveBeenCalled()
  jest
    .mocked(useWebSettings)
    .mockReturnValue({ isHydrated: true, settings, update })
  const props = {
    canUseAi: true,
    data,
    userId: 'test-user',
    initialScope: 'all-due' as const,
    initialCollectionId: null,
  }
  view.rerender(<ReviewWorkspace {...props} />)
  expect(screen.getByRole('radio', { name: /^Meaning recall/ })).toBeChecked()
  expect(recognition).toBeEnabled()
  expect(
    screen.getByLabelText('Rate correct recognition answers manually')
  ).toBeChecked()
  await user.click(recognition)
  expect(recognition).toBeChecked()
  view.rerender(<ReviewWorkspace {...props} />)
  expect(recognition).toBeChecked()
  expect(update).toHaveBeenCalledWith({ lastSelectedReviewMode: 'recognition' })
})

it('waits for a boundary refresh and starts with content received during the previous session', async () => {
  const data = { ...makeData(), dictionaryContentEnabled: true }
  const view = renderWorkspace(data)
  fireEvent.click(screen.getByRole('radio', { name: /Meaning recall/ }))
  await start()
  const original = screen.getByRole('heading', { level: 1 }).textContent
  const updated = {
    ...data,
    words: data.words.map(word => ({ ...word, dutchLemma: 'updated content' })),
  }
  view.rerender(
    <ReviewWorkspace
      canUseAi
      data={updated}
      userId="test-user"
      initialScope="all-due"
      initialCollectionId={null}
    />
  )
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(original!)
  let finishRefresh!: () => void
  router.refresh.mockImplementationOnce(
    () =>
      new Promise<void>(resolve => {
        finishRefresh = resolve
      })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Exit review' }))
  expect(screen.getByRole('button', { name: /Preparing/ })).toBeDisabled()
  await act(async () => finishRefresh())
  await start()
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
    'updated content'
  )
})
afterEach(() => {
  jest.useRealTimers()
})

async function openCorrectionHistory() {
  renderWorkspace({ ...makeData(), correctionsAvailable: true })
  await start()
  fireEvent.click(screen.getByRole('button', { name: /house/ }))
  await flush()
  tick(600)
  fireEvent.click(screen.getByRole('button', { name: 'Previous word' }))
}

test('changing a history rating updates its label without submitting another review', async () => {
  jest.mocked(submitReviewCorrection).mockImplementation(async input => ({
    status: 'success',
    correctionId: input.correctionId,
    eventId: input.eventId,
    acceptedRevision: 1,
    effectiveRevision: 1,
    assessment: input.assessment,
    update: {
      ...successfulResult(input.wordId).update,
      repetitionCount: 0,
      intervalDays: 0,
    },
  }))
  await openCorrectionHistory()
  fireEvent.click(screen.getByRole('button', { name: 'Full details' }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Change to Again' }))
  await flush()
  expect(screen.getByText(/Previously reviewed/)).toHaveTextContent('again')
  expect(screen.getByRole('button', { name: 'Change to Again' })).toBeDisabled()
  expect(
    screen.getByText('Assessment corrected. No extra review was added.')
  ).toBeInTheDocument()
  expect(persist).toHaveBeenCalledTimes(1)
  expect(details).toHaveBeenCalledTimes(2)
  fireEvent.click(
    screen.getByRole('button', { name: 'Return to current question' })
  )
  expect(screen.queryByText(/Assessment corrected/)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Previous word' }))
  expect(screen.getByText(/Assessment corrected/)).toBeInTheDocument()
})

test('uncertain corrections expose only same-edit retry and block new answers', async () => {
  jest.mocked(submitReviewCorrection).mockRejectedValue(new Error('Offline'))
  await openCorrectionHistory()
  fireEvent.click(screen.getByRole('button', { name: 'Change to Hard' }))
  await flush()
  const original = jest.mocked(submitReviewCorrection).mock.calls[0][0]
  expect(
    screen.queryByRole('button', { name: 'Keep server version' })
  ).not.toBeInTheDocument()
  fireEvent.click(
    screen.getByRole('button', { name: 'Return to current question' })
  )
  expect(screen.getByRole('button', { name: /\btree\b/ })).toBeDisabled()
  fireEvent.keyDown(document.body, { key: '2' })
  expect(persist).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'Retry same correction' }))
  await flush()
  expect(jest.mocked(submitReviewCorrection).mock.calls[1][0]).toBe(original)
})

test('late reconciliation notices belong only to the corrected history event', async () => {
  jest.mocked(submitReviewCorrection).mockResolvedValue({
    status: 'conflict',
    message: 'Changed on another device',
  })
  jest.mocked(loadReviewCorrectionState).mockImplementation(async input => ({
    status: 'success',
    ...input,
    correctionsAvailable: true,
    progress: successfulResult(input.wordId).update,
    event: { assessment: 'easy', revision: 2 },
  }))
  await openCorrectionHistory()
  fireEvent.click(screen.getByRole('button', { name: 'Change to Again' }))
  await flush()
  fireEvent.click(
    screen.getByRole('button', { name: 'Return to current question' })
  )
  fireEvent.click(screen.getByRole('button', { name: 'Keep server version' }))
  await flush()
  const notice = /Your requested again edit was not confirmed/
  expect(screen.queryByText(notice)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: /\btree\b/ }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: /^Good ·/ }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Previous word' }))
  expect(screen.queryByText(notice)).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Previous word' }))
  expect(screen.getByText(notice)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Full details' }))
  await flush()
  expect(screen.getByText(notice)).toBeInTheDocument()
  expect(persist).toHaveBeenCalledTimes(2)
})

test('conflict requires Keep server version and refreshes the effective rating', async () => {
  jest.mocked(submitReviewCorrection).mockResolvedValue({
    status: 'conflict',
    message: 'Changed on another device',
  })
  jest.mocked(loadReviewCorrectionState).mockImplementation(async input => ({
    status: 'success',
    userId: input.userId,
    wordId: input.wordId,
    eventId: input.eventId,
    correctionsAvailable: true,
    progress: successfulResult(input.wordId).update,
    event: { assessment: 'easy', revision: 2 },
  }))
  await openCorrectionHistory()
  fireEvent.click(screen.getByRole('button', { name: 'Change to Again' }))
  await flush()
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Changed on another device'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Keep server version' }))
  await flush()
  expect(screen.getByText(/Previously reviewed/)).toHaveTextContent('easy')
  expect(
    screen.queryByRole('button', { name: 'Change to Good' })
  ).not.toBeInTheDocument()
  expect(
    screen.getByText(/Your requested again edit was not confirmed/)
  ).toBeInTheDocument()
  expect(persist).toHaveBeenCalledTimes(1)
})

test.each(['light', 'dark'])(
  'fast review and read-only history render in %s theme',
  async theme => {
    document.documentElement.dataset.theme = theme
    renderWorkspace()
    await start()
    expect(screen.getByRole('button', { name: 'Exit review' })).toHaveAttribute(
      'aria-label',
      'Exit review'
    )
    expect(screen.getByRole('button', { name: 'Full details' })).toBeEnabled()
    fireEvent.click(screen.getByRole('button', { name: /house/ }))
    await flush()
    expect(screen.getByText('Correct · Saved')).toBeInTheDocument()
    tick(600)
    expect(
      screen.getByRole('heading', { name: 'woord-word-2' })
    ).toBeInTheDocument()
    expect(screen.getByLabelText('Review content')).toHaveFocus()
    fireEvent.click(screen.getByRole('button', { name: 'Previous word' }))
    expect(screen.getByText(/Previously reviewed/)).toHaveTextContent('good')
    fireEvent.click(
      screen.getByRole('button', { name: 'Return to current question' })
    )
    expect(
      screen.getByRole('heading', { name: 'woord-word-2' })
    ).toBeInTheDocument()
    expect(persist).toHaveBeenCalledTimes(1)
  }
)

test('recognition choices show Russian translations below their English meanings', async () => {
  renderWorkspace(
    makeData([
      makeWord('word-1', 'house', {
        translations: { en: ['house'], ru: ['дом'] },
      }),
      makeWord('word-2', 'tree', {
        translations: { en: ['tree'], ru: ['дерево'] },
      }),
      makeWord('word-3', 'street', {
        translations: { en: ['street'], ru: ['улица'] },
      }),
    ])
  )
  await start()

  expect(screen.getByRole('button', { name: /house.*дом/ })).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: /tree.*дерево/ })
  ).toBeInTheDocument()
})

test('meaning recall shows the Russian translation with its revealed answer', async () => {
  renderWorkspace(
    makeData([
      makeWord('word-1', 'house', {
        translations: { en: ['house'], ru: ['дом'] },
      }),
    ])
  )
  await start()
  fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))

  expect(screen.getByText('house')).toBeInTheDocument()
  expect(screen.getByText('дом')).toBeInTheDocument()
})

test('meaning recall shows a mnemonic only after revealing the answer', async () => {
  const description = /a black sheep stands apart/i
  renderWorkspace(
    makeData([
      makeWord('word-1', 'the black sheep', {
        dutchLemma: 'het zwarte schaap',
        article: 'het',
      }),
    ])
  )

  await start()
  expect(screen.queryByRole('img', { name: description })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
  expect(screen.getByRole('img', { name: description })).toBeVisible()
})

test('meaning recall reveals only the chosen illustration for an expression', async () => {
  const host = 'https://test.supabase.co'
  const environment = jest.replaceProperty(process, 'env', {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: host,
  })
  try {
    const imageUrl = `${host}/storage/v1/object/public/word-illustrations/${'a'.repeat(64)}.png`
    renderWorkspace(
      makeData([
        makeWord('word-1', 'the black sheep', {
          dutchLemma: 'het zwarte schaap',
          article: 'het',
          imageUrl,
        }),
      ])
    )

    await start()
    expect(screen.queryByRole('img')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
    expect(screen.getByRole('img')).toHaveAttribute('src', imageUrl)
  } finally {
    environment.restore()
  }
})

test('wrong answer loads full details and Continue records only Again', async () => {
  renderWorkspace()
  await start()
  fireEvent.click(screen.getByRole('button', { name: /\btree\b/ }))
  await flush()
  expect(details).toHaveBeenCalledWith({
    userId: 'test-user',
    wordId: 'word-1',
  })
  expect(screen.getByRole('alert')).toHaveTextContent('Details unavailable')
  expect(persist).not.toHaveBeenCalled()
  expect(
    screen.queryByRole('button', { name: /^Good/ })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Continue · Again' }))
  await flush()
  expect(persist).toHaveBeenCalledWith(
    expect.objectContaining({ assessment: 'again', answeredCorrectly: false })
  )
  expect(
    screen.getByRole('heading', { name: 'woord-word-2' })
  ).toBeInTheDocument()
})

test('D opens details before answering and Skip does not submit', async () => {
  renderWorkspace()
  await start()
  expect(screen.getByText('Collection · Test collection')).toBeVisible()
  fireEvent.keyDown(document.body, { key: 'd' })
  await flush()
  expect(screen.getByText(/Answer viewed/)).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Skip without review' }))
  expect(persist).not.toHaveBeenCalled()
  expect(
    screen.getByRole('heading', { name: 'woord-word-2' })
  ).toBeInTheDocument()
})

test('manual-rating switch persists and keyboard ratings work after correct choice', async () => {
  renderWorkspace()
  fireEvent.click(
    screen.getByRole('checkbox', { name: /Rate correct recognition/ })
  )
  expect(update).toHaveBeenCalledWith({ manualRecognition: true })
  await start()
  fireEvent.click(screen.getByRole('button', { name: /house/ }))
  tick(1000)
  expect(persist).not.toHaveBeenCalled()
  fireEvent.keyDown(document.body, { key: '2' })
  await flush()
  expect(persist).toHaveBeenCalledWith(
    expect.objectContaining({ assessment: 'hard' })
  )
})

test('history is still accessible after the final word', async () => {
  renderWorkspace(makeData([makeWord('word-1', 'house')]))
  await start()
  fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
  fireEvent.click(screen.getByRole('button', { name: /^Good/ }))
  await flush()
  expect(
    screen.getByRole('heading', { name: 'Session complete' })
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Previous word' }))
  expect(screen.getByRole('button', { name: 'Full details' })).toBeEnabled()
  expect(
    screen.queryByRole('button', { name: /^Good/ })
  ).not.toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Return to summary' }))
  expect(
    screen.getByRole('heading', { name: 'Session complete' })
  ).toBeInTheDocument()
  expect(persist).toHaveBeenCalledTimes(1)
})

test('reviews a mistake from the completion screen without submitting an assessment', async () => {
  details.mockResolvedValue({
    status: 'success',
    word: makeWordDetail({
      examples: [{ nl: 'Dit is een huis.', en: 'This is a house.', ru: null }],
    }),
  })
  renderWorkspace(makeData([makeWord('word-1', 'house')]))
  await start()
  fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
  fireEvent.click(screen.getByRole('button', { name: /^Again/ }))
  await flush()
  expect(screen.getByText('woord-word-1 · house')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Review 1 mistake' }))
  await flush()
  expect(screen.getByRole('heading', { name: 'Review mistakes' })).toBeVisible()
  expect(screen.getByText('Dit is een huis.')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Play woord-word-1' })
  ).toBeVisible()
  expect(
    screen.queryByRole('button', { name: /^Good/ })
  ).not.toBeInTheDocument()
  fireEvent.click(
    screen.getByRole('button', { name: 'Back to session summary' })
  )
  expect(
    screen.getByRole('heading', { name: 'Session complete' })
  ).toBeVisible()
  expect(persist).toHaveBeenCalledTimes(1)
  expect(submitReviewCorrection).not.toHaveBeenCalled()
})

test('mistakes use the latest effective rating and keep distinct meanings', () => {
  const first = makeWord('first', 'bank', { dutchLemma: 'bank' })
  const second = makeWord('second', 'sofa', { dutchLemma: 'bank' })
  const entry = (
    eventId: string,
    word: typeof first,
    assessment: 'again' | 'good'
  ): ReviewFlowHistoryEntry<ReviewQuestionPayload> => {
    const { active } = createReviewFlow({
      sessionId: 'session',
      userId: 'owner',
      now: 1,
      questions: [
        {
          id: eventId,
          wordId: word.id,
          mode: 'meaning-recall',
          options: [],
          payload: { word, adaptiveMessage: null },
        },
      ],
    })
    if (!active) throw new Error('Missing fixture question')
    return {
      question: active,
      result: {
        kind: 'assessed',
        eventId,
        assessment,
        originalAssessment: assessment,
        revision: 0,
      },
    }
  }
  const flow = {
    ...createReviewFlow<ReviewQuestionPayload>({
      sessionId: 'session',
      userId: 'owner',
      now: 1,
      questions: [],
    }),
    history: [
      entry('a', first, 'again'),
      entry('b', second, 'again'),
      entry('c', first, 'good'),
    ],
  }
  expect(getReviewMistakeWords(flow.history)).toEqual([second])
  const added = reconcileReviewHistory(flow, 'c', 1, 'again')
  expect(getReviewMistakeWords(added.history)).toEqual([second, first])
  const removed = reconcileReviewHistory(added, 'b', 1, 'good')
  expect(getReviewMistakeWords(removed.history)).toEqual([first])
})

test('a new account remounts the session and late saves cannot restore old data', async () => {
  let resolve!: (value: ReviewSubmissionResult) => void
  persist.mockImplementationOnce(
    () =>
      new Promise(done => {
        resolve = done
      })
  )
  const data = makeData()
  const view = renderWorkspace(data)
  await start()
  fireEvent.click(screen.getByRole('button', { name: /house/ }))
  view.rerender(
    <ReviewWorkspace
      canUseAi
      data={makeData([makeWord('other', 'other')])}
      userId="other-user"
      initialScope="all-due"
      initialCollectionId={null}
    />
  )
  await act(async () => resolve(successfulResult('word-1')))
  await start()
  expect(
    screen.getByRole('heading', { name: 'woord-other' })
  ).toBeInTheDocument()
  expect(
    screen.queryByRole('option', { name: /woord-word-1/ })
  ).not.toBeInTheDocument()
})

test('detail failures are retryable without changing learning progress', async () => {
  details.mockRejectedValueOnce(new Error('Offline'))
  render(<ReviewDetails userId="test-user" wordId="word-1" />)
  await flush()
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Could not load the full card'
  )
  fireEvent.click(screen.getByRole('button', { name: 'Retry full details' }))
  await flush()
  expect(details).toHaveBeenCalledTimes(2)
  expect(persist).not.toHaveBeenCalled()
})

test('old full-card requests cannot replace a newly selected word', async () => {
  let resolve!: (
    value: Awaited<ReturnType<typeof loadReviewWordDetails>>
  ) => void
  details.mockImplementationOnce(
    () =>
      new Promise(done => {
        resolve = done
      })
  )
  const view = render(
    <ReviewDetails key="one" userId="test-user" wordId="word-1" />
  )
  view.rerender(<ReviewDetails key="two" userId="test-user" wordId="word-2" />)
  await flush()
  await act(async () =>
    resolve({ status: 'error', message: 'Stale first request' })
  )
  expect(screen.getByRole('alert')).toHaveTextContent('Details unavailable')
  expect(screen.queryByText('Stale first request')).not.toBeInTheDocument()
})

test('full details render the actual complete card without leaving the session', async () => {
  const word = makeWordDetail({
    examples: [{ nl: 'Dit is mijn huis.', en: 'This is my house.', ru: null }],
    plural: 'huizen',
  })
  details.mockResolvedValue({ status: 'success', word })
  renderWorkspace()
  await start()
  fireEvent.click(screen.getByRole('button', { name: 'Full details' }))
  await flush()
  expect(screen.getByText('huizen')).toBeInTheDocument()
  expect(screen.getByText('Dit is mijn huis.')).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Back to question' })
  ).toBeInTheDocument()
  expect(persist).not.toHaveBeenCalled()
})

test('reanalyzes an open review card and reloads fresh details without submitting progress', async () => {
  details
    .mockResolvedValueOnce({ status: 'success', word: makeWordDetail() })
    .mockResolvedValueOnce({
      status: 'success',
      word: makeWordDetail({ plural: 'huizen' }),
    })

  renderWorkspace()
  await start()
  fireEvent.click(screen.getByRole('button', { name: 'Full details' }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Reanalyze with AI' }))
  await flush()

  expect(reanalyze).toHaveBeenCalledWith(
    'collection-1',
    'word-1',
    expect.objectContaining({ status: 'idle' }),
    expect.any(FormData)
  )
  expect(details).toHaveBeenCalledTimes(2)
  expect(screen.getByText('huizen')).toBeInTheDocument()
  expect(
    screen.getByText('Fresh analysis saved. Learning progress was preserved.')
  ).toBeInTheDocument()
  expect(persist).not.toHaveBeenCalled()
})

test('opens shared analysis in a separate tab and keeps the current review intact', async () => {
  details.mockResolvedValue({
    status: 'success',
    word: makeFollowingWordDetail(),
  })
  renderWorkspace()
  await start()
  fireEvent.click(screen.getByRole('button', { name: 'Full details' }))
  await flush()

  const link = screen.getByRole('link', {
    name: 'Open shared analysis (new tab)',
  })
  expect(link).toHaveAttribute(
    'href',
    '/app/collections/collection-1/words/word-1'
  )
  expect(link).toHaveAttribute('target', '_blank')
  expect(link).toHaveAttribute('rel', 'noopener')
  expect(
    screen.queryByRole('button', { name: 'Reanalyze with AI' })
  ).not.toBeInTheDocument()
  fireEvent.click(link)
  await flush()
  expect(reanalyze).not.toHaveBeenCalled()
  expect(persist).not.toHaveBeenCalled()
  expect(submitReviewCorrection).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: 'Back to question' }))
  expect(
    screen.getByRole('heading', { name: 'woord-word-1' })
  ).toBeInTheDocument()
  fireEvent.click(screen.getByRole('button', { name: 'Continue · Again' }))
  await flush()

  expect(persist).toHaveBeenCalledTimes(1)
  expect(persist).toHaveBeenCalledWith(
    expect.objectContaining({ wordId: 'word-1', assessment: 'again' })
  )
})

test('shows review reanalysis failures without replacing the open card', async () => {
  details.mockResolvedValue({ status: 'success', word: makeWordDetail() })
  reanalyze.mockResolvedValue({
    status: 'error',
    message: 'Analysis quota reached.',
  })

  renderWorkspace()
  await start()
  fireEvent.click(screen.getByRole('button', { name: 'Full details' }))
  await flush()
  fireEvent.click(screen.getByRole('button', { name: 'Reanalyze with AI' }))
  await flush()

  expect(screen.getByRole('alert')).toHaveTextContent('Analysis quota reached.')
  expect(screen.getByText('house')).toBeInTheDocument()
  expect(details).toHaveBeenCalledTimes(1)
})

test.each([makeWordDetail(), makeFollowingWordDetail()])(
  'hides review reanalysis for accounts without AI access (case %#)',
  async word => {
    details.mockResolvedValue({ status: 'success', word })

    render(<ReviewDetails userId="test-user" wordId="word-1" />)
    await flush()

    expect(
      screen.queryByRole('button', { name: 'Reanalyze with AI' })
    ).not.toBeInTheDocument()
    expect(
      screen.queryByRole('link', { name: /Open shared analysis/ })
    ).not.toBeInTheDocument()
  }
)

describe.each([false, true])('quick review with bounded queue %s', bounded => {
  it.each([0, 2, 6])(
    'opens the promised session for %i due words',
    async count => {
      const data = makeData(
        Array.from({ length: count }, (_, i) =>
          makeWord(String(i), 'word ' + i)
        )
      )
      const originalFetch = global.fetch
      if (bounded)
        global.fetch = jest.fn().mockResolvedValue({
          ok: true,
          json: async () => ({
            dateKey: '2026-09-06',
            dueCount: count,
            workspace: data,
          }),
        })
      try {
        const props = {
          data,
          userId: 'owner',
          initialScope: 'all-due' as const,
          initialCollectionId: null,
          canUseAi: false,
          bounded,
        }
        const view = render(<ReviewWorkspace {...props} />)
        await flush()
        if (!count) {
          expect(
            screen.getByRole('link', {
              name: 'Practise articles, prepositions and spelling',
            })
          ).toHaveAttribute('href', '/app/review/practice')
          expect(
            screen.queryByRole('button', { name: /^Review \d/ })
          ).not.toBeInTheDocument()
          return
        }
        const expected = count === 6 ? 5 : count
        const label =
          count === 6
            ? 'Review 5 words · about 2 min'
            : 'Review 2 words · about 1 min'
        await act(async () => {
          fireEvent.click(screen.getByRole('button', { name: label }))
          await jest.advanceTimersByTimeAsync(0)
        })
        expect(screen.getByText('1 / ' + expected)).toBeVisible()
        view.unmount()
        // The Collections link opens this same workspace with a one-shot quick start.
        render(<ReviewWorkspace {...props} quick />)
        await flush()
        await act(async () => {
          await jest.advanceTimersByTimeAsync(0)
        })
        expect(screen.getByText('1 / ' + expected)).toBeVisible()
      } finally {
        global.fetch = originalFetch
      }
    }
  )
})

test('first lesson opens the first of three cards and records a question without assessing it', async () => {
  const data = makeData(['kat', 'bos', 'klok'].map(id => makeWord(id, id)))
  render(
    <ReviewWorkspace
      data={data}
      userId="owner"
      initialScope="collection-due"
      initialCollectionId="collection-1"
      canUseAi={false}
      firstLesson
      quick
    />
  )
  await flush()
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0)
  })
  expect(screen.getByText('1 / 3')).toBeVisible()
  expect(recordLessonStep).toHaveBeenCalledWith('owner', 'question')
  expect(persist).not.toHaveBeenCalled()
  for (let i = 0; i < 3; i++) {
    fireEvent.click(screen.getByRole('button', { name: /Reveal answer/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Good/ }))
    await flush()
  }
  expect(persist).toHaveBeenCalledTimes(3)
  expect(screen.getByText(/Come back tomorrow/)).toBeVisible()
})
