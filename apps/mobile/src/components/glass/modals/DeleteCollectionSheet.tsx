import React, { useState } from 'react'
import {
  Pressable,
  ScrollView,
  TextInput,
  StyleSheet,
  useWindowDimensions,
} from 'react-native'
import {
  collectionWordCount,
  type CollectionOption,
  type CollectionChoice,
  type CollectionSnapshot,
} from '@woordenaar/domain'
import { TextThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { GlassModalCenter } from './GlassModalCenter'

export type DeleteSelection = {
  snapshot: CollectionSnapshot
  targets: CollectionOption[]
  canMove: boolean
}

export function DeleteCollectionSheet({
  selection,
  onClose,
  onConfirm,
}: {
  selection: DeleteSelection
  onClose: () => void
  onConfirm: (choice: CollectionChoice) => Promise<string | undefined>
}) {
  const { snapshot, targets, canMove } = selection
  const count = snapshot.wordIds.length
  const words = collectionWordCount(count)
  const [mode, setMode] = useState<CollectionChoice['mode'] | null>(
    count && canMove ? null : 'delete'
  )
  const [target, select] = useState<CollectionOption>()
  const [name, rename] = useState('')
  const [shared, acknowledge] = useState(false)
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const colors = Colors[useNormalizedColorScheme()]
  const { height } = useWindowDimensions()
  const close = () => {
    if (!busy) onClose()
  }
  const confirm = async (choice: CollectionChoice) => {
    if (busy) return
    setBusy(true)
    setError(undefined)
    try {
      setError(await onConfirm(choice))
    } catch {
      setError(
        'Could not confirm the result. Refresh your collections before trying again.'
      )
    } finally {
      setBusy(false)
    }
  }
  const button = (
    label: string,
    onPress: () => void,
    danger = false,
    disabled = false
  ) => (
    <Pressable
      accessibilityRole="button"
      disabled={busy || disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        {
          borderColor: danger ? colors.error : colors.separator,
          opacity: busy || disabled || pressed ? 0.5 : 1,
        },
      ]}
    >
      <TextThemed
        style={[styles.label, { color: danger ? colors.error : colors.tint }]}
      >
        {label}
      </TextThemed>
    </Pressable>
  )
  return (
    <GlassModalCenter
      visible
      title="Delete Collection"
      onClose={close}
      leftAction={{ label: 'Cancel', onPress: close, disabled: busy }}
    >
      <ScrollView
        style={{ maxHeight: height * 0.55 }}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={styles.content}
      >
        <TextThemed style={styles.heading}>
          {snapshot.sourceName} · {words}
        </TextThemed>
        {snapshot.sourceShared && (
          <TextThemed>
            The shared link to this collection will stop working.
          </TextThemed>
        )}
        {!mode && (
          <>
            <TextThemed>
              Move the words to keep your notes, progress and review dates.
            </TextThemed>
            {targets.length > 0 &&
              button('Move to an existing collection', () => setMode('move'))}
            {button('Move to a new collection', () => setMode('create'))}
            {button('Delete words too', () => setMode('delete'), true)}
          </>
        )}
        {mode === 'move' && !target && (
          <>
            <TextThemed>Choose a destination</TextThemed>
            {targets.map(t => (
              <Pressable
                key={t.id}
                accessibilityRole="button"
                onPress={() => select(t)}
                style={[styles.button, { borderColor: colors.separator }]}
              >
                <TextThemed>
                  {t.name}
                  {t.isShared ? ' (shared)' : ''}
                </TextThemed>
              </Pressable>
            ))}
          </>
        )}
        {mode === 'move' && target && (
          <>
            {target.isShared && (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: shared }}
                onPress={() => acknowledge(!shared)}
                disabled={busy}
                style={styles.consent}
              >
                <TextThemed>
                  {shared ? '☑' : '☐'} I understand that anyone with the
                  destination link can see these words.
                </TextThemed>
              </Pressable>
            )}
            {button(
              'Move ' +
                words +
                ' to “' +
                target.name +
                '” and delete collection',
              () => confirm({ mode, target }),
              false,
              target.isShared && !shared
            )}
          </>
        )}
        {mode === 'create' && (
          <>
            <TextThemed>New private collection name</TextThemed>
            <TextInput
              accessibilityLabel="New private collection name"
              editable={!busy}
              value={name}
              onChangeText={rename}
              maxLength={50}
              style={[
                styles.button,
                {
                  borderColor: colors.separator,
                  color: colors.text,
                  fontSize: 17,
                },
              ]}
            />
            {button(
              'Move ' +
                words +
                (name.trim() ? ' to “' + name.trim() + '”' : '') +
                ' and delete collection',
              () => confirm({ mode, name }),
              false,
              !name.trim()
            )}
          </>
        )}
        {mode === 'delete' && (
          <>
            <TextThemed>
              {count
                ? 'Delete the collection and ' + words + '?'
                : 'Delete this empty collection?'}{' '}
              This cannot be undone.
            </TextThemed>
            {button(
              count ? 'Delete collection and ' + words : 'Delete',
              () => confirm({ mode }),
              true
            )}
          </>
        )}
        {mode &&
          count > 0 &&
          canMove &&
          button('Back', () => {
            setError(undefined)
            acknowledge(false)
            if (target) select(undefined)
            else setMode(null)
          })}
        {busy && (
          <TextThemed accessibilityLiveRegion="polite">
            Syncing collections…
          </TextThemed>
        )}
        {error && (
          <TextThemed accessibilityRole="alert" style={{ color: colors.error }}>
            {error}
          </TextThemed>
        )}
      </ScrollView>
    </GlassModalCenter>
  )
}

const styles = StyleSheet.create({
  content: { gap: 14, padding: 16 },
  heading: { fontSize: 18, fontWeight: '600' },
  label: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  button: {
    padding: 12,
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 48,
    justifyContent: 'center',
  },
  consent: { minHeight: 48, justifyContent: 'center' },
})
