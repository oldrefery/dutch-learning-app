'use client'

import {
  summarizeVocabularyPracticeMetrics,
  type VocabularyPracticeHistory,
} from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'

export async function syncVocabularyPracticeMetrics(
  userId: string,
  storageKey: string
) {
  if (process.env.NEXT_PUBLIC_VOCABULARY_METRICS_ENABLED !== 'true') return

  try {
    const saved = localStorage.getItem(storageKey)
    if (!saved) return
    const metrics = summarizeVocabularyPracticeMetrics(
      JSON.parse(saved) as VocabularyPracticeHistory
    ).filter(metric => metric.total > 0)
    if (metrics.length === 0) return

    const key = `${storageKey}:metrics-installation`
    const savedId = localStorage.getItem(key)
    const installationId = savedId ?? crypto.randomUUID()
    if (!savedId) localStorage.setItem(key, installationId)

    const supabase = createClient()
    await Promise.all(
      metrics.map(metric =>
        supabase.rpc('record_vocabulary_practice_metric', {
          p_user_id: userId,
          p_installation_id: installationId,
          p_platform: 'web',
          p_kind: metric.kind,
          p_pairs: metric.total,
          p_first_correct: metric.first,
          p_week_correct: metric.afterWeek,
        })
      )
    )
  } catch {
    // Keep local data for the next sync.
  }
}
