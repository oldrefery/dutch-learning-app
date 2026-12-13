import { useEffect, useRef, type ReactNode, type ComponentRef } from 'react'
import { AccessibilityInfo, type Text } from 'react-native'
import { practiceProblems } from '@woordenaar/domain'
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

export function PracticeFeedback({
  correct,
  sentence,
  method,
}: {
  correct: boolean
  sentence: string
  method?: string
}) {
  const feedback = (correct ? 'Correct. ' : 'Incorrect. ') + sentence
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
        {feedback}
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
