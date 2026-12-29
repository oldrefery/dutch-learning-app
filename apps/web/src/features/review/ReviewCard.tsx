import { CefrBadge } from '@/features/dictionary/CefrBadge'
import { Volume2 } from 'lucide-react'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { useSharedIllustration } from '@/features/words/useSharedIllustration'
import {
  recallCue,
  illustrationForCard,
  findMnemonicIllustration,
} from '@woordenaar/domain'
import { getHeadwordArticle } from '@/features/words/dutch-headword'
import { MnemonicImage } from '@/features/words/MnemonicImage'
import { SavedWordImage } from '@/features/words/SavedWordImage'
import { canRenderWordImage } from '@/features/words/word-detail'
import type { RecognitionOption, ReviewMode, ReviewWord } from './types'
import styles from './Review.module.css'

interface ReviewCardProps {
  userId?: string
  interactionBlocked?: boolean
  adaptiveMessage: string | null
  answer: string
  assessed: boolean
  mode: ReviewMode
  onPlayPronunciation: () => void
  onReveal: () => void
  onSelectOption: (option: RecognitionOption) => void
  options: RecognitionOption[] | null
  revealed: boolean
  selectedOption: RecognitionOption | null
  translation: string | null
  russianTranslation: string | null
  word: ReviewWord
}

export function ReviewCard({
  userId,
  interactionBlocked = false,
  adaptiveMessage,
  answer,
  assessed,
  mode,
  onPlayPronunciation,
  onReveal,
  onSelectOption,
  options,
  revealed,
  selectedOption,
  translation,
  russianTranslation,
  word,
}: ReviewCardProps) {
  const cues =
    mode === 'dutch-production'
      ? recallCue(word.dutchLemma, word.translations).cues
      : undefined
  const prompt = cues ? cues.en || cues.ru || translation : word.dutchLemma
  const secondary = cues?.ru || russianTranslation
  const article = getHeadwordArticle(word.dutchLemma, word.article)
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
  const activeImageUrl =
    revealed && imageUrl && canRenderWordImage(imageUrl) ? imageUrl : null
  const illustration =
    revealed && !activeImageUrl ? findMnemonicIllustration(word) : undefined

  return (
    <>
      {adaptiveMessage && (
        <p aria-live="polite" className={styles.adaptiveNotice}>
          {adaptiveMessage}
        </p>
      )}

      <article className={styles.card}>
        <p className={styles.promptLabel}>
          {mode === 'recognition'
            ? 'Choose the meaning'
            : mode === 'dutch-production'
              ? 'Produce the Dutch word'
              : revealed
                ? 'Answer'
                : 'Recall the meaning'}
        </p>

        {mode === 'dutch-production' ? (
          <div>
            <h1 className={styles.productionPrompt}>
              {prompt ?? 'Translation unavailable'}
            </h1>
            {secondary && secondary !== prompt && (
              <p className={styles.promptTranslation}>{secondary}</p>
            )}
          </div>
        ) : (
          <h1 className={styles.prompt}>{prompt}</h1>
        )}

        {mode !== 'dutch-production' && (
          <>
            <div className={styles.wordMeta}>
              {article && <Badge tone="accent">{article}</Badge>}
              {word.partOfSpeech && <Badge>{word.partOfSpeech}</Badge>}
              <CefrBadge dictionary={word.dictionary} />
            </div>
            <div className={styles.audioCenter}>
              <button
                className={styles.audioButton}
                onClick={onPlayPronunciation}
                type="button"
              >
                <Volume2 aria-hidden="true" size={17} /> Play pronunciation
                <span className={styles.key}>P</span>
              </button>
            </div>
          </>
        )}

        {mode === 'recognition' && options && (
          <div className={styles.optionGrid}>
            {options.map((option, index) => {
              const isSelected = option.id === selectedOption?.id
              const optionClass = revealed
                ? option.isCorrect
                  ? styles.optionCorrect
                  : isSelected
                    ? styles.optionWrong
                    : styles.optionFaded
                : ''
              return (
                <button
                  className={`${styles.option} ${optionClass}`}
                  disabled={revealed || interactionBlocked}
                  key={option.id}
                  onClick={() => onSelectOption(option)}
                  type="button"
                >
                  <span className={styles.key}>{index + 1}</span>
                  <span className={styles.optionCopy}>
                    <span>{option.label}</span>
                    {option.secondaryLabel && (
                      <span className={styles.optionTranslation}>
                        {option.secondaryLabel}
                      </span>
                    )}
                  </span>
                  {revealed && option.isCorrect && (
                    <span className={styles.optionState}>✓ Correct</span>
                  )}
                </button>
              )
            })}
          </div>
        )}

        {mode === 'dutch-production' && !revealed && (
          <div className={styles.hiddenAnswer}>Answer hidden</div>
        )}

        {revealed && mode !== 'recognition' && (
          <div aria-live="polite" className={styles.revealedAnswer}>
            <span className="dw-label">
              {mode === 'dutch-production' ? 'Dutch' : 'Meaning'}
            </span>
            <p>{answer}</p>
            {mode === 'meaning-recall' &&
              russianTranslation &&
              russianTranslation !== answer && (
                <p className={styles.revealedTranslation}>
                  {russianTranslation}
                </p>
              )}
          </div>
        )}

        {activeImageUrl && (
          <SavedWordImage
            url={activeImageUrl}
            alt={word.dutchLemma}
            className="mx-auto mt-4"
          />
        )}
        {illustration && (
          <MnemonicImage illustration={illustration} className="mx-auto mt-4" />
        )}

        {!revealed && mode !== 'recognition' && !assessed && (
          <Button
            className={styles.revealButton}
            disabled={interactionBlocked}
            onClick={onReveal}
            type="button"
          >
            {mode === 'dutch-production'
              ? 'Reveal Dutch word'
              : 'Reveal answer'}
            <span className="dw-key">Space</span>
          </Button>
        )}
      </article>
    </>
  )
}
