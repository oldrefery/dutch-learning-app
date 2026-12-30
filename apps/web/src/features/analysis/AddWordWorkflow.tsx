'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  exactPhraseInput,
  matchesWordVariant,
  parseWordVariantInput,
  readWordVariant,
  wordVariantChoiceLabel,
  wordVariantInputLabel,
  type DictionaryCollectionExportV2,
  type WordVariant,
  type WordVariantChoice,
} from '@woordenaar/domain'
import { lookupPublishedMeanings } from './dictionary-meaning-lookup'
import { PublishedWordReview } from './PublishedWordReview'
import {
  useActionState,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { WordDetailCard } from '@/features/words/WordDetailCard'
import type { CollectionOption } from '@/features/words/repository'
import { useWebSettings } from '@/features/settings/useWebSettings'
import { OwnedPhraseCard } from './OwnedPhraseCard'
import {
  findOwnedPhrase,
  findOwnedSemanticDuplicate,
  saveAnalyzedWord,
} from './actions'
import {
  analyzeWordVariant,
  findWordImages,
  getNextImageOffset,
} from './analysis-client'
import {
  mergeWordImageOptions,
  normalizeDutchInput,
  serializeWordAnalysis,
} from './analysis-contract'
import type {
  AnalysisMetadata,
  WordAnalysis,
  WordImageOption,
} from './analysis-contract'
import { buildAnalysisPreview } from './analysis-preview'
import type { DuplicateWordResult } from './form-state'
import { INITIAL_ADD_WORD_ACTION_STATE } from './form-state'
import { ImageOptionGrid } from './ImageOptionGrid'
import { WordIllustrationPicker } from './WordIllustrationPicker'
import styles from './AddWordWorkflow.module.css'
import { PublishedMeaningAddWord } from './PublishedMeaningAddWord'

const matchingPublishedEntries = (
  document: DictionaryCollectionExportV2,
  selected: WordVariant
) =>
  document.entries.filter(({ content }) =>
    matchesWordVariant(
      {
        lemma: content.dutch_lemma,
        partOfSpeech: content.part_of_speech ?? '',
        article:
          content.article === 'de' || content.article === 'het'
            ? content.article
            : undefined,
      },
      selected
    )
  )

const subscribeToConnectivity = (listener: () => void) => {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

const getConnectivitySnapshot = () => navigator.onLine
const getConnectivityServerSnapshot = () => true

const AnalysisMetadataBadge = ({
  metadata,
}: {
  metadata: AnalysisMetadata
}) => (
  <Badge tone={metadata.cacheHit ? 'neutral' : 'success'}>
    {metadata.cacheHit
      ? `Cached analysis${metadata.usageCount ? ` · used ${metadata.usageCount} times` : ''}`
      : metadata.forceRefresh
        ? 'Fresh AI reanalysis'
        : 'Fresh AI analysis'}
  </Badge>
)

const ImageOptions = ({
  analysis,
  images,
  loading,
  saving,
  onUsingIllustration,
  onLoad,
  onLoadMore,
  onSelect,
}: {
  analysis: WordAnalysis
  images: WordImageOption[]
  loading: boolean
  saving: boolean
  onUsingIllustration: (using: boolean) => void
  onLoad: () => void
  onLoadMore: () => void
  onSelect: (url: string) => void
}) => {
  const [usingIllustration, setUsingIllustration] = useState(false)
  return (
    <section className={styles.imagePanel}>
      <div className={styles.panelHeader}>
        <div>
          <h2 className="text-lg font-semibold">Choose an image</h2>
          <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
            Search uses “{analysis.translations.en[0]}” and the analyzed
            context.
          </p>
        </div>
        <Button
          disabled={loading || usingIllustration}
          onClick={onLoad}
          type="button"
          variant="secondary"
        >
          {loading ? 'Finding images…' : 'Find other images'}
        </Button>
      </div>

      <p className="text-sm">
        This image is personal. Save and link the word to a dictionary meaning
        to share an illustration.
      </p>
      <WordIllustrationPicker
        currentImageUrl={analysis.imageUrl}
        disabled={saving}
        dutchLemma={analysis.dutchLemma}
        onUse={onSelect}
        onUsingChange={using => {
          setUsingIllustration(using)
          onUsingIllustration(using)
        }}
        translation={analysis.translations.en[0] ?? ''}
      />

      {images.length > 0 && (
        <>
          <fieldset className="mt-5" disabled={usingIllustration}>
            <ImageOptionGrid
              currentImageUrl={analysis.imageUrl}
              images={images}
              onSelect={onSelect}
            />
          </fieldset>
          <Button
            className="mt-4"
            disabled={loading || usingIllustration}
            onClick={onLoadMore}
            type="button"
            variant="secondary"
          >
            {loading ? 'Loading…' : 'Load more'}
          </Button>
        </>
      )}
    </section>
  )
}

interface AddWordWorkflowProps {
  collections: CollectionOption[]
  initialCollectionId: string
  initialWord?: string
  useStoredCollectionPreference?: boolean
  userId: string
  canAnalyze?: boolean
  followingEnabled?: boolean
}

export function AddWordWorkflow(props: AddWordWorkflowProps) {
  if (props.followingEnabled && !props.canAnalyze)
    return (
      <FollowingAddWordWorkflow
        key={props.userId + ':' + (props.initialWord ?? '')}
        {...props}
      />
    )
  return (
    <AnalyzeWordWorkflow
      key={props.userId + ':' + (props.initialWord ?? '')}
      {...props}
    />
  )
}

function FollowingAddWordWorkflow(props: AddWordWorkflowProps) {
  const { settings } = useWebSettings(props.userId)
  const preferred =
    props.useStoredCollectionPreference &&
    props.collections.some(row => row.id === settings.lastSelectedCollectionId)
      ? settings.lastSelectedCollectionId
      : props.initialCollectionId
  const collections = useMemo(
    () => [
      ...props.collections.filter(row => row.id === preferred),
      ...props.collections.filter(row => row.id !== preferred),
    ],
    [props.collections, preferred]
  )
  return (
    <PublishedMeaningAddWord
      initialWord={props.initialWord}
      ownerId={props.userId}
      collections={collections}
      followingEnabled
    />
  )
}

function AnalyzeWordWorkflow({
  initialWord = '',
  collections,
  initialCollectionId,
  useStoredCollectionPreference = false,
  userId,
  followingEnabled = false,
}: AddWordWorkflowProps) {
  const router = useRouter()
  const [showDictionaryTools, setShowDictionaryTools] = useState(false)
  const [published, setPublished] =
    useState<DictionaryCollectionExportV2 | null>(null)
  const [inputWord, setInputWord] = useState(initialWord)
  const [choices, setChoices] = useState<WordVariantChoice[]>([])
  const [selectedVariant, setSelectedVariant] = useState<WordVariant>()
  const meaningTitle =
    choices.length === 1 ? 'Is this the meaning you want?' : 'Choose a meaning'
  const selectedChoice = choices.find(choice => choice === selectedVariant)
  const activeRequest = useRef<symbol | null>(null)
  const [analysis, setAnalysis] = useState<WordAnalysis | null>(null)
  const [usingIllustration, setUsingIllustration] = useState(false)
  const [metadata, setMetadata] = useState<AnalysisMetadata | null>(null)
  const [duplicate, setDuplicate] = useState<DuplicateWordResult | null>(null)
  const [analysisError, setAnalysisError] = useState<string | null>(null)
  const [duplicateError, setDuplicateError] = useState<string | null>(null)
  const [phase, setPhase] = useState<
    'lookup' | 'analysis' | 'duplicates' | null
  >(null)
  const isAnalyzing = phase !== null
  const status =
    phase === 'lookup'
      ? 'Looking up this word…'
      : phase === 'duplicates'
        ? 'Checking for duplicates…'
        : 'Analyzing…'
  const [images, setImages] = useState<WordImageOption[]>([])
  const [imageOffset, setImageOffset] = useState(0)
  const [imageError, setImageError] = useState<string | null>(null)
  const [isLoadingImages, setIsLoadingImages] = useState(false)
  const [selectedCollectionOverride, setSelectedCollectionOverride] = useState<
    string | null
  >(null)
  const { isHydrated, settings, update } = useWebSettings(userId)
  const storedCollectionId = collections.some(
    collection => collection.id === settings.lastSelectedCollectionId
  )
    ? settings.lastSelectedCollectionId
    : null
  const selectedCollectionId =
    selectedCollectionOverride ??
    (isHydrated && useStoredCollectionPreference
      ? (storedCollectionId ?? initialCollectionId)
      : initialCollectionId)
  const isOnline = useSyncExternalStore(
    subscribeToConnectivity,
    getConnectivitySnapshot,
    getConnectivityServerSnapshot
  )
  const [saveState, saveAction, isSaving] = useActionState(
    saveAnalyzedWord,
    INITIAL_ADD_WORD_ACTION_STATE
  )

  const selectCollection = (collectionId: string) => {
    setSelectedCollectionOverride(collectionId)
    update({ lastSelectedCollectionId: collectionId })
  }

  const checkDuplicate = async (
    nextAnalysis: WordAnalysis,
    request: symbol
  ) => {
    setDuplicate(null)
    setDuplicateError(null)
    try {
      const result = await findOwnedSemanticDuplicate(
        serializeWordAnalysis(nextAnalysis)
      )
      if (activeRequest.current === request) setDuplicate(result)
    } catch {
      if (activeRequest.current !== request) return
      setDuplicateError('Duplicate check is temporarily unavailable.')
    }
  }

  const runAnalysis = async (forceRefresh: boolean, choice?: WordVariant) => {
    if (activeRequest.current || isSaving) return
    const requested = parseWordVariantInput(inputWord)
    const validation = normalizeDutchInput(requested.word)
    if (requested.error || validation.error) {
      setAnalysisError(requested.error ?? validation.error)
      return
    }

    const request = Symbol()
    activeRequest.current = request
    const stale = () => activeRequest.current !== request
    const selected = choice ?? selectedVariant
    if (choice) setSelectedVariant(choice)
    setPhase('lookup')
    setAnalysisError(null)
    setImageError(null)
    setImages([])
    setImageOffset(0)
    setDuplicateError(null)
    setPublished(null)
    setAnalysis(null)
    setMetadata(null)
    setDuplicate(null)

    try {
      const phrase = exactPhraseInput(inputWord)
      if (phrase && !forceRefresh && !selected) {
        const owned = await findOwnedPhrase(userId, phrase)
        if (stale()) return
        if (owned) {
          setDuplicate(owned)
          setChoices([])
          return
        }
        if (followingEnabled) {
          const document = await lookupPublishedMeanings(
            userId,
            phrase,
            true,
            () => {},
            true
          )
          if (stale()) return
          if (document.entries.length) {
            setPublished(document)
            setChoices([])
            return
          }
        }
      }
      const lookup = (word: string) =>
        lookupPublishedMeanings(userId, word, true, () => {}, true)
      if (
        !forceRefresh &&
        followingEnabled &&
        (selected || requested.partOfSpeech)
      ) {
        const document = await lookup(selected?.lemma ?? inputWord)
        if (stale()) return
        const entries = selected
          ? matchingPublishedEntries(document, selected)
          : document.entries
        if (
          entries.length &&
          (selected ||
            requested.partOfSpeech !== 'noun' ||
            requested.article ||
            entries.length > 1)
        ) {
          setChoices([])
          setPublished({ ...document, entries })
          return
        }
      }
      setPhase('analysis')
      const result = await analyzeWordVariant(
        userId,
        inputWord,
        forceRefresh,
        selected
      )
      if (stale()) return
      if (result.kind === 'choices') {
        setSelectedVariant(undefined)
        setChoices(result.choices)
        return
      }
      const resolved = readWordVariant({
        lemma: result.analysis.dutchLemma,
        partOfSpeech: result.analysis.partOfSpeech,
        article: result.analysis.article,
      })
      setSelectedVariant(resolved ?? selected)
      setChoices([])
      if (
        !forceRefresh &&
        followingEnabled &&
        !requested.partOfSpeech &&
        !selected &&
        resolved
      ) {
        setPhase('lookup')
        const document = await lookup(resolved.lemma)
        if (stale()) return
        const entries = matchingPublishedEntries(document, resolved)
        if (entries.length) {
          setPublished({ ...document, entries })
          return
        }
      }
      setAnalysis(result.analysis)
      setMetadata(result.metadata)
      setPhase('duplicates')
      await checkDuplicate(result.analysis, request)
    } catch (error) {
      if (stale()) return
      setAnalysisError(
        error instanceof Error
          ? error.message
          : 'Could not analyze this word. Please try again.'
      )
    } finally {
      if (!stale()) {
        activeRequest.current = null
        setPhase(null)
      }
    }
  }

  const loadImages = async (loadMore: boolean) => {
    if (!analysis) return
    const nextOffset = loadMore ? getNextImageOffset(imageOffset) : 0
    setIsLoadingImages(true)
    setImageError(null)

    try {
      const nextImages = await findWordImages(analysis, nextOffset)
      setImages(current =>
        loadMore ? mergeWordImageOptions(current, nextImages) : nextImages
      )
      setImageOffset(nextOffset)
    } catch (error) {
      setImageError(
        error instanceof Error ? error.message : 'Could not load image options.'
      )
    } finally {
      setIsLoadingImages(false)
    }
  }

  const collectionField = (
    <label className={styles.destination}>
      {analysis || published ? 'Save to collection' : 'Collection'}
      <select
        className={styles.collectionSelect}
        disabled={isSaving}
        name="collectionId"
        onChange={event => selectCollection(event.target.value)}
        value={selectedCollectionId}
      >
        {collections.map(collection => (
          <option key={collection.id} value={collection.id}>
            {collection.name}
          </option>
        ))}
      </select>
    </label>
  )
  const startOver = () => {
    activeRequest.current = null
    setPhase(null)
    setPublished(null)
    setInputWord('')
    setChoices([])
    setSelectedVariant(undefined)
    setAnalysis(null)
    setMetadata(null)
    setDuplicate(null)
    setAnalysisError(null)
    setDuplicateError(null)
    setImages([])
    setImageOffset(0)
    setImageError(null)
  }

  return (
    <div className={styles.workflow}>
      <form
        className={styles.capture}
        onSubmit={event => {
          event.preventDefault()
          void runAnalysis(false)
        }}
      >
        {!isOnline && (
          <p className={styles.error} role="status">
            You are offline. Your word stays here; analysis becomes available
            again when the connection returns.
          </p>
        )}
        <label className={styles.captureLabel} htmlFor="dutch-word">
          Dutch word or expression
        </label>
        <div className={styles.captureRow}>
          <input
            autoComplete="off"
            className={styles.captureInput}
            disabled={isSaving}
            id="dutch-word"
            maxLength={120}
            onChange={event => {
              startOver()
              setInputWord(event.target.value)
            }}
            placeholder="e.g. het huis or meenemen"
            required
            value={inputWord}
          />
          <Button
            className={styles.captureButton}
            disabled={isAnalyzing || isSaving || !isOnline}
            type="submit"
          >
            {analysisError ? 'Retry' : 'Analyze'}
          </Button>
        </div>
        <div className={styles.collectionRow}>
          {!published && !analysis && collectionField}
          <div className={styles.alternateLinks}>
            <Link href="/app/batch-capture">Add a list</Link>
            <Link href="/app/starter-pack">Use starter pack</Link>
          </div>
        </div>
        <p className={styles.hint}>{wordVariantInputLabel(inputWord)}</p>
        {selectedChoice ? (
          <div className={styles.analyzing}>
            <p role="status">
              {isAnalyzing ? status + ' ' : 'Selected meaning · '}
              {wordVariantChoiceLabel(selectedChoice, 'en')} /{' '}
              {selectedChoice.translations.ru}
            </p>
            {analysisError && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => {
                  setSelectedVariant(undefined)
                  setAnalysisError(null)
                }}
              >
                Change meaning
              </Button>
            )}
          </div>
        ) : (
          isAnalyzing && (
            <div role="status" className={styles.analyzing}>
              <progress aria-hidden="true" className={styles.pending} />
              {status}
            </div>
          )
        )}
        {analysisError && (
          <p aria-live="polite" className={styles.error} role="alert">
            {analysisError}
          </p>
        )}
      </form>

      {!selectedChoice && choices.length > 0 && (
        <section aria-label={meaningTitle} className={styles.variantChoices}>
          <h2>{meaningTitle}</h2>
          {choices.map(choice => (
            <Button
              key={JSON.stringify([
                choice.lemma,
                choice.partOfSpeech,
                choice.article,
              ])}
              type="button"
              variant="secondary"
              disabled={isAnalyzing || isSaving || !isOnline}
              onClick={() => void runAnalysis(false, choice)}
            >
              {wordVariantChoiceLabel(choice, 'en')} / {choice.translations.ru}
            </Button>
          ))}
        </section>
      )}

      {duplicate && !analysis && (
        <OwnedPhraseCard
          key={duplicate.wordId}
          phrase={inputWord}
          word={duplicate}
          targetId={selectedCollectionId}
        />
      )}
      {published && (
        <PublishedWordReview
          key={published.entries
            .map(e => e.shared_reference?.reference.entry_id)
            .join(',')}
          document={published}
          onUpdated={next =>
            setPublished(current => (current === published ? next : current))
          }
          collectionField={collectionField}
          collectionId={selectedCollectionId}
          userId={userId}
          onSaved={id =>
            router.push(
              `/app/collections/${selectedCollectionId}/words/${id}?saved=1`
            )
          }
        />
      )}
      {collections.length === 0 && (
        <Link href="/app/collections">Create a collection to save words</Link>
      )}
      {analysis && metadata && (
        <>
          {duplicateError && (
            <p className="text-sm text-amber-700 dark:text-amber-300">
              {duplicateError} Saving still performs a database-backed duplicate
              check.
            </p>
          )}

          <div className={styles.cardWrap}>
            <WordDetailCard
              showProgress={false}
              afterTranslations={
                duplicate ? (
                  <div className={styles.duplicate} role="status">
                    This semantic word already exists
                    {duplicate.collectionName
                      ? ` in “${duplicate.collectionName}”`
                      : ' in your vocabulary'}
                    .
                    {duplicate.collectionId && (
                      <Link
                        className="ml-2 font-medium underline"
                        href={`/app/collections/${duplicate.collectionId}/words/${duplicate.wordId}`}
                      >
                        Open it
                      </Link>
                    )}
                  </div>
                ) : (
                  collections.length > 0 && (
                    <form action={saveAction} className={styles.savePanel}>
                      <input name="ownerId" type="hidden" value={userId} />
                      <input
                        name="analysis"
                        type="hidden"
                        value={serializeWordAnalysis(analysis)}
                      />
                      <div className={styles.saveRow}>
                        {collectionField}
                        <Button
                          disabled={
                            isAnalyzing ||
                            isSaving ||
                            usingIllustration ||
                            !selectedCollectionId
                          }
                          type="submit"
                        >
                          {isSaving ? 'Saving…' : 'Save word'}
                        </Button>
                      </div>
                      {saveState.fieldErrors?.collectionId && (
                        <p className="mt-2 text-sm text-red-600 dark:text-red-400">
                          {saveState.fieldErrors.collectionId}
                        </p>
                      )}
                      {saveState.fieldErrors?.analysis && (
                        <p className="mt-2 text-sm text-red-600 dark:text-red-400">
                          {saveState.fieldErrors.analysis}
                        </p>
                      )}
                      {saveState.message && (
                        <p
                          aria-live="polite"
                          className="mt-3 text-sm text-red-600 dark:text-red-400"
                          role="alert"
                        >
                          {saveState.message}
                        </p>
                      )}
                    </form>
                  )
                )
              }
              word={buildAnalysisPreview(analysis)}
            />
          </div>

          <div className={styles.resultHeader}>
            <AnalysisMetadataBadge metadata={metadata} />
            <div className={styles.resultActions}>
              <Button
                disabled={isAnalyzing || isSaving || usingIllustration}
                onClick={() => void runAnalysis(true)}
                type="button"
                variant="secondary"
              >
                Analyze again with fresh AI
              </Button>
              <Button
                disabled={isSaving}
                onClick={startOver}
                type="button"
                variant="ghost"
              >
                Start over
              </Button>
            </div>
          </div>

          <ImageOptions
            key={JSON.stringify([
              analysis.dutchLemma,
              analysis.translations.en[0],
            ])}
            analysis={analysis}
            images={images}
            loading={isLoadingImages}
            saving={isSaving}
            onUsingIllustration={setUsingIllustration}
            onLoad={() => void loadImages(false)}
            onLoadMore={() => void loadImages(true)}
            onSelect={url =>
              setAnalysis(current =>
                current ? { ...current, imageUrl: url } : current
              )
            }
          />
          {imageError && (
            <p className="text-sm text-red-600 dark:text-red-400" role="alert">
              {imageError}
            </p>
          )}
        </>
      )}
      {followingEnabled && (
        <details
          onToggle={event => setShowDictionaryTools(event.currentTarget.open)}
        >
          <summary>Shared dictionary requests and imports</summary>
          {showDictionaryTools && (
            <FollowingAddWordWorkflow
              collections={collections}
              initialCollectionId={initialCollectionId}
              userId={userId}
              followingEnabled
            />
          )}
        </details>
      )}
    </div>
  )
}
