import { dailyAction } from '@/services/dailyAction'
import { TodayPractice } from './TodayPractice'
import { useState, useEffect, useCallback, useRef } from 'react'
import {
  AppState,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native'
import { useFocusEffect } from 'expo-router'
import {
  DAILY_TARGETS,
  studyProgress,
  MINUTE_TARGETS,
  type MinuteTarget,
  dailyNextStep,
  toLocalDateKey,
  type DailyTarget,
  type PlanPosition,
  type ReviewDays,
} from '@woordenaar/domain'
import { Colors } from '@/constants/Colors'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { localGoal, serverGoal } from '@/services/dailyGoal'
import {
  changeReminder,
  reconcileGoalReminder,
  goalsAvailable,
  reminderTime,
} from '@/services/dailyReminder'
import { TextThemed, ViewThemed } from './Themed'
import { ReviewFlowButton } from './ReviewFlow/ReviewFlowButton'

type Props = {
  owner: string
  due?: number
  completion?: boolean
  plan?: PlanPosition
}
export function DailyGoal(props: Props) {
  return goalsAvailable() ? <Panel key={props.owner} {...props} /> : null
}
const pad = (n: number) => String(n).padStart(2, '0')
function Panel({ owner, due, completion, plan }: Props) {
  const theme = Colors[useNormalizedColorScheme()]
  const [week, setWeek] = useState<ReturnType<typeof studyProgress>>()
  const [open, setOpen] = useState(false)
  const [offline, setOffline] = useState(false)
  const [time, setTime] = useState('19:00')
  const [scheduled, setScheduled] = useState<string | null>(null)
  const [problem, setProblem] = useState('')
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const version = useRef(0)
  const local = useRef<{ date: string; days: ReviewDays } | undefined>(
    undefined
  )
  const refresh = useCallback(async () => {
    if (busy.current) return
    const token = ++version.current
    const date = toLocalDateKey(new Date())
    const remote = serverGoal(owner, date).catch(() => null)
    const cached = await localGoal(owner, date).catch(() => null)
    if (token !== version.current) return
    local.current = { date, days: cached?.days ?? {} }
    if (cached) setWeek(studyProgress(date, cached))
    const result = await remote
    if (token !== version.current) return
    setOffline(!result)
    if (result) setWeek(studyProgress(date, result, cached?.days))
    else if (!cached) setWeek(undefined)
  }, [owner])
  useFocusEffect(
    useCallback(() => {
      let day = toLocalDateKey(new Date())
      void refresh()
      const timer = setInterval(() => {
        const next = toLocalDateKey(new Date())
        if (day !== next && AppState.currentState === 'active') {
          day = next
          void refresh()
        }
      }, 30000)
      const listener = AppState.addEventListener('change', state => {
        if (state === 'active') void refresh()
      })
      return () => {
        ++version.current
        clearInterval(timer)
        listener.remove()
      }
    }, [refresh])
  )
  useEffect(() => {
    if (week && (!offline || !week.minutes))
      void reconcileGoalReminder?.(owner, !week.remaining).catch(
        () => undefined
      )
  }, [owner, week, scheduled, offline])
  const edit = () => {
    setProblem('')
    setOpen(true)
    void reminderTime(owner)
      .then(value => {
        setScheduled(value)
        setTime(value ?? '19:00')
      })
      .catch(() => setProblem('Could not read the reminder.'))
  }
  const saveError = (e: unknown, goal: boolean) =>
    goal
      ? 'Goal not saved. Check your connection and try again.'
      : e instanceof Error && e.message === 'Permission'
        ? 'Notifications are off. Allow them in device settings.'
        : 'Could not save your reminder. Try again.'
  const save = async (
    target?: DailyTarget,
    alarm?: string | null,
    minutes?: MinuteTarget
  ) => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setProblem('')
    try {
      if (target || minutes) {
        ++version.current
        const today = toLocalDateKey(new Date())
        const result = minutes
          ? await serverGoal(owner, today, undefined, minutes)
          : await serverGoal(owner, today, target)
        void dailyAction(owner, 'goal_changed')
        setWeek(
          studyProgress(
            today,
            result,
            local.current?.date === today ? local.current.days : undefined
          )
        )
        setOffline(false)
      } else if (alarm !== undefined) {
        await changeReminder(owner, alarm)
        setScheduled(alarm)
        void dailyAction(
          owner,
          alarm ? 'reminder_enabled' : 'reminder_disabled'
        )
      }
    } catch (e) {
      setProblem(saveError(e, !!(target || minutes)))
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  const [hour, minute] = time.split(':').map(Number)
  function control(
    name: string,
    n: number,
    max: number,
    change: (value: string) => void
  ) {
    return (
      <View style={styles.row}>
        {[-1, 0, 1].map(delta =>
          delta === 0 ? (
            <TextThemed key={delta} style={styles.title}>
              {pad(n)}
            </TextThemed>
          ) : (
            <Pressable
              key={delta}
              accessibilityRole="button"
              accessibilityLabel={
                (delta < 0 ? 'Decrease ' : 'Increase ') + name
              }
              disabled={saving}
              style={[styles.choice, { borderColor: theme.border }]}
              onPress={() => change(pad((n + delta + max) % max))}
            >
              <TextThemed style={styles.title}>
                {delta < 0 ? '−' : '+'}
              </TextThemed>
            </Pressable>
          )
        )}
      </View>
    )
  }
  return (
    <>
      <Pressable
        testID="daily-goal"
        accessibilityRole="button"
        accessibilityHint="Edit your daily goal and reminder"
        onPress={edit}
        style={styles.trigger}
      >
        <View style={styles.row}>
          <TextThemed style={[styles.title, styles.fill]}>
            {week ? 'Daily goal · ' + week.label : 'Daily goal'}
          </TextThemed>
          <TextThemed style={{ color: theme.tint }}>
            {week && !week.remaining ? 'Reached · ' : ''}Edit
          </TextThemed>
        </View>
        {week && (
          <View style={[styles.bar, { backgroundColor: theme.border }]}>
            <View
              style={{
                height: 6,
                width: `${week.percent}%`,
                backgroundColor: theme.tint,
              }}
            />
          </View>
        )}
        {offline && (
          <TextThemed>
            {week ? 'Device progress · offline' : 'Progress unavailable'}
          </TextThemed>
        )}
        {week && completion && (
          <TextThemed>
            {week.next ?? dailyNextStep(week.remaining, due ?? 0)}
          </TextThemed>
        )}
      </Pressable>
      {week && plan && (
        <TodayPractice
          key={week.week[6].day}
          day={week.week[6].day}
          position={plan}
          quietWeek={week.active === 0}
          count={week.count}
          target={week.target}
          minutes={week.minutes}
          grammarToday={
            process.env.EXPO_PUBLIC_GRAMMAR_BANK === 'off'
              ? undefined
              : week.grammarToday
          }
          owner={owner}
          due={due ?? 0}
        />
      )}
      <Modal
        visible={open}
        transparent
        animationType="fade"
        onRequestClose={() => setOpen(false)}
      >
        <View style={styles.overlay}>
          <ViewThemed style={styles.panel} accessibilityViewIsModal>
            <ScrollView contentContainerStyle={styles.body}>
              <TextThemed accessibilityRole="header" style={styles.title}>
                Daily review goal
              </TextThemed>
              <TextThemed>
                Each card you rate counts once a day, even if you review it
                again. Your goal syncs across devices.
              </TextThemed>
              <View style={styles.row}>
                {DAILY_TARGETS.map(n => (
                  <Pressable
                    key={n}
                    accessibilityRole="radio"
                    accessibilityState={{
                      checked: !week?.minutes && n === week?.target,
                      disabled: saving,
                    }}
                    disabled={saving}
                    onPress={() => void save(n)}
                    style={[
                      styles.choice,
                      styles.fill,
                      {
                        borderColor:
                          !week?.minutes && n === week?.target
                            ? theme.tint
                            : theme.border,
                        borderWidth:
                          !week?.minutes && n === week?.target ? 2 : 1,
                      },
                    ]}
                  >
                    <TextThemed>{n} cards</TextThemed>
                  </Pressable>
                ))}
              </View>
              <TextThemed style={styles.title}>
                Active minutes per day
              </TextThemed>
              <View style={[styles.row, { flexWrap: 'wrap' }]}>
                {MINUTE_TARGETS.map(n => (
                  <Pressable
                    key={n}
                    accessibilityRole="radio"
                    accessibilityState={{
                      checked: n === week?.minutes,
                      disabled: saving,
                    }}
                    disabled={saving}
                    onPress={() => void save(undefined, undefined, n)}
                    style={[
                      styles.choice,
                      {
                        flexGrow: 1,
                        paddingHorizontal: 7,
                        borderColor:
                          n === week?.minutes ? theme.tint : theme.border,
                        borderWidth: n === week?.minutes ? 2 : 1,
                      },
                    ]}
                  >
                    <TextThemed>{n} min</TextThemed>
                  </Pressable>
                ))}
              </View>
              <TextThemed>
                Choose cards or minutes. Active time includes review and
                exercises. Pauses longer than a minute stop the clock.
              </TextThemed>
              {week && (
                <>
                  <TextThemed style={styles.title}>
                    Last 7 days · {week.active} active
                  </TextThemed>
                  <View style={styles.row}>
                    {week.week.map(d => (
                      <View key={d.day} style={styles.column}>
                        <TextThemed style={styles.label}>{d.label}</TextThemed>
                        <TextThemed
                          style={{
                            fontWeight: '700',
                            color: d.count || d.ms ? theme.tint : theme.text,
                          }}
                        >
                          {d.display}
                        </TextThemed>
                      </View>
                    ))}
                  </View>
                  <TextThemed>{week.summary}</TextThemed>
                </>
              )}
              <TextThemed style={styles.title}>
                Daily reminder · {scheduled ?? 'Off'}
              </TextThemed>
              <TextThemed>
                This device skips a completed goal after syncing. Sign out to
                stop reminders for this account.
              </TextThemed>
              <View
                style={[
                  styles.row,
                  { justifyContent: 'center', flexWrap: 'wrap' },
                ]}
              >
                {control('hour', hour, 24, h => setTime(h + ':' + pad(minute)))}
                <TextThemed>:</TextThemed>
                {control('minute', minute, 60, m =>
                  setTime(pad(hour) + ':' + m)
                )}
              </View>
              {!!problem && (
                <TextThemed accessibilityRole="alert">{problem}</TextThemed>
              )}
              {problem.startsWith('Notifications') && (
                <ReviewFlowButton
                  label="Open device settings"
                  onPress={() => void Linking.openSettings()}
                />
              )}
              <ReviewFlowButton
                label={
                  (scheduled ? 'Update' : 'Enable') + ' reminder · ' + time
                }
                onPress={() => void save(undefined, time)}
                disabled={saving}
              />
              {scheduled && (
                <ReviewFlowButton
                  label="Turn off reminder"
                  onPress={() => void save(undefined, null)}
                  disabled={saving}
                />
              )}
              <ReviewFlowButton
                label="Done"
                onPress={() => setOpen(false)}
                disabled={saving}
              />
            </ScrollView>
          </ViewThemed>
        </View>
      </Modal>
    </>
  )
}
const styles = StyleSheet.create({
  trigger: {
    minHeight: 48,
    gap: 8,
    justifyContent: 'center',
    marginBottom: 10,
  },
  bar: { height: 6, borderRadius: 6, overflow: 'hidden' },
  overlay: {
    flex: 1,
    paddingHorizontal: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.48)',
  },
  panel: {
    maxHeight: '86%',
    width: '100%',
    maxWidth: 470,
    borderRadius: 18,
    overflow: 'hidden',
  },
  body: { padding: 18, gap: 14 },
  title: { fontSize: 17, fontWeight: '600' },
  fill: { flex: 1 },
  row: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  column: { flex: 1, alignItems: 'center', gap: 4 },
  label: { fontSize: 12 },
  choice: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
  },
})
