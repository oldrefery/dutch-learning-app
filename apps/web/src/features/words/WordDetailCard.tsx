'use client'

import { useSharedIllustration } from './useSharedIllustration'
import { useLearningProfile } from '@/features/settings/useLearningProfile'
import { illustrationForCard, prepositionTip } from '@woordenaar/domain'
import { CefrBadge } from '@/features/dictionary/CefrBadge'
import {
  additionalPreposition,
  findMnemonicIllustration,
  getMasteryProgressPercentage,
  getWordKnowledgeLevel,
} from '@woordenaar/domain'
import { Badge } from '@/components/ui/Badge'
import { AudioButton } from './AudioButton'
import { MnemonicImage } from './MnemonicImage'
import { SavedWordImage } from './SavedWordImage'
import { getHeadwordArticle } from './dutch-headword'
import { canRenderWordImage, isStoredWordIllustration } from './word-detail'
import type { WordDetail, WordExample } from './word-detail'
import styles from './WordDetailCard.module.css'

function PrepositionTip({ owner, prep }: { owner?: string; prep: string }) {
  const { scope } = useLearningProfile(owner ?? '')
  return <Badge tone="accent">{prepositionTip(prep, scope?.language)}</Badge>
}

function CardSection({
  children,
  className = '',
  title,
}: {
  children: React.ReactNode
  className?: string
  title: string
}) {
  return (
    <section className={`${styles.section} ${className}`}>
      <h2 className={styles.sectionTitle}>{title}</h2>
      {children}
    </section>
  )
}

function TranslationBlock({
  language,
  translations,
}: {
  language: 'English' | 'Russian'
  translations: string[]
}) {
  if (translations.length === 0) return null
  const [primary, ...alternates] = translations

  return (
    <div className={styles.languageBlock}>
      <span className="dw-label">{language}</span>
      <span
        className={
          language === 'English'
            ? styles.primaryTranslation
            : styles.russianTranslation
        }
      >
        {primary}
      </span>
      {alternates.length > 0 && (
        <div className={styles.alternates}>
          {alternates.map(translation => (
            <span className={styles.alternate} key={translation}>
              {translation}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

function Examples({ examples }: { examples: WordExample[] }) {
  if (examples.length === 0) return null

  return (
    <CardSection title="Examples">
      <div className={styles.examples}>
        {examples.map(example => (
          <article
            className={styles.example}
            key={`${example.nl}-${example.en}`}
          >
            <p className={styles.exampleDutch}>{example.nl}</p>
            <p className={styles.exampleEnglish}>{example.en}</p>
            {example.ru && (
              <p className={styles.exampleRussian}>{example.ru}</p>
            )}
          </article>
        ))}
      </div>
    </CardSection>
  )
}

function Grammar({ word }: { word: WordDetail }) {
  const rows = [
    ['Present', word.conjugation?.present],
    ['Past sg', word.conjugation?.simplePast],
    ['Past pl', word.conjugation?.simplePastPlural],
    ['Participle', word.conjugation?.pastParticiple],
    ['Plural', word.plural],
    ['Prefix', word.prefixPart],
    ['Root', word.rootVerb],
  ].filter((row): row is [string, string] => Boolean(row[1]))

  if (rows.length === 0) return null

  return (
    <CardSection title="Grammar">
      <dl className={styles.definitionGrid}>
        {rows.map(([label, value]) => (
          <div className="contents" key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </CardSection>
  )
}

function Relations({ word }: { word: WordDetail }) {
  if (word.synonyms.length === 0 && word.antonyms.length === 0) return null

  return (
    <div className={styles.section}>
      {word.synonyms.length > 0 && (
        <CardSection title="Synonyms">
          <div className={styles.relations}>
            {word.synonyms.map(synonym => (
              <span className={styles.relation} key={synonym}>
                {synonym}
              </span>
            ))}
          </div>
        </CardSection>
      )}
      {word.antonyms.length > 0 && (
        <CardSection title="Antonyms">
          <div className={styles.relations}>
            {word.antonyms.map(antonym => (
              <span
                className={`${styles.relation} ${styles.relationAntonym}`}
                key={antonym}
              >
                {antonym}
              </span>
            ))}
          </div>
        </CardSection>
      )}
    </div>
  )
}

function Usage({ word }: { word: WordDetail }) {
  if (!word.usageNotes) return null

  return (
    <CardSection title="Usage guidance">
      {word.usageNotes.summary && (
        <p className={styles.usageSummary}>{word.usageNotes.summary}</p>
      )}
      {word.usageNotes.contrasts.length > 0 && (
        <div className={styles.contrasts}>
          {word.usageNotes.contrasts.map(contrast => (
            <article className={styles.contrast} key={contrast.term}>
              <div>
                <span className={styles.contrastTitle}>{contrast.term}</span>
                <span className={styles.contrastLabel}>Confused with</span>
              </div>
              <p className={styles.contrastText}>{contrast.distinction}</p>
              {contrast.example && (
                <p className={styles.contrastExample}>
                  {contrast.example.nl} — {contrast.example.en}
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </CardSection>
  )
}

function formatDate(value: string | null): string {
  if (!value) return 'NEVER'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'UNSCHEDULED'
  return new Intl.DateTimeFormat('en', {
    day: 'numeric',
    month: 'short',
  })
    .format(date)
    .toUpperCase()
}

function Progress({ word }: { word: WordDetail }) {
  const progress = getMasteryProgressPercentage(word.repetitionCount)
  const knowledgeLevel = getWordKnowledgeLevel(word.repetitionCount)
  const status =
    knowledgeLevel === 'new'
      ? 'New'
      : knowledgeLevel === 'established'
        ? 'Reviewed 3+ times'
        : 'Learning'

  return (
    <CardSection className={styles.progressSection} title="Progress">
      <div className={styles.progressRow}>
        <div className={styles.progressTrack}>
          <span style={{ width: `${progress}%` }} />
        </div>
        <div className={styles.progressFacts}>
          <span>EF {word.easinessFactor.toFixed(2)}</span>
          <span>Interval {word.intervalDays} d</span>
          <span>Next {formatDate(word.nextReviewDate)}</span>
          <span>Last {formatDate(word.lastReviewedAt)}</span>
        </div>
        <Badge
          tone={
            knowledgeLevel === 'established'
              ? 'success'
              : knowledgeLevel === 'learning'
                ? 'warning'
                : 'neutral'
          }
        >
          {status}
        </Badge>
      </div>
      <span className="dw-support">
        Reviews in a row · {word.repetitionCount}
      </span>
    </CardSection>
  )
}

export function WordDetailCard({
  userId,
  headingLevel = 'h2',
  showSavedImage = true,
  showProgress = true,
  afterTranslations,
  word,
}: {
  userId?: string
  headingLevel?: 'h1' | 'h2'
  showSavedImage?: boolean
  showProgress?: boolean
  afterTranslations?: React.ReactNode
  word: WordDetail
}) {
  const Heading = headingLevel
  const article = getHeadwordArticle(word.dutchLemma, word.article)
  const preposition = additionalPreposition(word.dutchLemma, word.preposition)
  const grammarBadges = [
    word.partOfSpeech,
    word.isReflexive ? 'Reflexive' : null,
    word.isSeparable && word.prefixPart && word.rootVerb
      ? `Separable · ${word.prefixPart} + ${word.rootVerb}`
      : null,
    word.register ? `${word.register} register` : null,
    word.isIrregular ? 'Irregular' : null,
    word.isExpression ? (word.expressionType ?? 'Expression') : null,
  ].filter((value): value is string => Boolean(value))
  const record = useSharedIllustration(
    userId
      ? {
          userId,
          wordId: word.id,
          entryId: word.dictionary?.reference?.entry_id,
        }
      : undefined
  )
  const imageUrl = illustrationForCard(
    record,
    word.imageUrl,
    process.env.NEXT_PUBLIC_SUPABASE_URL
  )
  const savedImageUrl =
    showSavedImage || isStoredWordIllustration(imageUrl) ? imageUrl : null
  const activeImageUrl =
    savedImageUrl && canRenderWordImage(savedImageUrl) ? savedImageUrl : null
  const illustration = activeImageUrl
    ? undefined
    : findMnemonicIllustration(word)
  const showImageColumn =
    showSavedImage || Boolean(activeImageUrl || illustration)

  return (
    <article className={styles.card}>
      <header
        className={showImageColumn ? styles.header : styles.headerWithoutImage}
      >
        <div className={styles.headerCopy}>
          <div className={styles.lemmaRow}>
            <Heading className={styles.lemma}>
              {article && <span className={styles.article}>{article} </span>}
              {word.dutchLemma}
              {preposition && (
                <span className={styles.preposition}> {preposition}</span>
              )}
            </Heading>
            <AudioButton
              key={JSON.stringify([word.dutchLemma, word.ttsUrl])}
              label={word.dutchLemma}
              source={word.ttsUrl}
            />
          </div>

          <CefrBadge dictionary={word.dictionary} />
          {(grammarBadges.length > 0 || !!word.preposition?.trim()) && (
            <div className={styles.badges}>
              {grammarBadges.map(badge => (
                <Badge key={badge}>{badge}</Badge>
              ))}
              {word.preposition?.trim() && (
                <PrepositionTip owner={userId} prep={word.preposition} />
              )}
            </div>
          )}

          <TranslationBlock
            language="English"
            translations={word.translations.en}
          />
          <TranslationBlock
            language="Russian"
            translations={word.translations.ru}
          />
          {afterTranslations}
        </div>

        {showImageColumn && (
          <CardImage
            word={word}
            illustration={illustration}
            activeImageUrl={activeImageUrl}
            savedImageUrl={savedImageUrl}
          />
        )}
      </header>

      <div className={styles.body}>
        <Examples examples={word.examples} />
        <div className={styles.twoColumn}>
          <Grammar word={word} />
          <Relations word={word} />
        </div>
        <Usage word={word} />
        {word.analysisNotes && (
          <CardSection title="Analysis notes">
            <p className={styles.analysisText}>{word.analysisNotes}</p>
            <span className="dw-chip self-start">
              Cached · {formatDate(word.updatedAt ?? word.createdAt)}
            </span>
          </CardSection>
        )}
        {showProgress && <Progress word={word} />}
      </div>
    </article>
  )
}

function CardImage({
  word,
  illustration,
  activeImageUrl,
  savedImageUrl,
}: {
  word: WordDetail
  illustration: ReturnType<typeof findMnemonicIllustration>
  activeImageUrl: string | null
  savedImageUrl: string | null
}) {
  return (
    <div className={styles.imageColumn}>
      {illustration ? (
        <MnemonicImage illustration={illustration} size={152} />
      ) : activeImageUrl ? (
        <SavedWordImage
          alt={`${word.dutchLemma} — ${word.translations.en[0] ?? 'Dutch word'}`}
          size={152}
          url={activeImageUrl}
        />
      ) : (
        <div className={styles.imagePlaceholder}>No image selected</div>
      )}
      {savedImageUrl && !activeImageUrl && !illustration && (
        <a
          className="dw-button dw-button--secondary"
          href={savedImageUrl}
          rel="noreferrer"
          target="_blank"
        >
          Open image
        </a>
      )}
    </div>
  )
}
