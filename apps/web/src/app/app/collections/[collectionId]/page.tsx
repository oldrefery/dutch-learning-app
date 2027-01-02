import { collectionWordCount, spellingSyncEnabled } from '@woordenaar/domain'
import { Ellipsis, Plus, RotateCcw } from 'lucide-react'
import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Badge } from '@/components/ui/Badge'
import { CollectionWordList } from '@/features/collections/CollectionWordList'
import styles from '@/features/collections/CollectionDetail.module.css'
import { DeleteCollectionForm } from '@/features/collections/DeleteCollectionForm'
import { RenameCollectionForm } from '@/features/collections/RenameCollectionForm'
import {
  getOwnedCollectionDetail,
  listCollectionOverviews,
} from '@/features/collections/repository'
import { CollectionSharingPanel } from '@/features/sharing/CollectionSharingPanel'
import { DictionaryExportPanel } from '@/features/sharing/DictionaryExportPanel'
import { isDictionaryContentEnabled } from '@/features/dictionary/repository'
import { buildSharedCollectionUrl } from '@/features/sharing/shared-collection-domain'
import { requireAuthContext } from '@/lib/auth/session'

export default async function CollectionDetailPage({
  params,
  searchParams,
}: {
  searchParams?: Promise<{ moved?: string }>
  params: Promise<{ collectionId: string }>
}) {
  const auth = await requireAuthContext()
  const { collectionId } = await params
  const collection = await getOwnedCollectionDetail(auth.userId, collectionId)

  if (!collection) notFound()
  const moved = Number((await searchParams)?.moved)
  const targets =
    auth.accessLevel === 'full_access' && collection.totalWords > 0
      ? ((await listCollectionOverviews(auth.userId)) ?? [])
          .filter(c => c.id !== collection.id)
          .map(({ id, name, isShared }) => ({ id, name, isShared }))
      : []

  return (
    <section className={styles.detail}>
      {Number.isSafeInteger(moved) &&
        moved > 0 &&
        moved <= collection.totalWords && (
          <p role="status">
            Moved {collectionWordCount(moved)} here. Your progress is saved.
          </p>
        )}
      <header className={styles.header}>
        <Link className={styles.breadcrumb} href="/app/collections">
          Collections <span>/</span> <strong>{collection.name}</strong>
        </Link>

        <div className={styles.headingRow}>
          <div>
            <div className={styles.titleRow}>
              <h1 className={styles.title}>{collection.name}</h1>
              {collection.isShared && (
                <Badge tone="accent">⇄ Shared · link active</Badge>
              )}
            </div>
            <div className={styles.stats}>
              <span>{collection.totalWords} words</span>
              <span>
                {collection.masteredWords} reviewed 3+ times ·{' '}
                {collection.progressPercentage}%
              </span>
              <span className={styles.due}>{collection.dueWords} due</span>
            </div>
          </div>

          <div className={styles.actions}>
            {!auth.isGuest &&
              spellingSyncEnabled(process.env.NEXT_PUBLIC_SUPABASE_URL) && (
                <Link
                  className="dw-button dw-button--secondary"
                  href={'/app/teacher?collection=' + collection.id}
                >
                  Study with Teacher
                </Link>
              )}
            {collection.dueWords > 0 ? (
              <Link
                className="dw-button dw-button--primary"
                href={`/app/review?scope=collection-due&collectionId=${collection.id}`}
              >
                <RotateCcw aria-hidden="true" size={16} />
                Review this collection · {collection.dueWords}
              </Link>
            ) : (
              <span className="dw-button">Nothing due</span>
            )}
            {auth.accessLevel === 'full_access' && (
              <Link
                className="dw-button dw-button--secondary"
                href={`/app/collections/${collection.id}/words/new`}
              >
                <Plus aria-hidden="true" size={16} /> Add word
              </Link>
            )}
            <Link
              aria-label="Collection settings"
              className="dw-icon-button"
              href={`/app/collections/${collection.id}#collection-settings`}
            >
              <Ellipsis aria-hidden="true" size={18} />
            </Link>
          </div>
        </div>
      </header>

      <div className={styles.content}>
        <CollectionWordList
          collectionId={collection.id}
          words={collection.words}
        />

        <section className={styles.settings} id="collection-settings">
          <h2>Collection settings</h2>
          <div className={styles.settingsGrid}>
            {isDictionaryContentEnabled() && (
              <DictionaryExportPanel
                key={auth.userId}
                ownerId={auth.userId}
                collectionId={collection.id}
              />
            )}
            <CollectionSharingPanel
              collectionId={collection.id}
              initialState={{
                status: 'idle',
                message: null,
                isShared: collection.isShared,
                shareUrl:
                  collection.isShared && collection.shareToken
                    ? buildSharedCollectionUrl(collection.shareToken)
                    : null,
              }}
            />
            {auth.accessLevel === 'full_access' ? (
              <>
                <RenameCollectionForm
                  collectionId={collection.id}
                  currentName={collection.name}
                />
                <DeleteCollectionForm
                  key={JSON.stringify([
                    collection.name,
                    collection.isShared,
                    collection.words.map(w => w.id),
                    targets,
                  ])}
                  snapshot={{
                    ownerId: auth.userId,
                    sourceId: collection.id,
                    sourceName: collection.name,
                    sourceShared: collection.isShared,
                    wordIds: collection.words.map(w => w.id),
                  }}
                  targets={targets}
                />
              </>
            ) : (
              <div className="dw-surface dw-support" style={{ padding: 20 }}>
                This account has read-only access. Renaming and deletion are
                disabled.
              </div>
            )}
          </div>
        </section>
      </div>
    </section>
  )
}
