import { useState } from 'react'
import { Pressable, View, StyleSheet } from 'react-native'
import {
  starterScope,
  openScope,
  scopeMessages,
  profileHelp,
  acceptsLine,
  stages,
  topicKeys,
  topicNames,
  scopeKey,
  changeTopic,
  type LearningScope,
  type TopicStage,
} from '@woordenaar/domain'
import { profileEditable, useLearningProfile } from '@/hooks/useLearningProfile'
import { TextThemed } from './Themed'
import { ReviewFlowButton } from './ReviewFlow/ReviewFlowButton'
export function LearningSettings({
  owner,
  expanded: controlled,
  onToggle,
}: {
  owner: string
  expanded?: boolean
  onToggle?: (expanded: boolean) => void
}) {
  const { store, profile, status, revision } = useLearningProfile(owner)
  const [local, setLocal] = useState(false)
  const expanded = controlled ?? local
  const setExpanded = onToggle ?? setLocal
  if (!store || !profileEditable) return null
  const busy = status === 'loading' || status === 'syncing'
  const save = (next: LearningScope) => void store.save(next, revision)
  const open = profile.mode === 'open'
  const language = profile.language
  const summary = open
    ? 'Все материалы'
    : scopeKey({ ...profile, language: 'ru' }) === scopeKey(starterScope)
      ? 'Пока только настоящее'
      : 'Свои темы'
  return (
    <View style={styles.group}>
      <ReviewFlowButton
        expanded={expanded}
        label={'Что я уже проходил · ' + summary + (expanded ? ' −' : ' +')}
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && (
        <>
          <TextThemed>{profileHelp}</TextThemed>
          {acceptsLine(profile, 'wachten-op', 'Ik wacht ___ de bus.') && (
            <TextThemed accessibilityLanguage="nl-NL">
              Ik wacht … de bus.
            </TextThemed>
          )}
          <ReviewFlowButton
            disabled={busy}
            onPress={() => save({ ...starterScope, language })}
            label="Пока только настоящее"
          />
          <ReviewFlowButton
            disabled={busy}
            onPress={() =>
              save({ ...profile, language: language === 'ru' ? 'en' : 'ru' })
            }
            label={
              'Язык заданий · ' +
              (language === 'ru' ? 'Русский → English' : 'English → Русский')
            }
          />
          {topicKeys.map(k => (
            <View key={k} style={styles.field}>
              <TextThemed style={styles.title}>{topicNames[k]}</TextThemed>
              <View style={styles.row}>
                {stages.map((s, i) => {
                  const selected = profile.topics[k] === i
                  return (
                    <Pressable
                      key={s}
                      accessibilityRole="radio"
                      accessibilityLabel={topicNames[k] + ', ' + s}
                      accessibilityState={{ checked: selected, disabled: busy }}
                      disabled={busy}
                      style={[styles.option, selected && styles.selected]}
                      onPress={() =>
                        save(changeTopic(profile, k, i as TopicStage))
                      }
                    >
                      <TextThemed style={selected ? styles.title : undefined}>
                        {selected ? '✓ ' : ''}
                        {s}
                      </TextThemed>
                    </Pressable>
                  )
                })}
              </View>
            </View>
          ))}
          <TextThemed>
            В полном режиме возможны любые времена и примеры без проверки
            сложности.
          </TextThemed>
          <ReviewFlowButton
            disabled={busy || open}
            onPress={() => save({ ...openScope, language })}
            label="Разрешить все материалы"
          />
        </>
      )}
      {!!scopeMessages[status] && (
        <TextThemed accessibilityLiveRegion="polite">
          {scopeMessages[status]}
        </TextThemed>
      )}
    </View>
  )
}
const styles = StyleSheet.create({
  group: { gap: 12, marginVertical: 12, paddingHorizontal: 12 },
  field: { gap: 8, paddingVertical: 6 },
  title: { fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  option: {
    minHeight: 44,
    justifyContent: 'center',
    padding: 9,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#858585',
  },
  selected: { borderColor: '#387ACF', backgroundColor: '#387ACF22' },
})
