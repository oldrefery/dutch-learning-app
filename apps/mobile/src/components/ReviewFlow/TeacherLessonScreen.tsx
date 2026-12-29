import { CorrectedAnswer } from './PracticeFeedback'
import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  Keyboard,
  ScrollView,
  TextInput,
  View,
  KeyboardAvoidingView,
  Platform,
  Pressable,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { TextThemed, useThemeColor } from '@/components/Themed'
import {
  teacherFocus,
  insightLabels,
  teacherLabels,
  teacherSupport,
  teacherView,
  TeacherSession,
  toLocalDateKey,
  type TeacherCard,
  type TeacherRequest,
} from '@woordenaar/domain'
import {
  loadTeacherLesson,
  teacherJournal,
  teacherReviews,
  teacherWriter,
} from '@/services/prepositionExchange'
import { useWeeklyPractice } from './useWeeklyPractice'
import { TeacherInsights } from './TeacherInsights'
import { useStudyTime } from './useStudyTime'
import { reviewFlowStyles as styles } from './styles'
import { ReviewFlowButton as Button } from './ReviewFlowButton'

type Props = {
  insights?: boolean
  cards: TeacherCard[]
  collections: { id: string; name: string }[]
  base: Pick<
    TeacherRequest,
    'localOnly' | 'owner' | 'scope' | 'revision' | 'collection'
  >
  back: () => void
}
type Options = Pick<
  TeacherRequest,
  'minutes' | 'collection' | 'focus' | 'support' | 'targets'
>
export function TeacherLessonScreen({
  insights,
  cards,
  collections,
  base,
  back,
}: Props) {
  const [options, set] = useState<Options>({
    minutes: 5,
    collection: base.collection,
    focus: 'mixed',
    support: 'auto',
  })
  const [report, show] = useState(!!insights)
  const choose = (focus: 'mixed' | 'fresh' | 'recall', targets?: string[]) => {
    set({
      minutes: 5,
      collection: options.collection,
      focus,
      targets,
      support: 'auto',
    })
    toggle(false)
    show(false)
  }
  const [more, toggle] = useState(false)
  const [reset, restart] = useState(0)
  const l = teacherLabels(base.scope.language)
  const request = { ...base, ...options, day: toLocalDateKey(new Date()) }
  const copy = insightLabels(request.scope.language)
  if (report)
    return (
      <TeacherInsights
        key={request.owner + request.day + request.revision}
        request={request}
        cards={cards}
        choose={choose}
      />
    )
  const picker = (
    <View style={{ gap: 12 }}>
      <TextThemed accessibilityRole="header" style={styles.title}>
        {l.title}
      </TextThemed>
      <View style={styles.row}>
        {([5, 10] as const).map(minutes => (
          <Button
            key={minutes}
            label={
              (options.minutes === minutes ? '✓ ' : '') +
              minutes +
              ' ' +
              l.minutes
            }
            onPress={() => set({ ...options, minutes })}
          />
        ))}
        <Button label={l.again} expanded={more} onPress={() => toggle(!more)} />
      </View>
      {more && (
        <>
          {(['focus', 'support'] as const).map(k => (
            <View key={k} style={{ gap: 6 }}>
              <TextThemed style={styles.label}>{l[k]}</TextThemed>
              <View style={styles.row}>
                {(k === 'focus'
                  ? teacherFocus.filter(f => !base.localOnly || f !== 'compose')
                  : teacherSupport
                ).map((v, i) => (
                  <Button
                    key={v}
                    label={
                      (options[k] === v ? '✓ ' : '') +
                      (k === 'focus' ? l.focuses : l.supports)[i]
                    }
                    onPress={() =>
                      set({
                        ...options,
                        targets: k === 'focus' ? undefined : options.targets,
                        [k]: v,
                      })
                    }
                  />
                ))}
              </View>
            </View>
          ))}
          <TextThemed style={styles.label}>{l.collection}</TextThemed>
          <ScrollView
            nestedScrollEnabled
            style={{ maxHeight: 178 }}
            contentContainerStyle={{ gap: 6 }}
          >
            {[{ id: undefined, name: l.all }, ...collections].map(c => (
              <Button
                key={c.id ?? 'all'}
                label={(options.collection === c.id ? '✓ ' : '') + c.name}
                onPress={() => {
                  set({ ...options, targets: undefined, collection: c.id })
                  toggle(false)
                }}
              />
            ))}
          </ScrollView>
        </>
      )}
      {options.targets && (
        <TextThemed style={styles.label}>{copy.targeted}</TextThemed>
      )}
      {!more && options.collection && (
        <TextThemed>
          {collections.find(c => c.id === options.collection)?.name}
        </TextThemed>
      )}
    </View>
  )
  return (
    <Panel
      key={JSON.stringify(options) + reset}
      request={request}
      cards={cards}
      picker={picker}
      changeFocus={choose}
      report={() => show(true)}
      reset={() => restart(reset + 1)}
      back={back}
    />
  )
}

function Panel({
  request,
  cards,
  picker,
  changeFocus,
  report,
  reset,
  back,
}: {
  request: TeacherRequest
  cards: TeacherCard[]
  picker: React.ReactNode
  changeFocus: (focus: 'fresh' | 'mixed') => void
  report: () => void
  reset: () => void
  back: () => void
}) {
  const [s] = useState(
    () =>
      new TeacherSession(
        request,
        cards,
        loadTeacherLesson,
        teacherJournal(request.owner),
        teacherReviews(request.owner),
        teacherWriter
      )
  )
  useEffect(() => s.updateCards(cards), [cards, s])
  useSyncExternalStore(s.subscribe, s.snapshot, s.snapshot)
  useEffect(() => {
    void s.prepare()
    return s.dispose
  }, [s])
  const active = s.phase === 'answer' || s.phase === 'feedback'
  const weekly = useWeeklyPractice(
    request.owner,
    request.scope,
    !request.localOnly && s.phase === 'setup' && !request.collection
      ? request.revision
      : undefined
  )
  const clock = useStudyTime(request.owner, s.studying)
  const l = teacherLabels(request.scope.language)
  const v = teacherView(s)
  const copy = insightLabels(request.scope.language)
  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const scroll = useRef<React.ElementRef<typeof ScrollView>>(null)
  const phase = s.phase
  const inset = useSafeAreaInsets()
  useEffect(() => {
    if (phase !== 'answer') Keyboard.dismiss()
    if (active || phase === 'done')
      scroll.current?.scrollTo({ y: 0, animated: false })
  }, [active, phase])
  if (weekly.active) return weekly.active
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'android' ? 'height' : undefined}
      style={styles.root}
    >
      <ScrollView
        ref={scroll}
        {...clock}
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.scroll,
          { paddingBottom: inset.bottom + 24 },
        ]}
      >
        {weekly.button}
        {!active && s.phase !== 'done' && picker}
        <View style={[styles.feedback, { borderColor, gap: 12 }]}>
          {v.badge && <TextThemed style={styles.note}>{v.badge}</TextThemed>}
          {active && (
            <View style={{ height: 4, backgroundColor: borderColor }}>
              <View
                style={{
                  height: 4,
                  backgroundColor: color,
                  width: (((s.index + Number(phase === 'feedback')) / s.total) *
                    100 +
                    '%') as `${number}%`,
                }}
              />
            </View>
          )}
          <TextThemed
            accessibilityRole="header"
            accessibilityLiveRegion="polite"
            style={styles.title}
          >
            {v.heading}
          </TextThemed>
          {!!v.question && (
            <TextThemed style={styles.title}>{v.question}</TextThemed>
          )}
          {!!v.solution && (
            <TextThemed style={styles.title}>
              <CorrectedAnswer answer={v.solution} marks={v.marks} />
            </TextThemed>
          )}
          {v.rows.map(row => (
            <TextThemed key={row}>{row}</TextThemed>
          ))}
          {!!v.body && (
            <TextThemed accessibilityLiveRegion="polite" style={styles.note}>
              {v.body}
            </TextThemed>
          )}
          {v.issue && (
            <TextThemed>
              {v.issue.before}
              <TextThemed
                style={{ fontWeight: 'bold', textDecorationLine: 'underline' }}
              >
                {v.issue.focus}
              </TextThemed>
              {v.issue.after}
            </TextThemed>
          )}
          {v.showInput && (
            <TextInput
              multiline={v.longAnswer}
              maxLength={v.longAnswer ? 280 : undefined}
              submitBehavior="blurAndSubmit"
              accessibilityLabel={v.label || l.answer}
              placeholder={v.label || l.answer}
              autoCorrect={false}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              style={[
                styles.button,
                { color, borderColor, fontSize: 18 },
                v.longAnswer && { minHeight: 96, textAlignVertical: 'top' },
              ]}
              value={s.input}
              onChangeText={s.type}
              returnKeyType="done"
              onSubmitEditing={() => void s.answer()}
            />
          )}
          {v.actions.map(a =>
            a.primary ? (
              <Pressable
                key={a.label}
                accessibilityRole="button"
                disabled={s.busy || a.disabled}
                onPress={a.run}
                style={[
                  styles.button,
                  {
                    backgroundColor: '#225db4',
                    borderColor: '#225db4',
                    opacity: s.busy || a.disabled ? 0.55 : 1,
                  },
                ]}
              >
                <TextThemed style={[styles.label, { color: '#fff' }]}>
                  {a.label}
                </TextThemed>
              </Pressable>
            ) : (
              <Button
                key={a.label}
                label={a.label}
                disabled={s.busy || a.disabled}
                onPress={a.run}
              />
            )
          )}
          {s.phase === 'setup' && s.mixed && s.freshCount > 0 && (
            <Button label={copy.fresh} onPress={() => changeFocus('fresh')} />
          )}
          {request.targets && !active && (
            <Button label={copy.mixed} onPress={() => changeFocus('mixed')} />
          )}
          {(phase === 'setup' ||
            phase === 'empty' ||
            (phase === 'done' && !s.deferred.length)) && (
            <Button label={copy.title} onPress={report} />
          )}
          {['done', 'empty', 'unavailable'].includes(s.phase) && (
            <Button
              label={phase === 'done' ? l.again : l.retry}
              onPress={reset}
            />
          )}
        </View>
        {!active && <Button label={l.back} onPress={back} />}
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
