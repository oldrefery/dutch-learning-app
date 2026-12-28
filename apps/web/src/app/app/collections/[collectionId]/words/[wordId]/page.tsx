import { MiniLesson } from '@/features/review/MiniLesson'
import Link from 'next/link'
import { CollectionSharedAnalysis } from '@/features/analysis/CollectionSharedAnalysis'
import { DictionaryRevisionForm } from '@/features/dictionary/DictionaryRevisionForm'
import { notFound } from 'next/navigation'
import { WordDetailCard } from '@/features/words/WordDetailCard'
import { MarkAnalysisSaved } from '@/features/history/MarkAnalysisSaved'
import { WordImageManager } from '@/features/words/WordImageManager'
import { WordManagementForms } from '@/features/words/WordManagementForms'
import styles from '@/features/words/WordPage.module.css'
import { getOwnedWordPageData } from '@/features/words/repository'
import { requireAuthContext } from '@/lib/auth/session'
import { FollowingWordDetail } from '@/features/dictionary/FollowingWordDetail'
import { isDictionaryFollowingEnabled } from '@/features/dictionary/repository'

export default async function WordDetailPage({
  params,
  searchParams,
}: {
  searchParams?: Promise<{ saved?: string }>
  params: Promise<{ collectionId: string; wordId: string }>
}) {
  const auth = await requireAuthContext()
  const { collectionId, wordId } = await params
  const data = await getOwnedWordPageData(auth.userId, collectionId, wordId)

  if (!data) notFound()
  const followingEnabled = isDictionaryFollowingEnabled()
  const canRefreshShared =
    auth.accessLevel === 'full_access' && followingEnabled

  return (
    <section className={styles.page}>
      <MarkAnalysisSaved
        collectionName={data.collection.name}
        dutchLemma={data.word.dutchLemma}
        userId={auth.userId}
      />
      <nav aria-label="Breadcrumb" className={styles.breadcrumb}>
        <Link href="/app/collections">Collections</Link> <span>/</span>{' '}
        <Link href={`/app/collections/${data.collection.id}`}>
          {data.collection.name}
        </Link>{' '}
        <span>/</span> <strong>{data.word.dutchLemma}</strong>
      </nav>
      {(await searchParams)?.saved === '1' && (
        <p role="status" className="dw-practice-correct">
          ✓ Saved to {data.collection.name}
        </p>
      )}
      <MiniLesson
        key={auth.userId + data.word.id}
        owner={auth.userId}
        collection={data.collection.id}
        word={{
          word_id: data.word.id,
          dutch_lemma: data.word.dutchLemma,
          part_of_speech: data.word.partOfSpeech,
          article: data.word.article,
          preposition: data.word.preposition,
          translations: data.word.translations,
          is_expression: data.word.isExpression,
          is_reflexive: data.word.isReflexive,
          is_separable: data.word.isSeparable,
          examples: data.word.examples.map(({ nl }) => ({ nl })),
          grammarReference: data.word.dictionary?.reference,
          plural: data.word.plural,
        }}
      />

      {canRefreshShared && (
        <div className={styles.sharedAnalysis}>
          <CollectionSharedAnalysis
            key={`${auth.userId}:${data.word.id}`}
            userId={auth.userId}
            lemma={data.word.dutchLemma}
            article={data.word.article}
            partOfSpeech={data.word.partOfSpeech}
            entryId={data.word.dictionary?.reference?.entry_id}
          />
        </div>
      )}

      <div className={styles.cardWrap}>
        {data.word.dictionary?.mode === 'follow' ? (
          <FollowingWordDetail
            key={`${auth.userId}:${data.word.id}:${'headSequence' in data.word.dictionary ? data.word.dictionary.headSequence : ''}`}
            word={data.word}
            userId={auth.userId}
            followingEnabled={followingEnabled}
            allowStart={!canRefreshShared}
          />
        ) : (
          <WordDetailCard
            userId={auth.userId}
            headingLevel="h1"
            word={data.word}
          />
        )}
      </div>

      {data.word.dutchOriginal &&
        data.word.dutchOriginal !== data.word.dutchLemma && (
          <p className={styles.origin}>
            Analysed from · {data.word.dutchOriginal}
          </p>
        )}

      {auth.accessLevel === 'full_access' && (
        <section className={styles.management}>
          <div className={styles.managementTitle}>
            <span className="dw-label">Image</span>
          </div>
          <WordImageManager
            userId={auth.userId}
            key={`${auth.userId}:${data.word.id}:${data.word.dictionary?.contentVersion ?? 'legacy'}`}
            collectionId={data.collection.id}
            word={data.word}
          />
        </section>
      )}

      <section className={styles.management}>
        <div className={styles.managementTitle}>
          <span className="dw-label">Word actions</span>
        </div>
        <div className={styles.managementStack}>
          {auth.accessLevel === 'full_access' &&
            data.word.dictionary?.availableRevision && (
              <DictionaryRevisionForm
                key={`${data.word.id}:${data.word.dictionary.contentVersion}`}
                collectionId={data.collection.id}
                wordId={data.word.id}
                dictionary={data.word.dictionary}
              />
            )}
          <WordManagementForms
            key={`${data.word.id}:${data.word.dictionary?.contentVersion ?? 'legacy'}`}
            contentVersion={data.word.dictionary?.contentVersion}
            canUseAi={
              auth.accessLevel === 'full_access' &&
              data.word.dictionary?.mode !== 'follow'
            }
            collectionId={data.collection.id}
            moveTargets={data.moveTargets}
            wordId={data.word.id}
          />
        </div>
      </section>
    </section>
  )
}
