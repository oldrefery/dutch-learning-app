'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { flushPractice } from './prepositionExchange'

export function PracticeSync({ owner }: { owner: string }) {
  const router = useRouter()
  useEffect(() => {
    const send = () => void flushPractice(owner, () => router.refresh())
    send()
    window.addEventListener('online', send)
    window.addEventListener('focus', send)
    return () => {
      window.removeEventListener('online', send)
      window.removeEventListener('focus', send)
    }
  }, [owner, router])
  return null
}
