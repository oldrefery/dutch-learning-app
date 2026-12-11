import { fireEvent, render, screen, within } from '@testing-library/react'
import { calculateSRSProgress } from '@woordenaar/domain'
import CollectionsPage from '@/app/app/collections/page'
import { CollectionWordList } from '@/features/collections/CollectionWordList'
import { buildCollectionDetail } from '@/features/collections/collection-detail'
import { InsightsDashboard } from '@/features/insights/InsightsDashboard'
import { ReviewWorkspace } from '@/features/review/ReviewWorkspace'
import { buildCollectionOverviews } from '@/features/collections/collection-overview'
import { listCollectionOverviews } from '@/features/collections/repository'
import { makeData, makeWord } from '@/features/review/__fixtures__/session'
import { DEFAULT_WEB_SETTINGS } from '@/features/settings/settings-storage'
import { getReviewCalendar } from './server'
import { ReviewCalendarProvider } from './ReviewCalendarProvider'
import { calendarReferenceDate } from './calendar'

const router = { refresh: jest.fn() }
jest.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => '/app/collections',
}))
jest.mock('@/lib/auth/session', () => ({
  requireAuthContext: async () => ({
    userId: 'owner',
    accessLevel: 'full_access',
  }),
}))
jest.mock('@/lib/review-calendar/server', () => ({
  getReviewCalendar: jest.fn(),
}))
jest.mock('@/features/collections/repository', () => ({
  listCollectionOverviews: jest.fn(),
  getReviewStreak: async () => 2,
}))
jest.mock('@/features/collections/CreateCollectionForm', () => ({
  CreateCollectionForm: () => null,
}))
jest.mock('@/features/dictionary/repository', () => ({
  isDictionaryContentEnabled: () => true,
}))
jest.mock('@/features/review/actions', () => ({
  submitReviewAssessment: jest.fn(),
}))
jest.mock('@/features/review/correction-actions', () => ({
  submitReviewCorrection: jest.fn(),
}))
jest.mock('@/features/review/correction-refresh', () => ({
  loadReviewCorrectionState: jest.fn(),
}))
jest.mock('@/features/review/details-action', () => ({
  loadReviewWordDetails: jest.fn(),
}))
jest.mock('@/features/words/actions', () => ({ reanalyzeWord: jest.fn() }))
jest.mock('@/features/settings/useWebSettings', () => ({
  useWebSettings: () => ({ settings: DEFAULT_WEB_SETTINGS, update: jest.fn() }),
}))

test('the review-count filter matches the collection summary after Hard and Again', () => {
  const collection = {
    collection_id: 'collection-1',
    name: 'Words',
    is_shared: false,
    created_at: '2026-01-01',
    updated_at: null,
    shared_at: null,
    share_token: null,
  }
  const initialProgress = {
    repetitionCount: 2,
    intervalDays: 1,
    easinessFactor: 2.2,
  }
  const thirdReview = calculateSRSProgress(initialProgress, 'hard')
  const afterAgain = calculateSRSProgress(thirdReview, 'again')
  const view = (progress: typeof initialProgress) => {
    const detail = buildCollectionDetail(
      collection,
      [
        {
          word_id: 'word-1',
          collection_id: collection.collection_id,
          dutch_lemma: 'afspraak',
          dutch_original: null,
          article: 'de',
          part_of_speech: 'noun',
          translations: { en: ['appointment'] },
          image_url: null,
          created_at: collection.created_at,
          repetition_count: progress.repetitionCount,
          interval_days: progress.intervalDays,
          easiness_factor: progress.easinessFactor,
          next_review_date: '2026-11-15',
        },
      ],
      calendarReferenceDate('2026-11-13')
    )
    return {
      count: detail.masteredWords,
      list: (
        <CollectionWordList collectionId={detail.id} words={detail.words} />
      ),
    }
  }

  const before = view(initialProgress)
  expect(before.count).toBe(0)
  const { rerender } = render(before.list)
  fireEvent.click(screen.getByRole('button', { name: 'Reviewed 3+ times 0' }))
  expect(screen.getByText('No matches')).toBeInTheDocument()

  const reached = view(thirdReview)
  expect(reached.count).toBe(1)
  rerender(reached.list)
  expect(
    screen.getByRole('button', { name: 'Reviewed 3+ times 1' })
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'de afspraak' })).toBeVisible()

  const reset = view(afterAgain)
  expect(reset.count).toBe(0)
  rerender(reset.list)
  expect(
    screen.getByRole('button', { name: 'Reviewed 3+ times 0' })
  ).toBeVisible()
  expect(screen.getByText('No matches')).toBeInTheDocument()
})

test('rendered Collections, Review and Insights agree before and after midnight', async () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 10, 13, 23, 59, 59))
  const collection = {
    collection_id: 'collection-1',
    name: 'Words',
    is_shared: false,
    created_at: '2026-01-01',
    updated_at: null,
  }
  const words = ['2026-11-12', '2026-11-13', '2026-11-14'].map(
    (date, index) => ({
      word_id: `w-${index}`,
      dutch_lemma: `woord-${index}`,
      easiness_factor: 2.5,
      interval_days: 95,
      next_review_date: date,
      repetition_count: 5,
      collection_id: collection.collection_id,
      translations: { en: ['word'] },
      article: null,
      dutch_original: null,
      part_of_speech: 'noun',
    })
  )
  const data = makeData(
    words.map(word =>
      makeWord(word.word_id, 'word', {
        nextReviewDate: word.next_review_date,
        repetitionCount: 5,
      })
    )
  )
  const original = JSON.stringify({ words, data })
  const view = async (dateKey: string) => {
    const calendar = {
      dateKey,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    }
    jest.mocked(getReviewCalendar).mockResolvedValue(calendar)
    jest
      .mocked(listCollectionOverviews)
      .mockResolvedValue(
        buildCollectionOverviews(
          [collection],
          words,
          calendarReferenceDate(dateKey)
        )
      )
    const collectionsPage = await CollectionsPage()
    return (
      <ReviewCalendarProvider calendar={calendar}>
        <div data-testid="collections">{collectionsPage}</div>
        <div data-testid="review">
          <ReviewWorkspace
            canUseAi={false}
            userId="owner"
            data={data}
            initialScope="all-due"
            initialCollectionId={null}
          />
        </div>
        <div data-testid="insights">
          <InsightsDashboard data={{ collections: data.collections, words }} />
        </div>
      </ReviewCalendarProvider>
    )
  }
  const assertCounts = (due: number, overdue: number) => {
    const collections = within(screen.getByTestId('collections'))
    expect(
      collections.getByRole('link', {
        name: new RegExp(`^Review ${due} words? · about`),
      })
    ).toBeInTheDocument()
    expect(
      collections.getByText('Reviewed 3+ times').parentElement
    ).toHaveTextContent('3')
    const review = within(screen.getByTestId('review'))
    expect(
      review.getByRole('button', { name: new RegExp(`Start · ${due}`) })
    ).toBeInTheDocument()
    const insights = within(screen.getByTestId('insights'))
    expect(
      insights.getByText('Due today').nextElementSibling
    ).toHaveTextContent('1')
    expect(insights.getByText('Overdue').nextElementSibling).toHaveTextContent(
      String(overdue)
    )
    expect(
      insights.getByText('Reviewed 3+ times').nextElementSibling
    ).toHaveTextContent('3')
  }
  try {
    const { rerender } = render(await view('2026-11-13'))
    assertCounts(2, 1)
    jest.setSystemTime(new Date(2026, 10, 14, 0, 0, 0))
    rerender(await view('2026-11-14'))
    assertCounts(3, 2)
    expect(JSON.stringify({ words, data })).toBe(original)
  } finally {
    jest.useRealTimers()
  }
})
