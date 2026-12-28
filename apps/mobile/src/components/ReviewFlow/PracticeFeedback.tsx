import { useEffect, useRef, type ReactNode, type ComponentRef } from 'react'
import { AccessibilityInfo, Text } from 'react-native'
import {
  practiceProblems,
  markedParts,
  gapMarks,
  type AnswerMark,
  practiceLabels,
  type PracticeLanguage,
} from '@woordenaar/domain'
import { TextThemed, ViewThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { ReviewFlowButton } from './ReviewFlowButton'
import { reviewFlowStyles as styles } from './styles'

// The element must be mounted before VoiceOver or TalkBack can move to it.
export function PracticeHeading({
  children,
  step,
  language,
  label,
  compact = false,
}: {
  children: ReactNode
  step: string
  language?: string
  label?: string
  compact?: boolean
}) {
  const ref = useRef<ComponentRef<typeof Text>>(null)
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (ref.current)
        AccessibilityInfo.sendAccessibilityEvent(ref.current, 'focus')
    })
    return () => cancelAnimationFrame(frame)
  }, [step])
  return (
    <TextThemed
      ref={ref}
      accessible
      accessibilityRole="header"
      accessibilityLanguage={language}
      accessibilityLabel={label}
      style={compact ? styles.label : styles.title}
    >
      {children}
    </TextThemed>
  )
}

export function CorrectedAnswer({
  answer,
  marks,
}: {
  answer: string
  marks?: AnswerMark[]
}) {
  if (!marks?.length) return answer
  return (
    <>
      {markedParts(answer, marks).map(({ text, marked }, i) =>
        marked ? (
          <Text
            key={i}
            style={{
              backgroundColor: '#FDE68A',
              color: '#422006',
              fontWeight: '700',
              textDecorationLine: 'underline',
            }}
          >
            {text}
          </Text>
        ) : (
          text
        )
      )}
    </>
  )
}

export function PracticeFeedback({
  prompt,
  language,
  correct,
  sentence,
  method,
}: {
  language?: PracticeLanguage
  correct: boolean
  prompt?: string
  sentence: string
  method?: string
}) {
  const copy = practiceLabels(language)
  const marks = !correct && prompt ? gapMarks(prompt, sentence) : undefined
  const feedback = (correct ? copy.correct : copy.incorrect) + ' ' + sentence
  return (
    <ViewThemed
      style={[
        styles.feedback,
        {
          borderColor: correct ? Colors.success.DEFAULT : Colors.error.DEFAULT,
        },
      ]}
    >
      <PracticeHeading
        step="answer"
        compact
        label={method ? feedback + ' ' + method : feedback}
      >
        {correct ? copy.correct : copy.incorrect}{' '}
        <CorrectedAnswer answer={sentence} marks={marks} />
      </PracticeHeading>
      {method && (
        <TextThemed accessible={false} importantForAccessibility="no">
          {method}
        </TextThemed>
      )}
    </ViewThemed>
  )
}

export function PracticeError({
  problem,
  busy,
  onRetry,
}: {
  problem: keyof typeof practiceProblems
  busy?: boolean
  onRetry: () => void
}) {
  const { message, action } = practiceProblems[problem]
  return (
    <>
      <PracticeHeading compact step={problem}>
        {message}
      </PracticeHeading>
      <ReviewFlowButton label={action} disabled={busy} onPress={onRetry} />
    </>
  )
}
