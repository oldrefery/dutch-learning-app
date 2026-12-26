import { useApplicationStore } from '@/stores/useApplicationStore'
import { syncManager } from './syncManager'

// Pull canonical checkpoints, corrections and words via the existing pipeline.
// A sync already in flight may have read its cursor before the receipt.
export async function refreshTeacherReviews(owner: string) {
  for (let attempt = 0; attempt < 30; attempt++) {
    if (useApplicationStore.getState().currentUserId !== owner) return
    const result = await syncManager.performSync(owner)
    if (result.error !== 'Sync already in progress') return
    await new Promise(resolve => setTimeout(resolve, 1000))
  }
}
