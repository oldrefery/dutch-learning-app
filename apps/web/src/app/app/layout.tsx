import { getReviewCalendar } from '@/lib/review-calendar/server'
import { ReviewCalendarProvider } from '@/lib/review-calendar/ReviewCalendarProvider'
import type { Metadata } from 'next'
import { Suspense } from 'react'
import { AuthenticatedShell } from '@/components/app/AuthenticatedShell'
import { AppNavigation } from '@/components/app/AppNavigation'
import { ReviewDueCountNavigation } from '@/components/app/ReviewDueCountNavigation'
import { requireAuthContext } from '@/lib/auth/session'
import { isDictionaryContentEnabled } from '@/features/dictionary/repository'
import { PracticeSync } from '@/features/review/PracticeSync'
import { prepositionDelivery } from '@woordenaar/domain'
import { DictionaryFreshness } from '@/features/dictionary/DictionaryFreshness'

export const metadata: Metadata = {
  robots: { index: false, follow: false },
}

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const auth = await requireAuthContext()
  const calendar = await getReviewCalendar()
  const userLabel = auth.email?.trim() || `User ${auth.userId.slice(0, 8)}`
  const navigation = (
    <Suspense
      fallback={
        <AppNavigation
          accessLevel={auth.accessLevel}
          dueCount={0}
          userLabel={userLabel}
        />
      }
    >
      <ReviewDueCountNavigation auth={auth} />
    </Suspense>
  )

  return (
    <ReviewCalendarProvider calendar={calendar}>
      <AuthenticatedShell auth={auth} navigation={navigation}>
        {isDictionaryContentEnabled() && <DictionaryFreshness />}
        {prepositionDelivery(
          process.env.NEXT_PUBLIC_SUPABASE_URL,
          process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE
        ) === 'sync' && <PracticeSync owner={auth.userId} />}
        {children}
      </AuthenticatedShell>
    </ReviewCalendarProvider>
  )
}
