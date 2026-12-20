export const QUICK_REVIEW_LIMIT = 5

export function quickReviewLabel(dueCount: number) {
  const count = Math.min(dueCount, QUICK_REVIEW_LIMIT)
  if (count === 0) return 'Practise articles, prepositions and spelling'
  const minutes = Math.ceil(count * 0.35)
  return `Review ${count} ${count === 1 ? 'word' : 'words'} · about ${minutes} min`
}
