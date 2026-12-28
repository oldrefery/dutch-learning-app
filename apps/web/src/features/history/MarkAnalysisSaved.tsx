'use client'

import { useEffect } from 'react'
import { markAnalysisHistorySaved } from './analysis-history'

export function MarkAnalysisSaved({
  collectionName,
  dutchLemma,
  userId,
}: {
  collectionName: string
  dutchLemma: string
  userId: string
}) {
  useEffect(() => {
    markAnalysisHistorySaved(userId, dutchLemma, collectionName)
    const url = new URL(window.location.href)
    if (url.searchParams.get('saved') === '1') {
      url.searchParams.delete('saved')
      window.history.replaceState(window.history.state, '', url)
    }
  }, [collectionName, dutchLemma, userId])

  return null
}
