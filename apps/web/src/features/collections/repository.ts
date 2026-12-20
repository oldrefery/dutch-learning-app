import 'server-only'
import * as Sentry from '@sentry/nextjs'

import {
  calendarDateKey,
  calendarReferenceDate,
} from '@/lib/review-calendar/calendar'
import { getReviewCalendar } from '@/lib/review-calendar/server'

import { listOwnedDisplayWords } from '@/features/dictionary/owned-display-repository'

import { cache } from 'react'
import { toLocalDateKey } from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/server'
import { fetchAllRows } from '@/lib/supabase/fetch-all-rows'
import { buildCollectionDetail, isCollectionId } from './collection-detail'
import type { CollectionDetail } from './collection-detail'
import { buildCollectionOverviews } from './collection-overview'
import type { CollectionOverview, WordSummaryRow } from './collection-overview'

type WebCollectionOverviewRow = {
  collection_id: string
  name: string
  is_shared: boolean | null
  created_at: string
  updated_at: string | null
  total_words: number
  mastered_words: number
  due_words: number
  difficult_words: number
  new_words: number
}

export const mapCollectionOverviewRow = (
  row: WebCollectionOverviewRow
): CollectionOverview => ({
  id: row.collection_id,
  name: row.name,
  isShared: row.is_shared ?? false,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
  totalWords: row.total_words,
  masteredWords: row.mastered_words,
  dueWords: row.due_words,
  difficultWords: row.difficult_words,
  newWords: row.new_words,
  progressPercentage:
    row.total_words === 0
      ? 0
      : Math.round((row.mastered_words / row.total_words) * 100),
})

export const isMissingCollectionOverviewsRpc = (
  error: {
    code?: string
  } | null
): boolean => error?.code === 'PGRST202' || error?.code === '42883'

// A read can fail during revalidation after a successful insert. Preserve
// the form result and never treat an unavailable list as an empty vocabulary.
function unavailableOverview() {
  Sentry.captureException(new Error('Could not load collections.'))
  return null
}

const queryCollectionOverviewsFallback = async (
  userId: string,
  today: Date
): Promise<CollectionOverview[] | null> => {
  const supabase = await createClient()
  const collectionsRequest = supabase
    .from('collections')
    .select('collection_id, created_at, is_shared, name, updated_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
  const wordsRequest = fetchAllRows<WordSummaryRow>((from, to) =>
    supabase
      .from('words')
      .select(
        'collection_id, easiness_factor, interval_days, next_review_date, repetition_count, word_id'
      )
      .eq('user_id', userId)
      .is('deleted_at', null)
      .order('word_id', { ascending: true })
      .range(from, to)
  )

  const [collectionsResult, wordsResult] = await Promise.all([
    collectionsRequest,
    wordsRequest,
  ])

  if (collectionsResult.error || wordsResult.error) {
    return unavailableOverview()
  }

  return buildCollectionOverviews(
    collectionsResult.data ?? [],
    wordsResult.data ?? [],
    today
  )
}

const queryCollectionOverviews = async (
  userId: string
): Promise<CollectionOverview[] | null> => {
  const supabase = await createClient()
  const calendar = await getReviewCalendar()
  const { data, error } = await supabase.rpc(
    'get_web_collection_overviews_v1',
    { p_today: calendar.dateKey }
  )

  if (!error && data) {
    return data.map(mapCollectionOverviewRow)
  }

  if (isMissingCollectionOverviewsRpc(error)) {
    return queryCollectionOverviewsFallback(
      userId,
      calendarReferenceDate(calendar.dateKey)
    )
  }

  return unavailableOverview()
}

export const listCollectionOverviews = cache(queryCollectionOverviews)

export const calculateReviewStreak = (
  reviewDates: readonly string[],
  now: Date = new Date(),
  timeZone?: string
): number => {
  const reviewedDays = new Set(
    reviewDates
      .map(value => new Date(value))
      .filter(value => !Number.isNaN(value.getTime()))
      .map(date =>
        timeZone ? calendarDateKey(date, timeZone) : toLocalDateKey(date)
      )
  )
  const cursor = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12)

  if (!reviewedDays.has(toLocalDateKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1)
  }

  let streak = 0
  while (reviewedDays.has(toLocalDateKey(cursor))) {
    streak += 1
    cursor.setDate(cursor.getDate() - 1)
  }

  return streak
}

export async function getReviewHistorySummary(userId: string) {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('review_events')
    .select('reviewed_at')
    .eq('user_id', userId)
    .order('reviewed_at', { ascending: false })
    .limit(1000)

  if (error || !data) return null

  const calendar = await getReviewCalendar()
  return {
    hasReviews: data.length > 0,
    streak: calculateReviewStreak(
      data.map(event => event.reviewed_at),
      calendarReferenceDate(calendar.dateKey),
      calendar.timeZone
    ),
  }
}

export async function getOwnedCollectionDetail(
  userId: string,
  collectionId: string
): Promise<CollectionDetail | null> {
  if (!isCollectionId(collectionId)) return null

  const supabase = await createClient()
  const { data: collection, error: collectionError } = await supabase
    .from('collections')
    .select(
      'collection_id, created_at, is_shared, name, share_token, shared_at, updated_at'
    )
    .eq('collection_id', collectionId)
    .eq('user_id', userId)
    .maybeSingle()

  if (collectionError) {
    throw new Error('Could not load the collection.')
  }

  if (!collection) return null

  const words = await listOwnedDisplayWords(supabase, userId, {
    view: 'collection',
    collectionId,
  })
  const calendar = await getReviewCalendar()
  return buildCollectionDetail(
    collection,
    words,
    calendarReferenceDate(calendar.dateKey)
  )
}
