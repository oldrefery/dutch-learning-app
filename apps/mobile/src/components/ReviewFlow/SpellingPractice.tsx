import { useReducer, useState } from 'react'
import {
  Keyboard,
  ScrollView,
  TextInput,
  Platform,
  KeyboardAvoidingView,
} from 'react-native'
import {
  nextSpellingLabel,
  spellingOptions,
  spellingRound,
  spellingInstructions,
  updateSpelling,
  type SpellingQuestion,
} from '@woordenaar/domain'
import { TextThemed, useThemeColor } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { PracticeHeading } from './PracticeFeedback'
import { reviewFlowStyles as styles } from './styles'

export function SpellingPractice({
  questions,
  onBack,
}: {
  questions: SpellingQuestion[]
  onBack: () => void
}) {
  const [pool, setPool] = useState<SpellingQuestion[] | null>(null)
  const content = (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={styles.scroll}
    >
      {pool ? (
        <Lesson pool={pool} />
      ) : (
        <>
          <PracticeHeading step="topics">Spelling</PracticeHeading>
          <TextThemed>
            {questions.length
              ? 'Write up to five words or expressions. This won’t change your review schedule.'
              : 'Add a word with a translation to start practising.'}
          </TextThemed>
          {spellingOptions(questions).map(option => (
            <Button
              key={option.label}
              onPress={() => setPool(option.pool)}
              label={option.label + ' · ' + option.pool.length}
            />
          ))}
        </>
      )}
      <Button
        label={pool ? 'Choose a topic' : 'Choose another practice'}
        onPress={pool ? () => setPool(null) : onBack}
      />
    </ScrollView>
  )
  return Platform.OS === 'android' ? (
    <KeyboardAvoidingView style={styles.root} behavior="height">
      {content}
    </KeyboardAvoidingView>
  ) : (
    content
  )
}

function Lesson({ pool }: { pool: SpellingQuestion[] }) {
  const [round, send] = useReducer(updateSpelling, pool, spellingRound)
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const { deck, index, input, feedback, missed, remaining } = round
  const q = deck[index]
  function check(value: string) {
    if (!value.trim()) return
    Keyboard.dismiss()
    send({ type: 'check', value })
  }
  if (!q)
    return (
      <>
        <PracticeHeading step="done">
          {deck.length - missed.length} of {deck.length} correct
        </PracticeHeading>
        {!!missed.length && (
          <Button
            onPress={() => send({ type: 'repeat' })}
            label={'Practise mistakes · ' + missed.length}
          />
        )}
        {!!remaining.length && (
          <Button
            onPress={() => send({ type: 'more' })}
            label={nextSpellingLabel(remaining.length)}
          />
        )}
      </>
    )
  return (
    <>
      <TextThemed>
        Spelling · {index + 1} of {deck.length}
        {q.level && ' · ≈ ' + q.level}
      </TextThemed>
      <PracticeHeading step={String(index)}>{q.prompt}</PracticeHeading>
      {q.context && (
        <TextThemed accessibilityLanguage="nl-NL">{q.context}</TextThemed>
      )}
      {feedback ? (
        <>
          <PracticeHeading step="answer" language="nl-NL">
            {q.answer}
          </PracticeHeading>
          <TextThemed accessibilityLiveRegion="polite">
            {feedback.message}
          </TextThemed>
          <Button
            onPress={() => send({ type: 'advance' })}
            label={index + 1 === deck.length ? 'See results' : 'Next word'}
          />
        </>
      ) : (
        <>
          <TextThemed>{spellingInstructions}</TextThemed>
          <TextInput
            accessibilityLabel="Your Dutch answer"
            style={[styles.button, { color, borderColor, fontSize: 18 }]}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect={false}
            spellCheck={false}
            multiline
            scrollEnabled={false}
            returnKeyType="done"
            submitBehavior="submit"
            value={input}
            onChangeText={value => send({ type: 'type', value })}
            onSubmitEditing={e => check(e.nativeEvent.text)}
          />
          <Button
            label="Check answer"
            disabled={!input.trim()}
            onPress={() => check(input)}
          />
          <Button
            label="Show answer"
            onPress={() => {
              Keyboard.dismiss()
              send({ type: 'reveal' })
            }}
          />
        </>
      )}
    </>
  )
}
