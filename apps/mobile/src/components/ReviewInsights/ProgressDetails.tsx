import { StyleSheet, View } from 'react-native'
import {
  reviewUnit,
  reportNotes,
  type LearningReportData,
  type LearningWindow,
} from '@woordenaar/domain'
import { Colors } from '@/constants/Colors'
import { TextThemed } from '@/components/Themed'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'

interface Props {
  report: LearningReportData
  size: LearningWindow
}
export function ReviewGraph({ report, size }: Props) {
  const theme = Colors[useNormalizedColorScheme()]
  const muted = { color: theme.textSecondary }
  return (
    <View style={[s.panel, { backgroundColor: theme.backgroundSecondary }]}>
      <TextThemed style={s.title}>
        {report.reviews} {reviewUnit(report.reviews)}
      </TextThemed>
      <TextThemed style={[s.note, muted]}>
        {report.prior} in the prior {size} days
      </TextThemed>
      <View style={s.chart}>
        {report.bars.map(b => (
          <View
            accessible
            accessibilityLabel={
              b.range + ', ' + b.value + ' ' + reviewUnit(b.value)
            }
            key={b.range}
            style={s.bar}
          >
            <TextThemed adjustsFontSizeToFit numberOfLines={1} style={s.count}>
              {b.value}
            </TextThemed>
            <View
              style={[s.rail, { backgroundColor: theme.backgroundTertiary }]}
            >
              <View
                style={{
                  backgroundColor: theme.tint,
                  height: ((100 * b.value) / report.maximum +
                    '%') as `${number}%`,
                }}
              />
            </View>
            <TextThemed style={[s.label, muted]}>{b.label}</TextThemed>
          </View>
        ))}
      </View>
      {size === 30 && (
        <TextThemed style={[s.note, muted]}>
          Five days per bar, starting on the date shown.
        </TextThemed>
      )}
    </View>
  )
}
export function ProgressDetails({ report, size }: Props) {
  const theme = Colors[useNormalizedColorScheme()]
  const card = { backgroundColor: theme.backgroundSecondary }
  const muted = { color: theme.textSecondary }
  return (
    <>
      <View style={[s.panel, card]}>
        <TextThemed accessibilityRole="header" style={s.title}>
          Accuracy without hints
        </TextThemed>
        {report.trends.map(t => (
          <View
            key={t.skill}
            style={[s.skill, { borderColor: theme.border }]}
            accessible
            accessibilityLabel={
              t.title +
              ', prior ' +
              size +
              ' days ' +
              t.prior.sample +
              ', last ' +
              size +
              ' days ' +
              t.current.sample
            }
          >
            <TextThemed style={s.name}>{t.title}</TextThemed>
            <View style={s.times}>
              {[t.prior, t.current].map((stat, i) => (
                <View key={i} style={s.time}>
                  <TextThemed style={[s.note, muted]}>
                    {i ? 'Last' : 'Prior'} {size} days
                  </TextThemed>
                  <TextThemed
                    style={[s.value, i === 1 && { color: theme.tint }]}
                  >
                    {stat.label}
                  </TextThemed>
                  <TextThemed style={[s.note, muted]}>{stat.sample}</TextThemed>
                </View>
              ))}
            </View>
          </View>
        ))}
        <TextThemed style={[s.note, muted]}>{reportNotes.skills}</TextThemed>
      </View>
      <View style={[s.panel, card]}>
        <TextThemed accessibilityRole="header" style={s.title}>
          Cards by CEFR · {report.studied}
        </TextThemed>
        {report.levels.map(({ level, count }) => (
          <View
            key={level}
            accessible
            accessibilityLabel={level + ', ' + count + ' cards'}
            style={s.level}
          >
            <TextThemed style={s.key}>{level}</TextThemed>
            <View
              style={[s.track, { backgroundColor: theme.backgroundTertiary }]}
            >
              <View
                style={{
                  height: 8,
                  backgroundColor: theme.tint,
                  width: ((100 * count) / Math.max(1, report.studied) +
                    '%') as `${number}%`,
                }}
              />
            </View>
            <TextThemed style={s.number}>{count}</TextThemed>
          </View>
        ))}
        <TextThemed style={[s.note, muted]}>{reportNotes.levels}</TextThemed>
      </View>
    </>
  )
}

const s = StyleSheet.create({
  panel: { padding: 16, borderRadius: 16, gap: 10 },
  title: { fontSize: 19, fontWeight: '700' },
  note: { fontSize: 14, lineHeight: 20 },
  chart: { flexDirection: 'row', gap: 4 },
  bar: { flex: 1, alignItems: 'center', gap: 4 },
  rail: {
    width: '70%',
    maxWidth: 36,
    height: 85,
    borderRadius: 4,
    overflow: 'hidden',
    justifyContent: 'flex-end',
  },
  label: { fontSize: 12, textAlign: 'center' },
  count: { fontSize: 13, fontWeight: '600' },
  skill: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10, gap: 5 },
  name: { fontSize: 16, fontWeight: '600' },
  times: { flexDirection: 'row', gap: 10 },
  time: { flex: 1 },
  value: { fontSize: 18, fontWeight: '700' },
  level: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  key: { width: 80, fontSize: 14 },
  track: { flex: 1, height: 8, overflow: 'hidden', borderRadius: 5 },
  number: { fontSize: 14, fontWeight: '600' },
})
