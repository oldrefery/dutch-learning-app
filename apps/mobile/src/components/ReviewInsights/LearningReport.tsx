import { useAvailableExercises } from '@/hooks/useAvailableExercises'
import { useCallback, useMemo, useRef, useState } from 'react'
import { AppState, Pressable, StyleSheet, View } from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import {
  learningInsights,
  reportNotes,
  toLocalDateKey,
  type LearningHistory,
  type LearningWindow,
  type StudyCard,
} from '@woordenaar/domain'
import { TextThemed } from '@/components/Themed'
import { ReviewFlowButton } from '@/components/ReviewFlow/ReviewFlowButton'
import { Colors } from '@/constants/Colors'
import { ROUTES } from '@/constants/Routes'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { readMobileInsights } from '@/services/learningInsights'
import { ProgressDetails, ReviewGraph } from './ProgressDetails'

interface Props {
  owner: string
  cards: StudyCard[]
  due: number
  refreshing: boolean
}
type Data = { day: string; history: LearningHistory }
function useLearningReport(owner: string, refreshing: boolean) {
  const [data, setData] = useState<Data | null>()
  const refreshNow = useRef<() => void>(() => {})
  useFocusEffect(
    useCallback(() => {
      if (refreshing) return
      let pending: AbortController | undefined
      let day = ''
      function refresh() {
        if (pending) return
        const controller = new AbortController()
        pending = controller
        day = toLocalDateKey(new Date())
        const timer = setTimeout(() => controller.abort(), 9000)
        void readMobileInsights(owner, day, controller.signal)
          .then(
            history => {
              if (pending === controller) setData({ day, history })
            },
            () => {
              if (pending === controller) setData(null)
            }
          )
          .finally(() => {
            clearTimeout(timer)
            pending = undefined
          })
      }
      refreshNow.current = refresh
      refresh()
      const subscription = AppState.addEventListener('change', state => {
        if (state === 'active') refresh()
      })
      const interval = setInterval(() => {
        if (day !== toLocalDateKey(new Date())) refresh()
      }, 60000)
      return () => {
        refreshNow.current = () => {}
        clearInterval(interval)
        subscription.remove()
        pending?.abort()
        pending = undefined
      }
    }, [owner, refreshing])
  )
  return { data, retry: () => refreshNow.current() }
}

export function LearningReport({ owner, cards, due, refreshing }: Props) {
  const { data, retry } = useLearningReport(owner, refreshing)
  const allowed = useAvailableExercises(owner)
  const [size, select] = useState<LearningWindow>(7)
  const [show, toggle] = useState(false)
  const router = useRouter()
  const theme = Colors[useNormalizedColorScheme()]
  const report = useMemo(
    () =>
      data &&
      learningInsights(data.history, cards, data.day, size, due, allowed),
    [data, cards, size, due, allowed]
  )
  if (data === undefined)
    return <TextThemed>Preparing your progress report…</TextThemed>
  if (!report || !data)
    return (
      <View style={s.section}>
        <TextThemed>{reportNotes.unavailable}</TextThemed>
        <ReviewFlowButton label="Retry" onPress={retry} />
      </View>
    )
  const { history } = data
  const go = () => {
    if (report.next.route === 'review') router.navigate(ROUTES.TABS.REVIEW)
    else if (report.next.route === 'today')
      router.push({
        pathname: ROUTES.VOCABULARY_PRACTICE,
        params: { today: '1' },
      })
    else router.push(ROUTES.VOCABULARY_PRACTICE)
  }
  const card = { backgroundColor: theme.backgroundSecondary }
  const muted = { color: theme.textSecondary }
  return (
    <View style={s.section} testID="learning-report">
      <View>
        <TextThemed accessibilityRole="header" style={s.title}>
          {report.title}
        </TextThemed>
        <TextThemed style={muted}>
          {report.range} · {report.active} active{' '}
          {report.active === 1 ? 'day' : 'days'}
        </TextThemed>
      </View>
      <View
        style={[s.row, s.tabs, { backgroundColor: theme.backgroundTertiary }]}
      >
        {([7, 30] as const).map(n => (
          <Pressable
            key={n}
            accessibilityRole="button"
            accessibilityState={{ selected: n === size }}
            onPress={() => select(n)}
            style={[s.tab, n === size && card]}
          >
            <TextThemed style={s.bold}>{n} days</TextThemed>
          </Pressable>
        ))}
      </View>
      {(history.local || history.incomplete) && (
        <View style={s.group}>
          {history.local && <TextThemed>{reportNotes.local}</TextThemed>}
          {history.incomplete && (
            <TextThemed>{reportNotes.incomplete}</TextThemed>
          )}
          <ReviewFlowButton label="Retry sync" onPress={retry} />
        </View>
      )}
      <ReviewGraph report={report} size={size} />
      <View style={[s.row, { flexWrap: 'wrap' }]}>
        {report.stats.map(stat => (
          <View key={stat.label} accessible style={[s.metric, card]}>
            <TextThemed style={s.value}>{stat.value}</TextThemed>
            <TextThemed style={[muted, s.caption]}>{stat.label}</TextThemed>
          </View>
        ))}
      </View>
      <View style={s.group}>
        <TextThemed accessibilityRole="header" style={s.bold}>
          Study time &amp; Grammar
        </TextThemed>
        <View style={[s.row, { flexWrap: 'wrap' }]}>
          {report.study.stats.map(stat => (
            <View key={stat.label} accessible style={[s.metric, card]}>
              <TextThemed style={s.bold}>{stat.value}</TextThemed>
              <TextThemed style={[muted, s.caption]}>{stat.label}</TextThemed>
            </View>
          ))}
        </View>
        <TextThemed style={muted}>{report.study.note}</TextThemed>
        {report.study.details.map(line => (
          <TextThemed key={line}>{line}</TextThemed>
        ))}
        {history.grammar && process.env.EXPO_PUBLIC_GRAMMAR_BANK !== 'off' && (
          <ReviewFlowButton
            label="Practise grammar"
            onPress={() =>
              router.push({
                pathname: ROUTES.VOCABULARY_PRACTICE,
                params: { grammar: '1' },
              })
            }
          />
        )}
      </View>
      <View style={s.group}>
        {report.achievements.length ? (
          report.achievements.map(a => (
            <TextThemed key={a} style={s.bold}>
              ✓ {a}
            </TextThemed>
          ))
        ) : (
          <TextThemed>{reportNotes.empty}</TextThemed>
        )}
      </View>
      <View style={[s.next, card, { borderLeftColor: theme.tint }]}>
        <TextThemed style={s.heading}>{report.next.title}</TextThemed>
        <TextThemed>{report.next.text}</TextThemed>
        <ReviewFlowButton label={report.next.action} onPress={go} />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: show }}
        onPress={() => toggle(v => !v)}
        style={s.help}
      >
        <TextThemed style={[s.bold, { color: theme.tint }]}>
          {show ? 'Hide details' : 'How progress is counted'} ·{' '}
          {report.study.currentGoal} per day
        </TextThemed>
      </Pressable>
      {show && (
        <View style={s.group}>
          {[reportNotes.counts, reportNotes.recall, reportNotes.recovery].map(
            note => (
              <TextThemed key={note} style={[s.caption, muted]}>
                {note}
              </TextThemed>
            )
          )}
        </View>
      )}
      <ProgressDetails report={report} size={size} />
    </View>
  )
}
const s = StyleSheet.create({
  section: { gap: 14, marginBottom: 24 },
  group: { gap: 8 },
  title: { fontSize: 26, fontWeight: '700' },
  heading: { fontSize: 18, fontWeight: '700' },
  bold: { fontSize: 15, fontWeight: '600' },
  row: { flexDirection: 'row', gap: 10 },
  tabs: { padding: 4, borderRadius: 14 },
  tab: {
    flex: 1,
    borderRadius: 11,
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  metric: {
    flexBasis: '45%',
    flexGrow: 1,
    borderRadius: 14,
    padding: 14,
    gap: 3,
  },
  value: { fontSize: 23, fontWeight: '700' },
  caption: { fontSize: 14, lineHeight: 20 },
  next: { padding: 16, borderLeftWidth: 4, borderRadius: 14, gap: 10 },
  help: { minHeight: 44, justifyContent: 'center' },
})
