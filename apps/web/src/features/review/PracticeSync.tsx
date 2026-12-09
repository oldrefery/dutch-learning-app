'use client'

import { useEffect } from 'react'
import { flushPractice } from './prepositionExchange'

export function PracticeSync({ owner }: { owner: string }) {
  useEffect(() => {
    const send = () => void flushPractice(owner)
    send()
    window.addEventListener('online', send)
    window.addEventListener('focus', send)
    return () => {
      window.removeEventListener('online', send)
      window.removeEventListener('focus', send)
    }
  }, [owner])
  return null
}
