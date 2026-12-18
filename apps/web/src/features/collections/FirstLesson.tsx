'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { parseFirstLesson, type OnboardingStep } from '@woordenaar/domain'
import { createClient } from '@/lib/supabase/client'
import styles from '@/app/app/collections/CollectionsPage.module.css'

export async function recordLessonStep(userId: string, step: OnboardingStep) {
  try {
    await createClient().rpc('record_onboarding_step_v1', {
      p_user_id: userId,
      p_step: step,
      p_platform: 'web',
    })
  } catch {
    // Best effort only. The server independently records imports and reviews.
  }
}

export function FirstLesson({ userId, day }: { userId: string; day: string }) {
  const router = useRouter()
  const running = useRef(false)
  const shown = useRef<string | null>(null)
  const [status, setStatus] = useState<'idle' | 'loading' | 'failed'>('idle')
  useEffect(() => {
    if (shown.current === userId) return
    shown.current = userId
    void recordLessonStep(userId, 'shown')
  }, [userId])

  async function start() {
    if (running.current) return
    running.current = true
    setStatus('loading')
    void recordLessonStep(userId, 'started')
    try {
      const { data, error } = await createClient().rpc(
        'start_first_lesson_v1',
        {
          p_user_id: userId,
          p_day: day,
          p_platform: 'web',
        }
      )
      if (error) throw error
      const { collectionId } = parseFirstLesson(data)
      router.push(
        `/app/review?quick=1&firstLesson=1&scope=collection-due&collectionId=${collectionId}`
      )
      router.refresh()
    } catch {
      running.current = false
      setStatus('failed')
      void recordLessonStep(userId, 'failed')
    }
  }

  return (
    <section
      className={`dw-surface ${styles.lesson}`}
      aria-labelledby="first-lesson"
    >
      <div>
        <p className={styles.eyebrow}>Dutch A1 · About a minute</p>
        <h2 id="first-lesson">Learn your first 3 words</h2>
        <p className={styles.description}>
          This lesson adds <b lang="nl">de kat</b>, <b lang="nl">het bos</b> and{' '}
          <b lang="nl">de klok</b> to your collection. Think of each meaning,
          reveal the answer, then rate your recall.
        </p>
      </div>
      <div className={styles.lessonActions}>
        <button
          className="dw-button dw-button--primary"
          type="button"
          disabled={status === 'loading'}
          onClick={start}
        >
          {status === 'loading'
            ? 'Preparing your cards…'
            : status === 'failed'
              ? 'Try again'
              : 'Start first lesson'}
        </button>
        <Link href="/app/starter-pack">Browse starter packs</Link>
      </div>
      {status === 'failed' && (
        <p role="alert">
          Could not open your lesson. Refresh your collections or try again.
        </p>
      )}
    </section>
  )
}
