import { isDictionaryFollowingEnabled } from '@/features/dictionary/repository'
import {
  grammarLibrary,
  spellingSyncEnabled,
  presentMaterial,
  firstLessonEnabled,
  preparePrepositionMaterial,
  buildVocabularyPracticeQuestions,
  prepareSpellingMaterial,
} from '@woordenaar/domain'
import { listOwnedCollectionOptions } from '@/features/analysis/repository'
import { listCollectionOverviews } from '@/features/collections/repository'
import Link from 'next/link'
import { listOwnedDisplayWords } from '@/features/dictionary/owned-display-repository'
import { ScopedPractice } from '@/features/review/ScopedPractice'
import { webPracticeDelivery } from '@/features/review/prepositionDelivery'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'

export default async function VocabularyPracticePage({
  searchParams,
}: {
  searchParams?: Promise<{
    today?: string
    adaptive?: string
    grammar?: string
  }>
}) {
  const { userId, accessLevel, isGuest } = await requireAuthContext()
  const today =
    !isGuest &&
    (await searchParams)?.today === '1' &&
    firstLessonEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)
  const available =
    !isGuest && firstLessonEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)
  const adaptive = available && !today && (await searchParams)?.adaptive === '1'
  const grammar =
    !isGuest &&
    process.env.NEXT_PUBLIC_GRAMMAR_BANK !== 'off' &&
    spellingSyncEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL)
  const short =
    grammar && !today && !adaptive && (await searchParams)?.grammar === '1'
  const collections = today ? await listCollectionOverviews(userId) : null
  const todayDue = today
    ? (collections?.reduce((n, c) => n + c.dueWords, 0) ?? 0)
    : undefined
  const [words, options] = await Promise.all([
    listOwnedDisplayWords(await createClient(), userId, { view: 'practice' }),
    grammar && !collections
      ? listOwnedCollectionOptions(userId).catch(() => [])
      : (collections ?? []),
  ])

  const legacy = webPracticeDelivery(userId) === 'legacy'
  return (
    <section className="mx-auto max-w-[640px]">
      <Link
        href={today ? '/app/collections' : '/app/review'}
        className="dw-button dw-button--ghost"
      >
        {today ? 'Back to collections' : 'Back to review'}
      </Link>
      <h1 className="dw-page-title mt-3">
        {today ? "Today's practice" : 'Dutch practice'}
      </h1>
      <ScopedPractice
        todayDue={todayDue}
        initialGrammar={short}
        key={userId + String(today) + String(adaptive) + String(short)}
        adaptiveAvailable={available}
        initialAdaptive={adaptive}
        userId={userId}
        canAdd={accessLevel === 'full_access' || isDictionaryFollowingEnabled()}
        present={
          isGuest || process.env.NEXT_PUBLIC_PRESENT_PRACTICE === 'off'
            ? undefined
            : presentMaterial(words)
        }
        library={
          grammar
            ? grammarLibrary(
                words.map(w => ({
                  ...w,
                  grammarReference: w.dictionary?.reference,
                })),
                options
              )
            : undefined
        }
        spelling={prepareSpellingMaterial(words)}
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
