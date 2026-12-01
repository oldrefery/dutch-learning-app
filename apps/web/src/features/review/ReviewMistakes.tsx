'use client'

import {
  formatDutchHeadword,
  type ReviewFlowHistoryEntry,
} from '@woordenaar/domain'
import { Button } from '@/components/ui/Button'
import { ReviewContent } from './ReviewContent'
import { ReviewDetails } from './ReviewDetails'
import type { ReviewDetailCache } from './review-detail-cache'
import { getPreferredTranslation } from './review-domain'
import type { ReviewQuestionPayload } from './session-questions'
import type { ReviewWord } from './types'

export function getReviewMistakeWords(
  history: readonly ReviewFlowHistoryEntry<ReviewQuestionPayload>[]
) {
  const mistakes = new Map<string, ReviewWord>()
  for (const { question, result } of history) {
    if (result.kind !== 'assessed') continue
    const word = question.question.payload.word
    mistakes.delete(word.id)
    if (result.assessment === 'again') mistakes.set(word.id, word)
  }
  return [...mistakes.values()]
}

export function ReviewMistakeCard({
  userId,
  detailCache,
  detailRevision,
  words,
  index,
  onSelect,
  onBack,
}: {
  userId: string
  detailCache: ReviewDetailCache
  detailRevision: number
  words: ReviewWord[]
  index: number
  onSelect: (id: string) => void
  onBack: () => void
}) {
  const word = words[index]
  return (
    <section className="mx-auto mt-6 max-w-[720px]">
      <ReviewContent focusKey={word.id} className="grid gap-3">
        <h1 className="dw-page-title">Review mistakes</h1>
        <p className="dw-support">
          Word {index + 1} of {words.length} ·{' '}
          {formatDutchHeadword(word.dutchLemma, word.article)} ·{' '}
          {getPreferredTranslation(word) ?? 'Translation unavailable'}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={onBack} variant="secondary">
            Back to session summary
          </Button>
          {index > 0 && (
            <Button type="button" onClick={() => onSelect(words[index - 1].id)}>
              Previous mistake
            </Button>
          )}
          {index + 1 < words.length && (
            <Button type="button" onClick={() => onSelect(words[index + 1].id)}>
              Next mistake
            </Button>
          )}
        </div>
        <ReviewDetails
          key={`${word.id}:${detailRevision}`}
          userId={userId}
          wordId={word.id}
          detailCache={detailCache}
          detailRevision={detailRevision}
          forPractice
        />
      </ReviewContent>
    </section>
  )
}
