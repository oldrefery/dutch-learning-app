import { buildVocabularyPracticeQuestions } from '@woordenaar/domain'
import Link from 'next/link'
import { listOwnedDisplayWords } from '@/features/dictionary/owned-display-repository'
import { VocabularyPractice } from '@/features/review/VocabularyPractice'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'

export default async function VocabularyPracticePage() {
  const { userId } = await requireAuthContext()
  const words = await listOwnedDisplayWords(await createClient(), userId, {
    view: 'practice',
  })

  return (
    <section className="mx-auto max-w-[640px]">
      <Link href="/app/review" className="dw-button dw-button--ghost">
        Back to review
      </Link>
      <h1 className="dw-page-title mt-3">Dutch articles and prepositions</h1>
      <VocabularyPractice
        key={userId}
        userId={userId}
        questions={{
          articles: buildVocabularyPracticeQuestions(words, 'articles'),
          prepositions: buildVocabularyPracticeQuestions(words, 'prepositions'),
        }}
      />
    </section>
  )
}
