import { TeacherOffer } from '@/features/review/TeacherOffer'
import { DailyGoal } from '@/features/goals/DailyGoal'
import { FirstLesson } from '@/features/collections/FirstLesson'
import { firstLessonEnabled, quickReviewLabel } from '@woordenaar/domain'
import { getReviewCalendar } from '@/lib/review-calendar/server'
import { ReviewCalendarSnapshot } from '@/lib/review-calendar/ReviewCalendarProvider'
import { BarChart3, MoreHorizontal, Share2 } from 'lucide-react'
import Link from 'next/link'
import { Badge } from '@/components/ui/Badge'
import { CreateCollectionForm } from '@/features/collections/CreateCollectionForm'
import { RefreshCollections } from '@/features/collections/RefreshCollections'
import type { CollectionOverview } from '@/features/collections/collection-overview'
import {
  getReviewHistorySummary,
  listCollectionOverviews,
} from '@/features/collections/repository'
import { requireAuthContext } from '@/lib/auth/session'
import { isDictionaryContentEnabled } from '@/features/dictionary/repository'
import styles from './CollectionsPage.module.css'

function Metric({
  label,
  suffix,
  value,
}: {
  label: string
  suffix?: string
  value: number | string
}) {
  return (
    <div className={styles.metric}>
      <div className={styles.metricValue}>
        {value}{' '}
        {suffix && <span className={styles.metricSuffix}>{suffix}</span>}
      </div>
      <span className={styles.metricLabel}>{label}</span>
    </div>
  )
}

function CollectionRow({
  collection,
  canEdit,
}: {
  collection: CollectionOverview
  canEdit: boolean
}) {
  const hasWords = collection.totalWords > 0
  const hasDueWords = collection.dueWords > 0

  return (
    <article className={styles.collectionRow}>
      <div>
        <Link
          id={`collection-${collection.id}`}
          className={styles.collectionName}
          href={`/app/collections/${collection.id}`}
        >
          {collection.name}
        </Link>
        <span className={styles.collectionMeta}>
          {collection.totalWords} words · {collection.masteredWords} reviewed 3+
          times
        </span>
      </div>

      <div className={styles.progress}>
        <div className={styles.progressTrack}>
          <span style={{ width: `${collection.progressPercentage}%` }} />
        </div>
        <span className={styles.progressLabel}>
          {hasWords
            ? `${collection.progressPercentage}% reviewed 3+ times`
            : 'Empty collection'}
        </span>
      </div>

      <div className={styles.states}>
        {hasDueWords ? (
          <Badge tone="warning">◴ {collection.dueWords} due</Badge>
        ) : (
          <span className={styles.emptyDue}>
            {hasWords ? 'Nothing due' : 'Not scheduled yet'}
          </span>
        )}
        {collection.isShared && (
          <Badge tone="accent">
            <Share2 aria-hidden="true" size={12} /> Shared
          </Badge>
        )}
      </div>

      <div />

      <div className={styles.rowActions}>
        {hasDueWords ? (
          <Link
            className={`dw-button dw-button--secondary ${styles.reviewLink}`}
            href={`/app/review?scope=collection-due&collectionId=${collection.id}`}
          >
            Review {collection.dueWords}
          </Link>
        ) : !hasWords && canEdit ? (
          <Link
            className={`dw-button dw-button--primary ${styles.reviewLink}`}
            href={`/app/collections/${collection.id}/words/new`}
          >
            Add first word
          </Link>
        ) : (
          <span className={`dw-button ${styles.disabledButton}`}>Review</span>
        )}
        <Link
          aria-label={`Open ${collection.name}`}
          className={`dw-icon-button ${styles.menuButton}`}
          href={`/app/collections/${collection.id}`}
        >
          <MoreHorizontal aria-hidden="true" size={19} />
        </Link>
      </div>
    </article>
  )
}

export default async function CollectionsPage() {
  const auth = await requireAuthContext()
  const calendar = await getReviewCalendar()
  const [overview, history] = await Promise.all([
    listCollectionOverviews(auth.userId),
    getReviewHistorySummary(auth.userId),
  ])
  const collections = overview ?? []
  const totals = collections.reduce(
    (result, collection) => ({
      words: result.words + collection.totalWords,
      mastered: result.mastered + collection.masteredWords,
      due: result.due + collection.dueWords,
      difficult: result.difficult + collection.difficultWords,
    }),
    { words: 0, mastered: 0, due: 0, difficult: 0 }
  )
  const masteredPercentage =
    totals.words === 0 ? 0 : Math.round((totals.mastered / totals.words) * 100)
  const quick =
    auth.isGuest ||
    (history?.hasReviews === false &&
      collections.every(c => c.totalWords === c.newWords))
  const firstLesson =
    overview !== null &&
    !auth.isGuest &&
    history?.hasReviews === false &&
    totals.words === 0 &&
    (!collections.length || collections.some(c => !c.isShared)) &&
    isDictionaryContentEnabled() &&
    firstLessonEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)
  const canEdit = auth.accessLevel === 'full_access'

  return (
    <section className={styles.page}>
      <ReviewCalendarSnapshot dateKey={calendar.dateKey} />
      {firstLesson && (
        <FirstLesson
          key={auth.userId}
          userId={auth.userId}
          day={calendar.dateKey}
        />
      )}
      <div className={styles.intro}>
        <div className={styles.introCopy}>
          {overview && !firstLesson && (
            <p className={styles.eyebrow}>
              {collections.length}{' '}
              {collections.length === 1 ? 'collection' : 'collections'} ·{' '}
              {totals.words} {totals.words === 1 ? 'word' : 'words'}
            </p>
          )}
          <h1 className="dw-page-title">Collections</h1>
          {overview && !firstLesson && (
            <p className={styles.description}>
              See what needs attention today and continue from the collection
              that matters most.
            </p>
          )}
        </div>
        <div className={styles.headerActions}>
          {isDictionaryContentEnabled() && (
            <Link
              className="dw-button dw-button--secondary"
              href="/app/dictionary-import"
            >
              Import JSON
            </Link>
          )}
          {!firstLesson && (
            <Link
              className="dw-button dw-button--secondary"
              href="/app/starter-pack"
            >
              Starter pack
            </Link>
          )}
          {canEdit && (
            <CreateCollectionForm
              key={auth.userId}
              collectionIds={overview?.map(collection => collection.id) ?? null}
            />
          )}
        </div>
      </div>

      {!overview && (
        <div className="dw-surface p-5">
          <p role="alert" className="mb-3">
            Could not load your collections.
          </p>
          <RefreshCollections />
        </div>
      )}
      {overview && !firstLesson && (
        <div className={styles.metricsBand}>
          <Metric label="Total words" value={totals.words} />
          <Metric
            label="Reviewed 3+ times"
            suffix={`${masteredPercentage}%`}
            value={totals.mastered}
          />
          <Metric label="Due today" value={totals.due} />
          <Metric label="Difficult" value={totals.difficult} />
          <Metric
            label="Streak"
            suffix={history ? 'days' : undefined}
            value={history?.streak ?? '—'}
          />
          <div className={styles.metricActions}>
            {quick || totals.due > 0 ? (
              <Link
                className={`dw-button dw-button--primary ${styles.reviewButton}`}
                href={
                  !quick
                    ? '/app/review'
                    : totals.due
                      ? '/app/review?quick=1'
                      : '/app/review/practice'
                }
              >
                {quick
                  ? quickReviewLabel(totals.due)
                  : `Start review · ${totals.due}`}
              </Link>
            ) : (
              <span
                className={`dw-button ${styles.reviewButton} ${styles.disabledButton}`}
              >
                Nothing due
              </span>
            )}
            <Link
              aria-label="Open insights"
              className="dw-icon-button"
              href="/app/insights"
            >
              <BarChart3 aria-hidden="true" size={18} />
            </Link>
          </div>
        </div>
      )}

      {overview && !auth.isGuest && !firstLesson && (
        <DailyGoal
          owner={auth.userId}
          due={totals.due}
          plan={quick ? undefined : 'home'}
        />
      )}
      {overview && !quick && !firstLesson && totals.words > 0 && (
        <TeacherOffer owner={auth.userId} due={totals.due} />
      )}
      {overview && (!firstLesson || collections.length > 0) && (
        <div>
          <div className={styles.sectionHeading}>
            <span className="dw-label">Your collections</span>
            <span className={styles.sort}>SORT · DUE FIRST</span>
          </div>

          {collections.length === 0 ? (
            <div className={`${styles.emptyState} mt-3`}>
              <h2>No collections yet</h2>
              <p>
                Create your first collection or import the A1 starter pack to
                get to a reviewable set quickly.
              </p>
            </div>
          ) : (
            <div className={`${styles.collectionList} mt-3`}>
              {[...collections]
                .sort((left, right) => right.dueWords - left.dueWords)
                .map(collection => (
                  <CollectionRow
                    canEdit={canEdit}
                    collection={collection}
                    key={collection.id}
                  />
                ))}
            </div>
          )}
        </div>
      )}

      {!canEdit && !firstLesson && (
        <div className="dw-surface p-5">
          <Badge>🔒 Read-only</Badge>
          <p className="dw-support mt-3">
            You can study existing words and import a shared collection.
            Creating and editing collections is not part of your access.
          </p>
        </div>
      )}
    </section>
  )
}
