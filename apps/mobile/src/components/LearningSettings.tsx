import { useState } from 'react'
import { Pressable, View, StyleSheet } from 'react-native'
import {
  resetTopics,
  scopeSummary,
  changeStep,
  courseHelp,
  courseFields,
  stepOptions,
  knowledgeGroups,
  changeKnowledge,
  type CourseField,
  openScope,
  scopeMessages,
  profileHelp,
  acceptsLine,
  stages,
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
  const [picker, setPicker] = useState<CourseField>()
  const [extras, setExtras] = useState(false)
  const [local, setLocal] = useState(false)
  const expanded = controlled ?? local
  const setExpanded = onToggle ?? setLocal
  if (!store || !profileEditable) return null
  const busy = status === 'loading' || status === 'syncing'
  const save = (next: LearningScope) => void store.save(next, revision)
  const open = profile.mode === 'open'
  const language = profile.language
  const summary = scopeSummary(profile)
  const fields: CourseField[] = ['completed', 'current']
  return (
    <View style={styles.group}>
      <ReviewFlowButton
        expanded={expanded}
        label={
          (language === 'ru'
            ? 'Что я уже проходил · '
            : 'What I’ve studied · ') +
          summary +
          (expanded ? ' −' : ' +')
        }
        onPress={() => setExpanded(!expanded)}
      />
      {expanded && (
        <>
          <TextThemed>{courseHelp}</TextThemed>
          {fields.map(field => (
            <View key={field} style={styles.field}>
              <ReviewFlowButton
                disabled={busy}
                label={
                  courseFields[field] +
                  ' · ' +
                  (profile.course?.[field] ?? 'Не указана')
                }
                expanded={picker === field}
                onPress={() => setPicker(picker === field ? undefined : field)}
              />
              {picker === field && (
                <View style={styles.row}>
                  {[null, ...stepOptions(profile, field)].map(step => {
                    const selected = (profile.course?.[field] ?? null) === step
                    const label = step ?? 'Не указана'
                    return (
                      <Pressable
                        key={label}
                        disabled={busy}
                        accessibilityRole="radio"
                        accessibilityLabel={courseFields[field] + ', ' + label}
                        accessibilityState={{
                          checked: selected,
                          disabled: busy,
                        }}
                        onPress={() => {
                          setPicker(undefined)
                          save(changeStep(profile, field, step))
                        }}
                        style={[styles.option, selected && styles.selected]}
                      >
                        <TextThemed>
                          {selected ? '✓ ' : ''}
                          {label}
                        </TextThemed>
                      </Pressable>
                    )
                  })}
                </View>
              )}
            </View>
          ))}
          <TextThemed>
            {open
              ? 'Сейчас включены все материалы, включая сложные темы.'
              : profileHelp}
          </TextThemed>
          {acceptsLine(profile, 'wachten-op', 'Ik wacht ___ de bus.') && (
            <TextThemed accessibilityLanguage="nl-NL">
              Ik wacht … de bus.
            </TextThemed>
          )}
          <ReviewFlowButton
            disabled={busy}
            onPress={() => save(resetTopics(profile))}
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
          {knowledgeGroups(profile).map(({ name, topics }) => (
            <View key={name} style={styles.field}>
              {name === 'Дополнительные темы' ? (
                <ReviewFlowButton
                  label={name}
                  expanded={extras}
                  onPress={() => setExtras(!extras)}
                />
              ) : (
                <TextThemed style={styles.title}>{name}</TextThemed>
              )}
              {(name !== 'Дополнительные темы' || extras) &&
                topics.map(({ key: k, label, stage }) => (
                  <View key={k} style={styles.field}>
                    <TextThemed style={styles.title}>{label}</TextThemed>
                    <View style={styles.row}>
                      {stages.map((s, i) => {
                        const selected = stage === i
                        return (
                          <Pressable
                            key={s}
                            accessibilityRole="radio"
                            accessibilityLabel={label + ', ' + s}
                            accessibilityState={{
                              checked: selected,
                              disabled: busy,
                            }}
                            disabled={busy}
                            style={[styles.option, selected && styles.selected]}
                            onPress={() =>
                              save(changeKnowledge(profile, k, i as TopicStage))
                            }
                          >
                            <TextThemed
                              style={selected ? styles.title : undefined}
                            >
                              {selected ? '✓ ' : ''}
                              {s}
                            </TextThemed>
                          </Pressable>
                        )
                      })}
                    </View>
                  </View>
                ))}
            </View>
          ))}
          <TextThemed>
            В полном режиме возможны любые времена и примеры без проверки
            сложности.
          </TextThemed>
          <ReviewFlowButton
            disabled={busy || open}
            onPress={() =>
              save({
                ...openScope,
                language,
                ...(profile.course && { course: profile.course }),
              })
            }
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
