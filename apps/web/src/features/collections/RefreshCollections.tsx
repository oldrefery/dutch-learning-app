'use client'

import { useRouter } from 'next/navigation'
import { useEffect, useRef, useTransition } from 'react'
import { Button } from '@/components/ui/Button'

export function RefreshCollections({ missingId }: { missingId?: string }) {
  const router = useRouter()
  const [refreshing, startTransition] = useTransition()
  const retried = useRef<string | null>(null)

  // A revalidated route may still contain the previous list. Retry just
  // once per newly saved row, leaving subsequent retries to the user.
  useEffect(() => {
    if (!missingId || retried.current === missingId) return
    retried.current = missingId
    startTransition(() => router.refresh())
  }, [missingId, router])
  return (
    <Button
      type="button"
      variant="secondary"
      loading={refreshing}
      onClick={() => startTransition(() => router.refresh())}
    >
      {refreshing ? 'Refreshing…' : 'Refresh list'}
    </Button>
  )
}
