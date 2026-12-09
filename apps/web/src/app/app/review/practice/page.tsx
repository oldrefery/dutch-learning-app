import { isDictionaryFollowingEnabled } from '@/features/dictionary/repository'
import {
  preparePrepositionMaterial,
  prepositionDelivery,
  buildVocabularyPracticeQuestions,
} from '@woordenaar/domain'
import Link from 'next/link'
import { listOwnedDisplayWords } from '@/features/dictionary/owned-display-repository'
import { VocabularyPractice } from '@/features/review/VocabularyPractice'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'

export default async function VocabularyPracticePage() {
  const { userId, accessLevel } = await requireAuthContext()
  const words = await listOwnedDisplayWords(await createClient(), userId, {
    view: 'practice',
  })

  const legacy =
    prepositionDelivery(
      process.env.NEXT_PUBLIC_SUPABASE_URL,
      process.env.NEXT_PUBLIC_PREPOSITION_PRACTICE_MODE
    ) === 'legacy'
  return (
    <section className="mx-auto max-w-[640px]">
      <Link href="/app/review" className="dw-button dw-button--ghost">
        Back to review
      </Link>
      <h1 className="dw-page-title mt-3">Dutch articles and prepositions</h1>
      <VocabularyPractice
        key={userId}
        userId={userId}
        canAdd={accessLevel === 'full_access' || isDictionaryFollowingEnabled()}
        material={legacy ? undefined : preparePrepositionMaterial(words)}
        questions={{
          articles: buildVocabularyPracticeQuestions(words, 'articles'),
          prepositions: legacy
            ? buildVocabularyPracticeQuestions(words, 'prepositions')
            : [],
        }}
      />
    </section>
  )
}
