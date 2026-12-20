import { quickReviewLabel } from '@woordenaar/domain'
import Link from 'next/link'
import { useId } from 'react'
import { Headphones, Play } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import type { ReviewCollection, ReviewScope, ReviewSessionMode } from './types'
import styles from './Review.module.css'

const MODE_OPTIONS: readonly {
  description: string
  label: string
  value: ReviewSessionMode
}[] = [
  {
    value: 'adaptive',
    label: 'Adaptive',
    description: 'Moves each word between recognition, recall and production.',
  },
  {
    value: 'recognition',
    label: 'Recognition',
    description: 'Choose the correct meaning from four options.',
  },
  {
    value: 'meaning-recall',
    label: 'Meaning recall',
    description: 'See the Dutch word, then recall its meaning.',
  },
  {
    value: 'dutch-production',
    label: 'Dutch production',
    description: 'See a translation and produce the Dutch word.',
  },
]

const SCOPE_OPTIONS: readonly { label: string; value: ReviewScope }[] = [
  { value: 'all-due', label: 'All due' },
  { value: 'collection-due', label: 'One collection' },
  { value: 'difficult-due', label: 'Difficult' },
]

interface ReviewSetupProps {
  batchSize?: number
  batchLoading?: boolean
  batchFailed?: boolean
  onRetryBatch?: () => void
  adaptiveReviewEnabled: boolean
  collectionId: string | null
  collections: ReviewCollection[]
  dueCount: number
  emptyMessage: string | null
  mode: ReviewSessionMode
  onCollectionChange: (value: string) => void
  onModeChange: (value: ReviewSessionMode) => void
  onScopeChange: (value: ReviewScope) => void
  manualPreference: React.ReactNode
  onQuickStart: () => void
  onStart: () => void
  preparing?: boolean
  ready?: boolean
  scope: ReviewScope
}

export function ReviewSetup({
  adaptiveReviewEnabled,
  batchSize,
  batchLoading,
  batchFailed,
  onRetryBatch,
  collectionId,
  collections,
  dueCount,
  emptyMessage,
  mode,
  onCollectionChange,
  onModeChange,
  onScopeChange,
  onStart,
  onQuickStart,
  manualPreference,
  preparing = false,
  ready = true,
  scope,
}: ReviewSetupProps) {
  const groupId = useId()
  const sessionSize = batchSize ?? dueCount
  const estimateMinutes = Math.max(1, Math.ceil(sessionSize * 0.35))

  return (
    <section className={styles.setup}>
      <header className={styles.intro}>
        <p className="dw-label">Learning session</p>
        <h1 className="dw-page-title">Review</h1>
        <p className="dw-support">
          Choose how you want to practise. Your progress stays in sync with the
          mobile app.
        </p>
        {!batchLoading &&
          !batchFailed &&
          (sessionSize > 0 ? (
            <Button
              type="button"
              disabled={!ready || preparing}
              onClick={onQuickStart}
            >
              {quickReviewLabel(sessionSize)}
            </Button>
          ) : (
            <Link
              className="dw-button dw-button--primary"
              href="/app/review/practice"
            >
              {quickReviewLabel(0)}
            </Link>
          ))}
      </header>

      <div className={styles.section}>
        <div className={styles.sectionTitle}>
          <span className="dw-label">1 · Choose a mode</span>
        </div>
        <div
          aria-label="Review mode"
          className={styles.modeGrid}
          role="radiogroup"
        >
          {MODE_OPTIONS.map(option => {
            const disabled =
              option.value === 'adaptive' && !adaptiveReviewEnabled
            return (
              <label className={styles.modeCard} key={option.value}>
                <input
                  checked={mode === option.value}
                  className={styles.choiceInput}
                  disabled={disabled || !ready}
                  name={`${groupId}-mode`}
                  onChange={() => onModeChange(option.value)}
                  type="radio"
                  value={option.value}
                />
                <span className={styles.modeTop}>
                  <span aria-hidden="true" className={styles.radio} />
                  <span className={styles.modeName}>{option.label}</span>
                  {option.value === 'adaptive' && !disabled && (
                    <Badge className={styles.modeBadge} tone="accent">
                      Recommended
                    </Badge>
                  )}
                  {disabled && (
                    <Badge className={styles.modeBadge}>Needs 10+</Badge>
                  )}
                </span>
                <span className={styles.modeDescription}>
                  {option.description}
                </span>
              </label>
            )
          })}
        </div>
      </div>

      <div className={styles.section}>
        <div className={styles.sectionTitle}>
          <span className="dw-label">2 · Choose a scope</span>
        </div>
        <div
          aria-label="Review scope"
          className={styles.scopeControl}
          role="radiogroup"
        >
          {SCOPE_OPTIONS.map(option => (
            <label className={styles.scopeButton} key={option.value}>
              <input
                checked={scope === option.value}
                className={styles.choiceInput}
                disabled={!ready}
                name={`${groupId}-scope`}
                onChange={() => onScopeChange(option.value)}
                type="radio"
                value={option.value}
              />
              {option.label}
              <span className={styles.scopeCount}>
                {scope === option.value && !batchLoading && !batchFailed
                  ? dueCount
                  : '—'}{' '}
                due
              </span>
            </label>
          ))}
        </div>

        {scope === 'collection-due' && (
          <select
            aria-label="Collection"
            disabled={!ready}
            className={`dw-field ${styles.collectionSelect}`}
            onChange={event => onCollectionChange(event.target.value)}
            value={collectionId ?? ''}
          >
            <option disabled value="">
              Choose a collection
            </option>
            {collections.map(collection => (
              <option key={collection.id} value={collection.id}>
                {collection.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {manualPreference}
      {emptyMessage && (
        <p aria-live="polite" className={styles.error}>
          {emptyMessage} <Link href="/app/guide">Read the learning guide</Link>.
        </p>
      )}

      {batchFailed && (
        <p role="alert">
          Could not load the review queue.{' '}
          <Button onClick={onRetryBatch} type="button">
            Retry loading review
          </Button>
        </p>
      )}
      <div className={styles.startRow}>
        <p className={styles.estimate}>
          {batchLoading ? (
            'Loading review queue…'
          ) : batchFailed ? null : (
            <>
              {sessionSize} {sessionSize === 1 ? 'word' : 'words'}
              {batchSize !== undefined ? ' this session' : ''} · about{' '}
              {estimateMinutes} min
            </>
          )}
        </p>
        <div className={styles.startActions}>
          <Link className={styles.audioLink} href="/app/review/audio">
            <Headphones aria-hidden="true" size={16} /> Audio review
          </Link>
          <Button
            disabled={
              !ready ||
              sessionSize === 0 ||
              preparing ||
              batchLoading ||
              batchFailed
            }
            onClick={onStart}
            type="button"
          >
            <Play aria-hidden="true" fill="currentColor" size={15} />
            {preparing ? 'Preparing…' : `Start · ${sessionSize}`}
            <span className="dw-key">Enter</span>
          </Button>
        </div>
      </div>
      {sessionSize > 0 && (
        <Link
          className="dw-button dw-button--ghost"
          href="/app/review/practice"
          prefetch={false}
        >
          Practise articles, prepositions and spelling
        </Link>
      )}
    </section>
  )
}
