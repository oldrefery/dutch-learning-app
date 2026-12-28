import { useStudyTime } from './useStudyTime'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  PresentRound,
  presentView,
  type LearningScope,
  type PresentMaterial,
} from '@woordenaar/domain'
import { useBeforePractice } from '@/hooks/useLearningProfile'
import { presentHistory } from '@/services/prepositionExchange'
import { CorrectedAnswer, PracticeHeading } from './PracticeFeedback'
import {
  ScrollView,
  TextInput,
  KeyboardAvoidingView,
  Platform,
  Keyboard,
  View,
} from 'react-native'
import { randomUUID } from 'expo-crypto'
import { TextThemed as Text, useThemeColor } from '@/components/Themed'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
export function PresentPractice({
  owner,
  scope,
  material,
  back,
}: {
  owner: string
  scope: LearningScope
  material: PresentMaterial
  back: () => void
}) {
  const before = useBeforePractice()
  const [round] = useState(
    () =>
      new PresentRound(
        presentHistory(owner),
        scope,
        material,
        Platform.OS === 'ios' ? 'ios' : 'android',
        randomUUID
      )
  )
  const s = useSyncExternalStore(
    round.subscribe,
    round.snapshot,
    round.snapshot
  )
  useEffect(() => {
    void round.start()
  }, [round])
  const [input, setInput] = useState('')
  const v = presentView(scope, s)
  const { q } = v
  const studyEvents = useStudyTime(owner, !!q && !s.busy)
  const submit = (answer: string | null) => {
    if (s.busy) return
    Keyboard.dismiss()
    setInput('')
    void round.submit(answer)
  }
  const next = () => before(() => void round.next())
  const step = String(s.index) + s.feedback + v.status

  const success = useThemeColor({}, 'success')
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  return (
    <KeyboardAvoidingView
      style={{ flex: 1 }}
      behavior={Platform.OS === 'android' ? 'height' : undefined}
    >
      <ScrollView
        {...studyEvents}
        key={s.index}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 20, gap: 16, paddingBottom: 80 }}
      >
        <Text>
          {v.title} {q && v.progress}
        </Text>
        {v.status ? (
          <>
            <PracticeHeading step={step}>{v.status}</PracticeHeading>
            {!q && !!s.deck.length && (
              <>
                <Text>{v.result}</Text>
                <Text>{v.fixed}</Text>
                <Text>{v.reserve}</Text>
              </>
            )}
          </>
        ) : (
          q && (
            <>
              <Text
                accessibilityLanguage={scope.language}
                style={{ fontSize: 19 }}
              >
                {q.cue}
              </Text>
              <PracticeHeading step={step} label={v.spoken} language="nl-NL">
                <CorrectedAnswer answer={v.sentence ?? ''} marks={s.marks} />
              </PracticeHeading>
              {!!v.feedback && (
                <Text
                  accessibilityLiveRegion="polite"
                  style={
                    v.positive
                      ? {
                          fontWeight: '700',
                          borderLeftWidth: 4,
                          borderColor: success,
                          color: success,
                          padding: 10,
                        }
                      : { fontWeight: '600' }
                  }
                >
                  {v.feedback}
                </Text>
              )}
              {s.feedback ? (
                <>
                  <Text>{q.why}</Text>
                  <Button label={v.next} disabled={s.busy} onPress={next} />
                </>
              ) : (
                <>
                  <Text>{v.instruction}</Text>
                  {v.choice ? (
                    <View style={{ gap: 10 }}>
                      {q.options.map(o => (
                        <Button
                          key={o}
                          label={o}
                          disabled={s.busy}
                          onPress={() => submit(o)}
                        />
                      ))}
                    </View>
                  ) : (
                    <>
                      <TextInput
                        accessibilityLabel={v.instruction}
                        style={{
                          color,
                          borderColor,
                          borderWidth: 1,
                          fontSize: 19,
                          padding: 12,
                          minHeight: 50,
                          borderRadius: 8,
                        }}
                        autoCapitalize="none"
                        autoCorrect={false}
                        spellCheck={false}
                        returnKeyType="done"
                        value={input}
                        maxLength={70}
                        onChangeText={setInput}
                        onSubmitEditing={() => {
                          if (input.trim()) submit(input)
                        }}
                      />
                      <Button
                        label={v.check}
                        disabled={s.busy || !input.trim()}
                        onPress={() => submit(input)}
                      />
                      <Button
                        label={v.hint}
                        disabled={s.busy}
                        onPress={() => submit(null)}
                      />
                    </>
                  )}
                </>
              )}
            </>
          )
        )}
        {!!v.offline && <Text>{v.offline}</Text>}
        <Button label={v.back} onPress={back} />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
