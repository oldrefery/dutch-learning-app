import { retryWithBackoff } from '@/utils/retryUtils'

export function isSqliteLock(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'message' in error &&
    typeof error.message === 'string' &&
    /\bdatabase (?:table )?is locked\b/i.test(error.message)
  )
}

// Only for idempotent reads outside transactions. Yield between attempts
// so the competing writer can commit without blocking the JS thread.
export function retrySqliteRead<T>(read: () => Promise<T>): Promise<T> {
  return retryWithBackoff(read, {
    maxRetries: 3,
    initialDelayMs: 100,
    maxDelayMs: 400,
    shouldRetry: isSqliteLock,
  })
}
