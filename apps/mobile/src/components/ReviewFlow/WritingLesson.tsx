import { dailyAction } from '@/services/dailyAction'
import { useBeforePractice } from '@/hooks/useLearningProfile'
import { usePracticeClock } from './usePracticeClock'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  practiceLabels,
  WritingRound,
  writingView,
  type WritingProps,
} from '@woordenaar/domain'
import { PracticeHeading } from './PracticeFeedback'

import {
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  View,
} from 'react-native'
import { randomUUID } from 'expo-crypto'
import { TextThemed as Text, useThemeColor } from '@/components/Themed'
import { supabase } from '@/lib/supabaseClient'
import { miniHistory } from '@/services/prepositionExchange'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
import { reviewFlowStyles as styles } from './styles'
export function WritingLesson(props: WritingProps) {
  const before = useBeforePractice()
  const [round] = useState(
    () =>
      new WritingRound(props, {
        history: props.recorder ?? miniHistory(props.owner),
        uuid: randomUUID,
        platform: Platform.OS === 'ios' ? 'ios' : 'android',
        invoke: async (body, signal) => {
          const { data, error } = await supabase.functions.invoke<unknown>(
            'sentence-evaluation',
            { body, signal }
          )
          return error ? null : data
        },
      })
  )
  useSyncExternalStore(round.subscribe, round.snapshot, round.snapshot)
  usePracticeClock(round.clock)
  const currentIndex = round.snapshot().index
  useEffect(() => round.expose(), [round, currentIndex])
  const advance = (action: () => void) => {
    round.guarded(
      props.guard
        ? run =>
            props.guard!(run, async fn => {
              await before(fn)
            })
        : before,
      action
    )
  }
  useEffect(() => round.dispose, [round])
  const { task: q, summary, text: t } = writingView(round, props.scope)
  const finished =
    !q && summary.length > 0 && summary.every(item => !item.pending)
  const deferred = round
    .snapshot()
    .items.some(item => item.pendingUntil || item.checked?.verdict === 'defer')
  useEffect(() => {
    if (summary.length)
      void dailyAction(
        props.owner,
        finished ? 'writing_finished' : 'writing_started'
      )
  }, [summary.length, props.owner, finished])
  useEffect(() => {
    if (deferred) void dailyAction(props.owner, 'writing_deferred')
  }, [props.owner, deferred])
  const back = () => {
    round.dispose()
    props.back()
  }

  useEffect(() => {
    const subscription = AppState.addEventListener('change', () =>
      round.expire()
    )
    return () => subscription.remove()
  }, [round])
  const color = useThemeColor({}, 'text'),
    borderColor = useThemeColor({}, 'border')
  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'android' ? 'height' : undefined}
    >
      <ScrollView
        key={q?.index ?? 'summary'}
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ padding: 18, gap: 12, paddingBottom: 96 }}
      >
        <View
          style={[
            styles.row,
            { justifyContent: 'space-between', flexWrap: 'wrap' },
          ]}
        >
          <Text>
            {practiceLabels(props.scope.language).grammar} ·{' '}
            {q?.progress ?? t.summary}
          </Text>
          <Button label={t.back} onPress={back} />
        </View>
        {!!t.error && <Text accessibilityRole="alert">{t.error}</Text>}
        {!q ? (
          <>
            <PracticeHeading step="summary">{t.summary}</PracticeHeading>
            {summary.map(({ label, i, pending }) => (
              <View key={i} style={{ gap: 8 }}>
                <Text>{label}</Text>
                {pending && (
                  <>
                    <Button
                      label={t.resume + ' · ' + (i + 1)}
                      onPress={() => advance(() => round.resume(i))}
                    />
                    <Button
                      label={t.remove + ' · ' + (i + 1)}
                      onPress={() => round.cancel(i)}
                    />
                  </>
                )}
              </View>
            ))}
            {summary.some(x => x.pending) && <Text>{t.retention}</Text>}
          </>
        ) : (
          <>
            <Text>{q.title}</Text>
            <PracticeHeading step={String(q.index)} language={q.sourceLang}>
              {q.prompt}
            </PracticeHeading>
            {!!q.advice && <Text>{q.advice}</Text>}
            <Text>{q.label}</Text>
            <TextInput
              multiline
              accessibilityLabel={q.label}
              accessibilityLanguage={q.lang}
              editable={q.editable}
              value={q.draft}
              style={{
                minHeight: 92,
                maxHeight: 210,
                textAlignVertical: 'top',
                padding: 12,
                borderWidth: 1,
                borderRadius: 8,
                fontSize: 18,
                color,
                borderColor,
              }}
              autoComplete="off"
              autoCorrect={false}
              spellCheck={false}
              maxLength={280}
              onChangeText={round.edit}
              submitBehavior="blurAndSubmit"
              returnKeyType="done"
              onSubmitEditing={() => {
                if (q.canCheck) void round.check()
              }}
            />
            {!!q.status && (
              <Text
                accessibilityLiveRegion="polite"
                style={{ fontWeight: '600' }}
              >
                {q.status}
              </Text>
            )}
            {q.issue && (
              <Text accessibilityLanguage={q.lang}>
                {q.issue.before}
                <Text
                  style={{
                    textDecorationLine: 'underline',
                    fontWeight: 'bold',
                  }}
                >
                  {q.issue.focus}
                </Text>
                {q.issue.after}
              </Text>
            )}
            {!!q.note && <Text>{q.note}</Text>}
            {!!q.hint && <Text>{q.hint}</Text>}
            {q.showSample && <Text>{t.sample}</Text>}
            {q.showSample && (
              <Text
                accessibilityLanguage={q.lang}
                style={{ fontSize: 20, fontWeight: '600' }}
              >
                {q.answer}
              </Text>
            )}
            {!q.done && (
              <>
                {(q.editable || q.busy) && (
                  <Button
                    label={q.busy ? t.busy : t.check}
                    disabled={!q.canCheck}
                    onPress={() => {
                      Keyboard.dismiss()
                      void round.check()
                    }}
                  />
                )}
                <Text>{t.privacy}</Text>
              </>
            )}
            {q.hintAvailable && <Button label={t.hint} onPress={round.hint} />}
            {q.showWhy && (
              <Button label={t.why} expanded={q.why} onPress={round.why} />
            )}
            {!!q.rule && (
              <View
                style={{
                  gap: 8,
                  borderLeftWidth: 2,
                  borderColor,
                  paddingLeft: 12,
                }}
              >
                <Text>{q.rule}</Text>
                <Text accessibilityLanguage="nl-NL">{q.example}</Text>
              </View>
            )}
            {!q.done && !q.busy && (
              <Button
                label={t.reveal}
                onPress={() => round.finish('revealed')}
              />
            )}
            {q.done ? (
              <Button label={t.next} onPress={() => advance(round.next)} />
            ) : (
              <Button label={t.skip} onPress={() => round.finish('skipped')} />
            )}
            {q.canDispute && (
              <Button
                label={t.dispute}
                onPress={() => round.finish('disputed')}
              />
            )}
            {q.later && (
              <>
                <Button
                  label={t.later}
                  onPress={() => {
                    Keyboard.dismiss()
                    advance(round.later)
                  }}
                />
                <Text>{t.retention}</Text>
              </>
            )}
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
