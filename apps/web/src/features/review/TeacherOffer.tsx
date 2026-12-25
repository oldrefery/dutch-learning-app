'use client'
import Link from 'next/link'
import { useState, useSyncExternalStore } from 'react'
import { spellingSyncEnabled, toLocalDateKey } from '@woordenaar/domain'
function subscribe(notify: () => void) {
  window.addEventListener('storage', notify)
  window.addEventListener('focus', notify)
  return () => {
    window.removeEventListener('storage', notify)
    window.removeEventListener('focus', notify)
  }
}
export function TeacherOffer({ owner, due }: { owner: string; due: number }) {
  const key = 'woordenaar:teacher:later:' + owner
  const [later, defer] = useState(false)
  const deferred = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return localStorage.getItem(key) === toLocalDateKey(new Date())
      } catch {
        return false
      }
    },
    () => false
  )
  if (
    deferred ||
    later ||
    !spellingSyncEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)
  )
    return null
  return (
    <aside className="dw-surface flex flex-wrap items-center justify-between gap-3 p-4">
      <div>
        <p className="dw-label">Teacher · 5 min</p>
        <p className="mt-1 font-semibold">
          {due
            ? 'Before review, try recalling your words without hints.'
            : 'Try a short lesson with your own words.'}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Link className="dw-button dw-button--primary" href="/app/teacher">
          Study with Teacher
        </Link>
        <button
          type="button"
          className="dw-button dw-button--ghost"
          onClick={() => {
            defer(true)
            try {
              localStorage.setItem(key, toLocalDateKey(new Date()))
            } catch {
              /* Stay hidden for this visit. */
            }
          }}
        >
          Later
        </button>
      </div>
    </aside>
  )
}
