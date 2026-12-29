import React, {
  useEffect,
  useRef,
  useState,
  useMemo,
  useSyncExternalStore,
} from 'react'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useNormalizedColorScheme } from '@/hooks/useNormalizedColorScheme'
import { TextInput, Image, Pressable, StyleSheet, View } from 'react-native'
import { FunctionsHttpError } from '@supabase/supabase-js'
import {
  illustrationControls,
  startIllustration,
  personalTarget,
  IllustrationTools,
  illustrationToolKey,
  quotaLabel,
  illustrationForCard,
  isApplyingIllustration,
  MAX_ILLUSTRATION_DESCRIPTION,
  finishIllustration,
  confirmIllustration,
  sharedReceipt,
  isGeneratedWordIllustrationUrl,
  type IllustrationCard,
  type IllustrationPreview,
  type IllustrationAction,
  type WordIllustrationSubject,
} from '@woordenaar/domain'
import { TextThemed } from '@/components/Themed'
import { Colors } from '@/constants/Colors'
import { supabase } from '@/lib/supabaseClient'
import { withSessionRetry } from '@/lib/supabase'

import {
  useSharedIllustration,
  illustrationCache,
} from '@/hooks/useSharedIllustration'

const PUBLISH = 'publish-shared'
async function requestIllustration(
  body: IllustrationAction,
  signal: AbortSignal
) {
  const result = await withSessionRetry(async () => {
    const response = await supabase.functions.invoke<unknown>(
      'word-illustration',
      {
        body,
        signal,
      }
    )
    if (!response.error) return response.data
    if (response.error instanceof FunctionsHttpError) {
      const context: Response = response.error.context
      if (context.status === 401) throw new Error('Invalid JWT')
      const payload = await context.json().catch(() => null)
      if (context.status === 409 && body.action === PUBLISH) return payload
      if (typeof payload?.error === 'string') throw new Error(payload.error)
    }
    throw new Error('Could not load the illustration. Try again.')
  }, 'word-illustration')
  if (!result)
    throw new Error('Could not load the illustration. Sign in again and retry.')
  return result
}

export function WordIllustrationPicker({
  dutchLemma,
  translation,
  disabled,
  onUse,
  onUsingChange,
  card,
  sharedOnly = false,
  currentImageUrl,
  personalChoice,
}: WordIllustrationSubject & {
  disabled?: boolean
  card?: IllustrationCard
  sharedOnly?: boolean
  personalChoice?: boolean
  currentImageUrl?: string | null
  onUse: (imageUrl: string) => Promise<boolean>
  onUsingChange?: (using: boolean) => void
}) {
  const linked = useSharedIllustration(card)
  const theme = Colors[useNormalizedColorScheme()]
  const [description, setDescription] = useState('')
  const localKey = illustrationToolKey(
    card?.userId,
    card?.wordId,
    linked?.entryId ?? card?.entryId
  )
  const tools = useMemo(
    () =>
      new IllustrationTools(
        async () => {
          const { data, error } = await supabase.rpc(
            'illustration_remaining_v1'
          )
          if (error) throw Error('Quota unavailable')
          return data
        },
        {
          read: async key => AsyncStorage.getItem(key),
          write: (key, value) =>
            value
              ? AsyncStorage.setItem(key, value)
              : AsyncStorage.removeItem(key),
        },
        localKey
      ),
    [localKey]
  )
  const { remaining, next, previous, remember, storageError } =
    useSyncExternalStore(tools.subscribe, tools.snapshot, tools.snapshot)
  useEffect(() => tools.mount(), [tools])
  const [draft, setDraft] = useState<IllustrationPreview | null>(null)
  const [receipt, setReceipt] = useState<ReturnType<
    typeof sharedReceipt
  > | null>(null)
  const [pending, setPending] = useState<IllustrationAction['action'] | null>(
    null
  )
  const [error, setError] = useState<string | null>(null)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const ui = illustrationControls(
    card,
    linked,
    sharedOnly,
    draft,
    pending,
    personalChoice ||
      isGeneratedWordIllustrationUrl(
        currentImageUrl,
        process.env.EXPO_PUBLIC_SUPABASE_URL
      ),
    description
  )
  const completed = (
    result: Awaited<ReturnType<typeof finishIllustration>>,
    body: IllustrationAction
  ) => {
    if (result.receipt && card)
      illustrationCache.apply(card, result.receipt.record)
    if (isApplyingIllustration(body.action)) {
      tools.applied(body.action, description)
      setDescription('')
    }
    setReceipt(result.receipt)
    setDraft(result.draft)
  }
  const run = async (body: IllustrationAction) => {
    if (request.current || disabled) return
    const controller = new AbortController()
    request.current = controller
    const using = isApplyingIllustration(body.action)
    setPending(body.action)
    setError(null)
    setReceipt(null)
    if (using) onUsingChange?.(true)
    try {
      const data = await requestIllustration(body, controller.signal)
      if (controller.signal.aborted) return
      if (!using) tools.generated(data)
      const result = await finishIllustration(
        body,
        data,
        linked,
        process.env.EXPO_PUBLIC_SUPABASE_URL,
        onUse
      )
      if (controller.signal.aborted) return
      completed(result, body)
    } catch (error) {
      if (controller.signal.aborted) return
      if (!using) void tools.refresh()
      setError(
        error instanceof Error
          ? error.message
          : 'Could not use the illustration. Try again.'
      )
    } finally {
      request.current = null
      if (!controller.signal.aborted) setPending(null)
      if (using) onUsingChange?.(false)
    }
  }
  const blocked = Boolean(pending) || disabled
  const generate = () =>
    void run(startIllustration(linked, dutchLemma, translation, description))
  const quotaText = quotaLabel(remaining, next)
  const noGeneration = blocked || remaining === 0
  const edit = (value: string) => {
    if (request.current) return
    setDescription(value)
    setDraft(null)
    setReceipt(null)
    setError(null)
  }
  const cancel = () => {
    setDraft(null)
    setError(null)
  }
  const notice =
    receipt &&
    receipt.record.entryId === linked?.entryId &&
    receipt.record.version === linked.version
      ? receipt
      : null
  const preview = draft?.preview ?? notice?.url
  const current = draft
    ? illustrationForCard(
        linked,
        currentImageUrl ?? null,
        process.env.EXPO_PUBLIC_SUPABASE_URL
      )
    : null
  const label = draft
    ? 'Generated illustration preview'
    : 'Current shared illustration'
  const hint = ui.stale
    ? 'The meaning changed. Cancel this preview and try again.'
    : ui.hint

  return (
    <View style={styles.container}>
      {!ui.waiting && !ui.unavailable && (
        <>
          <TextThemed style={styles.generateText}>
            Your association (optional)
          </TextThemed>
          <TextInput
            accessibilityLabel="Your association (optional)"
            multiline
            maxLength={MAX_ILLUSTRATION_DESCRIPTION}
            editable={!blocked}
            placeholder="What would you like to see in the picture?"
            placeholderTextColor={theme.textSecondary}
            style={[
              styles.input,
              { borderColor: theme.border, color: theme.text },
            ]}
            value={description}
            onChangeText={edit}
          />
        </>
      )}
      {!ui.waiting && !ui.unavailable && !!previous && !description && (
        <Pressable
          accessibilityRole="button"
          disabled={blocked}
          style={styles.button}
          onPress={() => edit(previous)}
        >
          <TextThemed>Edit previous description</TextThemed>
        </Pressable>
      )}
      {!!localKey && !!(description.trim() || remember) && (
        <Pressable
          accessibilityRole="checkbox"
          accessibilityState={{ checked: remember, disabled: !!blocked }}
          disabled={blocked}
          style={styles.button}
          onPress={() => tools.remember(!remember)}
        >
          <TextThemed>
            {remember ? '☑' : '☐'} Remember description on this device
          </TextThemed>
        </Pressable>
      )}
      {storageError && (
        <TextThemed accessibilityRole="alert">
          Could not update the description on this device.
        </TextThemed>
      )}
      {!!hint && <TextThemed>{hint}</TextThemed>}
      {!ui.waiting && !ui.unavailable && (
        <TextThemed
          accessibilityLiveRegion="polite"
          style={{ color: theme.textSecondary, fontSize: 14 }}
        >
          {quotaText}
        </TextThemed>
      )}
      {draft?.meaning && (
        <TextThemed style={styles.generateText}>{draft.meaning}</TextThemed>
      )}
      {preview && (
        <View style={{ flexDirection: 'row', gap: 12 }}>
          {!!current && (
            <View style={{ flex: 1 }}>
              <Image
                accessible
                accessibilityLabel="Current card image"
                source={{ uri: current }}
                resizeMode="contain"
                style={styles.preview}
              />
              <TextThemed>Current</TextThemed>
            </View>
          )}
          <View style={{ flex: 1 }}>
            <Image
              accessibilityLabel={label}
              accessible
              resizeMode="contain"
              source={{ uri: preview }}
              style={styles.preview}
            />
            {!!draft && <TextThemed>New preview</TextThemed>}
          </View>
        </View>
      )}
      {notice && (
        <TextThemed accessibilityLiveRegion="polite">
          {notice.message}
        </TextThemed>
      )}
      <View style={styles.actions}>
        {draft && !ui.stale && (
          <Pressable
            accessibilityLabel={ui.confirm}
            accessibilityRole="button"
            accessibilityState={{ disabled: blocked, busy: ui.using }}
            disabled={blocked}
            onPress={() => void run(confirmIllustration(draft))}
            style={[styles.button, styles.primary, blocked && styles.disabled]}
          >
            <TextThemed style={styles.primaryText}>
              {ui.using ? 'Applying…' : ui.confirm}
            </TextThemed>
          </Pressable>
        )}
        {!ui.waiting && !ui.unavailable && !ui.stale && (
          <Pressable
            accessibilityLabel={ui.generate}
            accessibilityRole="button"
            accessibilityState={{
              disabled: noGeneration,
              busy: Boolean(pending) && !ui.using,
            }}
            disabled={noGeneration}
            onPress={generate}
            style={[styles.button, noGeneration && styles.disabled]}
          >
            <TextThemed style={styles.generateText}>
              {pending && !ui.using ? 'Generating…' : ui.generate}
            </TextThemed>
          </Pressable>
        )}
        {draft && (
          <Pressable
            accessibilityRole="button"
            disabled={blocked}
            onPress={cancel}
            style={styles.button}
          >
            <TextThemed>Cancel preview</TextThemed>
          </Pressable>
        )}
        {linked?.personalObjectName && !draft && (
          <Pressable
            accessibilityRole="button"
            disabled={blocked}
            style={styles.button}
            onPress={() =>
              void run({
                action: 'reset-personal',
                target: personalTarget(linked),
              })
            }
          >
            <TextThemed>Restore previous image</TextThemed>
          </Pressable>
        )}
        {ui.waiting && card && (
          <Pressable
            accessibilityRole="button"
            onPress={() => void illustrationCache.refresh(card)}
            style={styles.button}
          >
            <TextThemed>Retry</TextThemed>
          </Pressable>
        )}
      </View>
      {error && <TextThemed accessibilityRole="alert">{error}</TextThemed>}
    </View>
  )
}

const styles = StyleSheet.create({
  input: {
    borderWidth: 1,
    borderRadius: 8,
    minHeight: 76,
    fontSize: 16,
    padding: 12,
    textAlignVertical: 'top',
  },
  container: { gap: 12, marginBottom: 16, paddingHorizontal: 16 },
  preview: {
    alignSelf: 'center',
    width: '100%',
    aspectRatio: 1,
    maxWidth: 200,
    borderRadius: 8,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  button: {
    minHeight: 44,
    maxWidth: '100%',
    paddingVertical: 8,
    paddingHorizontal: 12,
    justifyContent: 'center',
    borderRadius: 8,
  },
  primary: { backgroundColor: Colors.primary.DEFAULT },
  primaryText: { color: Colors.background.primary, fontWeight: '600' },
  generateText: { fontWeight: '600' },
  disabled: { opacity: 0.6 },
})
