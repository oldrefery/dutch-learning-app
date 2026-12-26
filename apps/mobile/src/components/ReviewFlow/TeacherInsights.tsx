import { useEffect, useMemo, useState } from 'react'
import { ScrollView, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  insightLabels,
  reportPool,
  teacherReport,
  type TeacherRequest,
  type TeacherCard,
  type TeacherReport,
} from '@woordenaar/domain'
import { teacherJournal } from '@/services/prepositionExchange'
import { TextThemed as Text, useThemeColor } from '@/components/Themed'
import { reviewFlowStyles as styles } from './styles'
import { ReviewFlowButton as Button } from './ReviewFlowButton'
type Props = {
  request: TeacherRequest
  cards: TeacherCard[]
  choose: (focus: 'mixed' | 'fresh' | 'recall', targets?: string[]) => void
}
export function TeacherInsights({ request, cards, choose }: Props) {
  const l = insightLabels(request.scope.language)
  const [query, edit] = useState('')
  const [filter, apply] = useState({ page: 0, search: '' })
  const [result, set] = useState<{
    data: TeacherReport | null
    filter: typeof filter
    cards: TeacherCard[]
  }>()
  const pool = useMemo(() => reportPool(request, cards), [request, cards])
  useEffect(() => {
    let active = true
    teacherReport(
      request,
      pool,
      teacherJournal(request.owner),
      filter.page,
      filter.search
    ).then(
      data => {
        if (active) set({ data: data ?? null, filter, cards })
      },
      () => {
        if (active) set({ data: null, filter, cards })
      }
    )
    return () => {
      active = false
    }
  }, [request, cards, pool, filter])
  const data =
    result && result.filter === filter && result.cards === cards
      ? result.data
      : undefined
  const submit = () => apply({ page: 0, search: query })
  const clear = () => {
    edit('')
    apply({ page: 0, search: '' })
  }
  const check = () => choose('recall', data?.targets)

  const color = useThemeColor({}, 'text')
  const borderColor = useThemeColor({}, 'border')
  const inset = useSafeAreaInsets()
  return (
    <ScrollView
      key={filter.page}
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[
        styles.scroll,
        { paddingBottom: inset.bottom + 24 },
      ]}
    >
      <Text accessibilityRole="header" style={styles.title}>
        {l.title}
      </Text>
      <Text style={styles.note}>{l.note}</Text>
      <TextInput
        style={[styles.button, { color, borderColor, fontSize: 17 }]}
        accessibilityLabel={l.search}
        placeholder={l.search}
        returnKeyType="search"
        maxLength={160}
        value={query}
        onChangeText={edit}
        onSubmitEditing={submit}
      />
      <View style={styles.row}>
        <Button label={l.submit} onPress={submit} />
        {!!filter.search && <Button label={l.reset} onPress={clear} />}
      </View>
      <Text accessibilityLiveRegion="polite" style={styles.note}>
        {data === undefined
          ? l.loading
          : data === null
            ? l.unavailable
            : data.range
              ? l.range + ' · ' + data.range
              : filter.search.trim()
                ? l.noMatches
                : l.empty}
      </Text>
      {data === null && (
        <Button label={l.retry} onPress={() => apply({ ...filter })} />
      )}
      {!!data?.targets.length && <Button label={l.check} onPress={check} />}
      {data?.fresh && (
        <Button label={l.fresh} onPress={() => choose('fresh')} />
      )}
      <Button label={l.mixed} onPress={() => choose('mixed')} />
      {data?.groups.map(group => (
        <View key={group.id} style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={styles.label}>
            {group.title} · {group.items.length}
          </Text>
          {group.common && <Text style={styles.note}>{group.common}</Text>}
          {group.items.map(item => (
            <View
              key={item.id}
              style={{ borderTopWidth: 1, borderColor, paddingTop: 8, gap: 3 }}
            >
              <Text style={styles.label}>{item.label}</Text>
              {!group.common && <Text style={styles.note}>{item.details}</Text>}
            </View>
          ))}
        </View>
      ))}
      <View style={styles.row}>
        {filter.page > 0 && (
          <Button
            label={l.previous}
            onPress={() => apply({ ...filter, page: filter.page - 1 })}
          />
        )}
        {data?.next && (
          <Button
            label={l.next}
            onPress={() => apply({ ...filter, page: filter.page + 1 })}
          />
        )}
      </View>
    </ScrollView>
  )
}
