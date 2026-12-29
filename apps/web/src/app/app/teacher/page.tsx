import { redirect } from 'next/navigation'
import { spellingSyncEnabled } from '@woordenaar/domain'
import { listOwnedCollectionOptions } from '@/features/analysis/repository'
import { listOwnedDisplayWords } from '@/features/dictionary/owned-display-repository'
import { requireAuthContext } from '@/lib/auth/session'
import { createClient } from '@/lib/supabase/server'
import { Teacher } from '@/features/review/Teacher'

export default async function TeacherPage({
  searchParams,
}: {
  searchParams: Promise<{ collection?: string; view?: string }>
}) {
  const { userId, isGuest, accessLevel } = await requireAuthContext()
  if (isGuest || !spellingSyncEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL))
    redirect('/app/collections')
  const [words, collections, { collection, view }] = await Promise.all([
    listOwnedDisplayWords(await createClient(), userId, { view: 'practice' }),
    listOwnedCollectionOptions(userId),
    searchParams,
  ])
  if (collection !== undefined && !collections.some(c => c.id === collection))
    redirect('/app/collections')
  const cards = words.map(w => ({
    user_id: userId,
    collection_id: w.collection_id ?? null,
    created_at: w.created_at,
    next_review_date: w.next_review_date,
    last_reviewed_at: w.last_reviewed_at,
    word_id: w.word_id,
    dictionary: w.dictionary
      ? { reference: w.dictionary.reference }
      : undefined,
    dutch_lemma: w.dutch_lemma,
    part_of_speech: w.part_of_speech,
    article: w.article,
    preposition: w.preposition,
    plural: w.plural,
    is_expression: w.is_expression,
    is_reflexive: w.is_reflexive,
    is_separable: w.is_separable,
    translations: w.translations,
    synonyms: w.synonyms,
    examples: null,
    dictionary_content_conflict: w.dictionary_content_conflict,
  }))
  return (
    <Teacher
      key={userId + collection + accessLevel + view}
      insights={view === 'insights'}
      localOnly={accessLevel !== 'full_access'}
      owner={userId}
      cards={cards}
      collections={collections}
      collection={collection}
    />
  )
}
