import { fireEvent, render, screen, within } from '@testing-library/react'
import { calculateSRSProgress } from '@woordenaar/domain'
import CollectionsPage from '@/app/app/collections/page'
import { CollectionWordList } from '@/features/collections/CollectionWordList'
import { buildCollectionDetail } from '@/features/collections/collection-detail'
import { InsightsDashboard } from '@/features/insights/InsightsDashboard'
import { ReviewWorkspace } from '@/features/review/ReviewWorkspace'
import { buildCollectionOverviews } from '@/features/collections/collection-overview'
import { requireAuthContext } from '@/lib/auth/session'
import {
  getReviewHistorySummary,
  listCollectionOverviews,
} from '@/features/collections/repository'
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
  requireAuthContext: jest.fn(async () => ({
    userId: 'owner',
    accessLevel: 'full_access',
  })),
}))
jest.mock('@/lib/review-calendar/server', () => ({
  getReviewCalendar: jest.fn(),
}))
jest.mock('@/features/collections/repository', () => ({
  listCollectionOverviews: jest.fn(),
  getReviewHistorySummary: jest.fn(async () => ({
    streak: 2,
    hasReviews: true,
  })),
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
        name: `Start review · ${due}`,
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

describe.each(['guest', 'new', 'returning', 'legacy', 'unavailable'])(
  'Collections for %s',
  kind => {
    test.each([0, 2, 6])(
      'chooses the correct review entry for %i due words',
      async due => {
        const calendar = { dateKey: '2026-12-18', timeZone: 'Europe/Amsterdam' }
        jest.mocked(getReviewCalendar).mockResolvedValue(calendar)
        jest.mocked(requireAuthContext).mockResolvedValueOnce({
          userId: 'owner',
          email: null,
          accessLevel: 'read_only',
          isGuest: kind === 'guest',
        })
        jest.mocked(getReviewHistorySummary).mockResolvedValueOnce(
          kind === 'unavailable'
            ? null
            : {
                streak: 0,
                hasReviews: kind === 'returning' || kind === 'guest',
              }
        )
        jest.mocked(listCollectionOverviews).mockResolvedValue([
          {
            id: 'one',
            name: 'Words',
            createdAt: '2026-01-01',
            updatedAt: null,
            isShared: false,
            totalWords: 6,
            newWords: kind === 'legacy' ? 4 : 6,
            masteredWords: 0,
            dueWords: due,
            difficultWords: 0,
            progressPercentage: 0,
          },
        ])
        render(
          <ReviewCalendarProvider calendar={calendar}>
            {await CollectionsPage()}
          </ReviewCalendarProvider>
        )
        if (kind === 'new' || kind === 'guest') {
          const name =
            due === 0
              ? 'Practise articles, prepositions and spelling'
              : due === 2
                ? 'Review 2 words · about 1 min'
                : 'Review 5 words · about 2 min'
          expect(screen.getByRole('link', { name })).toHaveAttribute(
            'href',
            due === 0 ? '/app/review/practice' : '/app/review?quick=1'
          )
        } else {
          expect(
            screen.queryByText(
              /words · about|Practise articles, prepositions and spelling/
            )
          ).toBeNull()
          if (due)
            expect(
              screen.getByRole('link', { name: 'Start review · ' + due })
            ).toHaveAttribute('href', '/app/review')
          else
            expect(screen.getAllByText('Nothing due').length).toBeGreaterThan(0)
        }
      }
    )
  }
)

test('a failed list read offers a refresh without presenting an empty account or lesson', async () => {
  const calendar = { dateKey: '2026-12-18', timeZone: 'Europe/Amsterdam' }
  jest.mocked(getReviewCalendar).mockResolvedValue(calendar)
  jest
    .mocked(getReviewHistorySummary)
    .mockResolvedValueOnce({ hasReviews: false, streak: 0 })
  jest.mocked(listCollectionOverviews).mockResolvedValueOnce(null)
  render(
    <ReviewCalendarProvider calendar={calendar}>
      {await CollectionsPage()}
    </ReviewCalendarProvider>
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Could not load your collections.'
  )
  expect(screen.queryByText('Total words')).toBeNull()
  expect(screen.queryByText('No collections yet')).toBeNull()
  expect(screen.queryByText('Start first lesson')).toBeNull()
  // The calendar may have refreshed on mount after a timezone change.
  router.refresh.mockClear()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh list' }))
  expect(router.refresh).toHaveBeenCalledTimes(1)
})

test('empty registered accounts see a lesson instead of an empty queue', async () => {
  const original = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  try {
    const calendar = { dateKey: '2026-12-18', timeZone: 'Europe/Amsterdam' }
    jest.mocked(getReviewCalendar).mockResolvedValue(calendar)
    jest.mocked(requireAuthContext).mockResolvedValueOnce({
      userId: 'owner',
      email: null,
      accessLevel: 'read_only',
      isGuest: false,
    })
    jest
      .mocked(getReviewHistorySummary)
      .mockResolvedValueOnce({ hasReviews: false, streak: 0 })
    jest.mocked(listCollectionOverviews).mockResolvedValueOnce([])
    render(
      <ReviewCalendarProvider calendar={calendar}>
        {await CollectionsPage()}
      </ReviewCalendarProvider>
    )
    expect(
      screen.getByRole('button', { name: 'Start first lesson' })
    ).toBeVisible()
    expect(screen.queryByText('Nothing due')).not.toBeInTheDocument()
    expect(screen.queryByText('Total words')).not.toBeInTheDocument()
  } finally {
    if (original === undefined) delete process.env.NEXT_PUBLIC_SUPABASE_URL
    else process.env.NEXT_PUBLIC_SUPABASE_URL = original
  }
})
